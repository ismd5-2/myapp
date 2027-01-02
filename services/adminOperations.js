"use strict";
const crypto = require("node:crypto");
const permissions = require("./adminPermissions");
const releaseIdentity = require("./releaseIdentity");
const history = require("./adminOperationHistory");
const histogram = require("./clusterCapacity");
const AppError = require("./appError");
const bootId = crypto.randomUUID();
const nodeId = require("./realtimeCluster").instanceId;
const sources = new Map();
const watchers = new Map();
const ring = [];
let timer,
  pending,
  sequence = 0,
  lastHistoryBucket = -1;
const release = () => releaseIdentity.current();
const definitions = {
  source: {
    grant: "layout.code",
    intervalMs: 60000,
    scope: "service",
    source: "adminSourceOperations",
    unit: "mixed",
    read: () => require("./adminSourceOperations").snapshot()
  },
  hosts: {
    grant: "capacity.read",
    intervalMs: 60000,
    scope: "host",
    source: "adminCapacity",
    unit: "mixed",
    read: () => require("./adminCapacity").snapshot({ includeFleet: true })
  },
  health: {
    grant: "system.read",
    intervalMs: 5000,
    scope: "container",
    source: "systemHealth",
    unit: "mixed",
    read: () => require("./systemHealth").snapshot()
  },
  slo: {
    grant: "system.read",
    intervalMs: 5000,
    scope: "service",
    source: "sloCapacity",
    unit: "mixed",
    read: () => require("./sloCapacity").metrics()
  },
  redis: {
    grant: "cache.read",
    intervalMs: 30000,
    scope: "service",
    source: "redisInspector",
    unit: "mixed",
    read: () => require("./redisInspector").server()
  },
  databasePerformance: {
    grant: "database.performance.read",
    intervalMs: 60000,
    scope: "service",
    source: "databasePerformance",
    unit: "mixed",
    read: () => require("./databasePerformance").snapshot()
  },
  cache: {
    grant: "cache.read",
    intervalMs: 5000,
    scope: "process",
    source: "cacheMonitoring",
    unit: "mixed",
    read: () => require("./cacheMonitoring").snapshot()
  },
  worker: {
    grant: "jobs.read",
    intervalMs: 5000,
    scope: "process",
    source: "jobQueue",
    unit: "count",
    read: () => require("./jobQueue").health()
  },
  workers: {
    grant: "jobs.read",
    intervalMs: 5000,
    scope: "service",
    source: "workerPresence",
    unit: "count",
    read: async () => require("./workerOverview").collect()
  },
  failedJobs: {
    grant: "jobs.read",
    intervalMs: 30000,
    scope: "service",
    source: "jobQueue",
    unit: "count",
    read: async () => ({
      count: await require("../models/CoreJob").countDocuments({ status: "failed", archivedAt: null })
    })
  },
  tasks: {
    grant: "system.read",
    intervalMs: 30000,
    scope: "service",
    source: "systemTasks",
    unit: "count",
    read: async () => {
      const result = await require("./systemTasks").snapshot(10);
      return {
        summary: result.summary,
        items: result.items.map(({ id, kind, status, startedAt, finishedAt }) => ({
          id,
          type: kind,
          status,
          startedAt,
          finishedAt
        }))
      };
    }
  },
  incidents: {
    grant: "incidents.read",
    intervalMs: 30000,
    scope: "service",
    source: "incidents",
    unit: "count",
    read: async () => {
      const result = await require("./incidents").list({ limit: 10, status: "active", view: "groups" });
      return {
        summary: { ...result.summary, groups: result.total, records: result.recordTotal ?? result.total },
        items: result.items.map(({ _id, title, severity, status, count, firstSeenAt, lastSeenAt, groupKey }) => ({
          id: String(_id),
          title,
          severity,
          status,
          count,
          groupKey,
          firstSeenAt,
          lastSeenAt
        }))
      };
    }
  },
  database: {
    grant: "database.read",
    intervalMs: 60000,
    scope: "service",
    source: "databaseHealth",
    unit: "mixed",
    read: () => require("./databaseHealth").inspect()
  },
  backup: {
    grant: "backups.read",
    intervalMs: 300000,
    scope: "service",
    source: "backup/config",
    unit: "timestamp",
    read: async () => {
      const result = await require("./backup").page({ limit: 1 });
      const latest = result.items[0];
      // The overview reports receipt availability. Recovery still checks the
      // receipt against the current backup bytes before it can proceed.
      const receipt = latest ? await require("./backupControl").verificationReceipt(latest.id) : null;
      const config = require("./config");
      return {
        latest: latest
          ? {
              id: latest.id,
              createdAt: latest.createdAt,
              sizeBytes: latest.sizeBytes,
              hasVerificationReceipt: receipt?.result?.success === true
            }
          : null,
        checksum: config.get("backup_last_verification", null),
        offsite: config.get("backup_offsite_last_verification", null),
        restoreDrill: config.get("backup_last_service_restore", null),
        pitr: { state: "blocked", reason: "base_backup_oplog_offsite_restore_evidence_required" }
      };
    }
  },
  release: {
    grant: "updates.read",
    intervalMs: 60000,
    scope: "service",
    source: "releaseIdentity/releaseSmoke",
    unit: "mixed",
    read: async () => {
      const updates = require("./systemUpdates");
      const runtime = release();
      const runtimeObservedAt = runtime.releaseSha ? new Date().toISOString() : null;
      const [result, deployments, production] = await Promise.all([
        require("./releaseSmoke")
          .snapshot()
          .catch(() => ({ providers: [] })),
        updates.run("history").then(
          data => ({
            state: "available",
            items: (data.history || []).slice(0, 10).map(item => ({
              id: item.id,
              action: item.action,
              target: item.target,
              fromCommit: item.fromCommit,
              status: item.status,
              startedAt: item.startedAt,
              completedAt: item.completedAt || item.finishedAt
            }))
          }),
          () => ({ state: "unavailable", items: [] })
        ),
        updates.readProduction().catch(() => null)
      ]);
      const historyAvailable = Boolean(
        Number.isSafeInteger(production?.repositoryId) &&
        production.repositoryId > 0 &&
        typeof production.repository === "string" &&
        Array.isArray(production?.runs) &&
        production.historyObservedAt &&
        !production.error &&
        !production.transportError
      );
      const latest = historyAvailable
        ? production.runs
            .filter(
              run =>
                Number.isSafeInteger(run?.runId) &&
                run.runId > 0 &&
                run.repositoryId === production.repositoryId &&
                run.repository === production.repository
            )
            .sort(
              (left, right) =>
                (Date.parse(right.startedAt) || 0) - (Date.parse(left.startedAt) || 0) || right.runId - left.runId
            )[0]
        : null;
      const latestDeployment = latest
        ? {
            sha: typeof latest.sha === "string" && /^[a-f0-9]{40}$/.test(latest.sha) ? latest.sha : null,
            status:
              latest.outcome ||
              (latest.conclusion === "success" ? "success_unverified" : latest.conclusion) ||
              latest.status,
            startedAt: latest.startedAt,
            runKey:
              Number.isSafeInteger(production.repositoryId) &&
              production.repositoryId > 0 &&
              Number.isSafeInteger(latest.attempt) &&
              latest.attempt > 0
                ? latest.runId + "-" + latest.attempt
                : null
          }
        : null;
      return {
        runtime,
        runtimeObservedAt,
        providers: result.providers,
        deployments,
        deploymentHistoryAvailable: historyAvailable,
        latestDeployment
      };
    }
  },
  attentionTickets: {
    grant: "support.write",
    intervalMs: 60000,
    scope: "service",
    source: "supportTickets",
    unit: "count",
    read: async () => ({
      count: await require("../models/SupportTicket")
        .countDocuments({ status: { $in: ["new", "working"] }, mergedInto: null })
        .maxTimeMS(1500)
    })
  },
  attentionDeposits: {
    grant: "deposits.read",
    intervalMs: 60000,
    scope: "service",
    source: "walletDeposits",
    unit: "count",
    read: async () => ({
      count: await require("../models/WalletDeposit")
        .countDocuments({ status: "pending", expiresAt: { $gt: new Date() } })
        .maxTimeMS(1500)
    })
  },
  seoRelease: {
    grant: "seo.read",
    intervalMs: 60000,
    scope: "service",
    source: "seoReleaseCheck",
    unit: "mixed",
    read: () => require("./seoReleaseCheck").check()
  },
  outbox: {
    grant: "email.read",
    intervalMs: 30000,
    scope: "service",
    source: "emailOutbox",
    unit: "count",
    read: async () => {
      const Model = require("../models/EmailOutbox");
      const statuses = await Model.aggregate([
        { $group: { _id: "$status", count: { $sum: 1 }, oldest: { $min: "$createdAt" } } }
      ]).option({ maxTimeMS: 1500 });
      return { statuses: statuses.map(({ _id, count, oldest }) => ({ status: _id, count, oldest })) };
    }
  }
};
function deadline(read, ms = 2500) {
  let timeout;
  return Promise.race([
    Promise.resolve().then(read),
    new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error("collector_timeout")), ms);
    })
  ]).finally(() => clearTimeout(timeout));
}
async function collect(name, definition, now) {
  const source = sources.get(name) || {
    value: null,
    measuredAt: null,
    receivedAt: null,
    pending: null,
    attemptedAt: 0
  };
  sources.set(name, source);
  if (source.pending || now - source.attemptedAt < definition.intervalMs) return;
  source.attemptedAt = now;
  // Keep the original in-flight promise even after the presentation deadline:
  // a stuck dependency cannot spawn an unbounded queue on subsequent ticks.
  const work = Promise.resolve().then(definition.read);
  source.pending = work;
  work
    .then(
      value => {
        if (sources.get(name) !== source) return;
        source.value = value;
        source.measuredAt = new Date().toISOString();
        source.receivedAt = source.measuredAt;
        source.failure = null;
      },
      error => {
        source.failure = error?.code === 13 ? "permission_denied" : "unavailable";
      }
    )
    .finally(() => {
      source.pending = null;
    });
  try {
    await deadline(() => work);
  } catch {
    source.failure ||= "unavailable";
  }
}
function meta(name, now = Date.now()) {
  const definition = definitions[name],
    source = sources.get(name);
  const age = source?.measuredAt ? now - Date.parse(source.measuredAt) : Infinity;
  const state =
    source?.value === null || source?.value === undefined
      ? source?.failure || "unavailable"
      : source.failure || age > definition.intervalMs * 3
        ? "stale"
        : "available";
  return {
    state,
    unit: definition.unit,
    environment: release().environment,
    host: null,
    node: nodeId,
    bootId,
    scope: definition.scope,
    source: definition.source,
    intervalMs: definition.intervalMs,
    measuredAt: source?.measuredAt || null,
    receivedAt: source?.receivedAt || null,
    windowMs: name === "slo" ? 900000 : definition.intervalMs,
    sampleCount: source?.value ? 1 : 0
  };
}
function apiSummary(slo = {}) {
  const groups = ["auth", "adminApi", "api", "bffWeb", "bffMobile", "bffAdmin"];
  const values = groups.map(key => slo.slo?.[key]).filter(Boolean);
  const counts = histogram.BOUNDS.map((_, i) => values.reduce((sum, value) => sum + (value.histogram?.[i] || 0), 0));
  const samples = values.reduce((sum, value) => sum + (value.samples || 0), 0);
  const complete = values.length === groups.length && values.every(value => value.counterCoverage !== false);
  const serverErrors = values.reduce((sum, value) => sum + (value.serverErrors || 0), 0);
  const throttled = values.reduce((sum, value) => sum + (value.throttled || 0), 0);
  return {
    rps: values.length ? values.reduce((sum, value) => sum + (value.ratePerSecond || 0), 0) : null,
    inFlight:
      values.length && values.every(value => Number.isFinite(value.inFlight))
        ? values.reduce((sum, value) => sum + value.inFlight, 0)
        : null,
    samples: values.length ? samples : null,
    serverErrors: complete ? serverErrors : null,
    throttled: complete ? throttled : null,
    timeouts: values.reduce((sum, value) => sum + (value.timeouts || 0), 0),
    p50Ms: histogram.percentile(counts, 50),
    p95Ms: histogram.percentile(counts, 95),
    p99Ms: histogram.percentile(counts, 99),
    errorRatePct: samples ? (serverErrors / samples) * 100 : null,
    histogram: counts,
    windowMs: 900000,
    rateWindowMs: 60000,
    coverage: complete ? "complete" : "partial",
    cluster: slo.cluster
  };
}
function metric(value, unit, source, extra = {}) {
  const metadata = meta(source);
  return {
    ...metadata,
    unit,
    value: value ?? null,
    ...extra,
    state: value === null || value === undefined ? "unavailable" : metadata.state
  };
}
function filterOptions(input = {}) {
  const window = [15, 60, 1440].includes(Number(input.window)) ? Number(input.window) : 15;
  const node = String(input.node || "local").slice(0, 160),
    environment = String(input.environment || release().environment);
  return { window, node, environment };
}
function sectionData(name, value) {
  if (!value) return value;
  if (name === "cache") return { status: value.status, node: value.node, latest: value.latest };
  if (name === "health") {
    const { errors, ...result } = value;
    return result;
  }
  if (name === "database")
    return {
      status: value.status,
      checkedAt: value.checkedAt,
      connection: value.connection,
      totals: value.totals,
      operations: value.operations,
      growth: value.growth
    };
  if (name === "databasePerformance")
    return {
      measuredAt: value.measuredAt,
      commandMonitoring: value.commandMonitoring,
      pool: value.pool,
      shapes: value.shapes?.slice(0, 5),
      replication: value.replication,
      recovery: value.recovery
    };
  if (name === "slo")
    return {
      status: value.status,
      capacity: value.capacity,
      breaches: value.breaches,
      cluster: value.cluster
        ? {
            ...value.cluster,
            nodes: value.cluster.nodes?.slice(0, 16).map(({ instanceId, label, measuredAt, state, release }) => ({
              instanceId,
              label,
              measuredAt,
              state,
              release
            }))
          }
        : null
    };
  if (name === "source")
    return {
      measuredAt: value.measuredAt,
      nodes: value.nodes,
      branches: {
        state: value.branches?.state,
        data: value.branches?.data
          ? {
              desiredSha: value.branches.data.desiredSha,
              pullRequests: value.branches.data.pullRequests?.data?.slice(0, 5)
            }
          : null
      },
      local: {
        release: value.local?.release,
        addonDigest: value.local?.addonDigest,
        migrationDigest: value.local?.migrationDigest,
        config: { fingerprint: value.local?.config?.fingerprint }
      }
    };
  if (name === "hosts")
    return {
      measuredAt: value.measuredAt,
      items: value.items?.map(item => ({
        host: { id: item.host.id, slot: item.host.slot, label: item.host.label, environment: item.host.environment },
        state: item.state,
        measuredAt: item.measuredAt,
        receivedAt: item.receivedAt,
        data: item.data
          ? {
              identity: item.data.identity,
              bootId: item.data.bootId,
              cpuPercent: item.data.cpuPercent,
              memory: item.data.memory,
              mounts: item.data.mounts,
              services: item.data.services,
              tls: item.data.tls
            }
          : null
      }))
    };
  if (name === "backup") {
    const verification = item =>
      item
        ? Object.fromEntries(
            ["id", "source", "checkedAt", "success", "scope", "serviceRecovery", "durationMs"].map(key => [
              key,
              item[key]
            ])
          )
        : null;
    return {
      latest: value.latest,
      checksum: verification(value.checksum),
      offsite: verification(value.offsite),
      restoreDrill: verification(value.restoreDrill),
      pitr: value.pitr
    };
  }
  if (name === "release")
    return {
      runtime: value.runtime,
      runtimeObservedAt: value.runtimeObservedAt,
      deployments: value.deployments,
      deploymentHistoryAvailable: value.deploymentHistoryAvailable,
      latestDeployment: value.latestDeployment,
      providers: value.providers?.map(({ id, enabled, configured, status, fresh, evidence }) => ({
        id,
        enabled,
        configured,
        status,
        fresh,
        completedAt: evidence?.completedAt
      }))
    };
  return value;
}
function workersSnapshot(user) {
  if (!permissions.can(user, "jobs.read")) return null;
  const { state, measuredAt, intervalMs } = meta("workers");
  return {
    state,
    measuredAt,
    intervalMs,
    ageMs: measuredAt ? Math.max(0, Date.now() - Date.parse(measuredAt)) : null,
    data: require("./workerOverview").view(sources.get("workers")?.value, user)
  };
}
function snapshot(user, input = {}) {
  const filters = filterOptions(input),
    sections = {},
    hostCatalog = [],
    can = grant => permissions.can(user, grant);
  const matching = ["local", nodeId].includes(filters.node) && filters.environment === release().environment;
  for (const [name, definition] of Object.entries(definitions)) {
    if (name === "workers" || !can(definition.grant)) continue;
    const metadata = meta(name);
    sections[name] = {
      ...metadata,
      ...(matching ? {} : { state: "unavailable" }),
      data: matching ? (sectionData(name, sources.get(name)?.value) ?? null) : null
    };
  }
  if (can("api.read") || can("system.read")) {
    const metadata = meta("slo");
    sections.api = {
      ...metadata,
      state: matching ? metadata.state : "unavailable",
      data: matching ? apiSummary(sources.get("slo")?.value) : null
    };
  }
  const health = sections.health?.data,
    slo = sections.slo?.data,
    api = sections.api?.data,
    backup = sections.backup?.data;
  if (can("capacity.read")) {
    const visibleHosts = sectionData("hosts", sources.get("hosts")?.value);
    if (visibleHosts) {
      hostCatalog.push(
        ...(visibleHosts.items || [])
          .filter(item => item.host.environment === filters.environment)
          .map(item => ({ id: item.host.id, label: item.host.label, environment: item.host.environment }))
      );
      visibleHosts.items = (visibleHosts.items || []).filter(
        item =>
          item.host.environment === filters.environment &&
          (["local", nodeId].includes(filters.node) || filters.node === item.host.id)
      );
      sections.hosts = { ...meta("hosts"), data: visibleHosts };
    }
  }
  const hostSample = sections.hosts?.data?.items?.find(item => item.host.id === (matching ? "primary" : filters.node));
  const hostData = hostSample?.state === "available" ? hostSample.data : null;
  const hostMount = hostData?.mounts?.find(item => item.state === "available")?.data;
  const hostMetric = (value, unit) => ({
    ...meta("hosts"),
    state:
      value === null || value === undefined
        ? "unavailable"
        : meta("hosts").state === "available"
          ? hostSample.state
          : "stale",
    value: value ?? null,
    unit,
    environment: filters.environment,
    node: hostSample?.host?.id || null,
    host: hostData?.identity || null,
    bootId: hostData?.bootId || null,
    source: "forced_ssh_host_agent",
    scope: "host",
    measuredAt: hostSample?.measuredAt,
    receivedAt: hostSample?.receivedAt
  });
  const kpis = {};
  if (can("system.read")) {
    kpis.cpu = hostData
      ? hostMetric(hostData.cpuPercent, "%")
      : metric(health?.cpu?.usagePercent, "%", "health", {
          scope: "host",
          coverage: "observed_from_container_identity_unavailable"
        });
    kpis.ram = hostData
      ? hostMetric(hostData.memory?.MemAvailableBytes, "bytes")
      : metric(health?.memory?.availableBytes, "bytes", "health");
    kpis.disk = hostMount
      ? { ...hostMetric(hostMount.availableBytes, "bytes"), usedPercent: hostMount.usedPercent }
      : metric(health?.disk?.availableBytes, "bytes", "health", { usedPercent: health?.disk?.usedPercent ?? null });
  }
  if (sections.api) {
    kpis.rps = metric(api?.rps, "requests/s", "slo", { sampleCount: api?.samples ?? 0, windowMs: 60000 });
    kpis.p95 = metric(api?.p95Ms, "ms", "slo", { sampleCount: api?.samples ?? 0, windowMs: 900000 });
    kpis.errors = metric(api?.serverErrors, "count", "slo", {
      sampleCount: api?.samples ?? 0,
      ratePct: api?.errorRatePct ?? null,
      windowMs: 900000
    });
  }
  if (matching && can("jobs.read"))
    kpis.backlog = metric(sources.get("slo")?.value?.capacity?.jobs?.backlog, "jobs", "slo", {
      oldestSeconds: sources.get("slo")?.value?.capacity?.jobs?.oldestQueuedSeconds ?? null
    });
  if (backup) kpis.backup = metric(backup.checksum?.success ? backup.checksum.checkedAt : null, "timestamp", "backup");
  const services = can("system.read")
    ? ["app", "nginx", "mongodb", "redis", ...(can("jobs.read") ? ["worker"] : []), "smtp", "storage"].map(name => {
        const found = {
          worker: sections.worker?.data?.state,
          nginx: hostData?.services?.nginx?.data === "active" ? "up" : null,
          app: health?.runtime ? "up" : null,
          mongodb: health?.mongodb?.status,
          redis: slo?.capacity?.redis?.status,
          smtp: health?.smtp?.status,
          storage: health?.disk?.status
        }[name];
        return {
          name,
          ...meta(
            name === "worker" ? "worker" : name === "nginx" && hostData ? "hosts" : name === "redis" ? "slo" : "health"
          ),
          status: found || "unavailable",
          coverage:
            name === "nginx"
              ? hostData
                ? "host"
                : "not_configured"
              : name === "worker"
                ? "local_process_heartbeat"
                : "container_or_service"
        };
      })
    : [];
  return {
    bootId,
    node: nodeId,
    sequence,
    receivedAt: new Date().toISOString(),
    intervalMs: 5000,
    release: release(),
    filters,
    hosts: hostCatalog,
    kpis,
    services,
    sections,
    history: { ...history.budget(), viewWindowMinutes: filters.window },
    points: matching
      ? (input.latestOnly === true ? ring.slice(-1) : ring)
          .filter(item => item.at >= Date.now() - filters.window * 60000)
          .map(item => ({
            at: item.at,
            ...(can("system.read") ? { cpu: item.cpu, availableBytes: item.availableBytes } : {}),
            ...(sections.api ? { rps: item.rps, p95Ms: item.p95Ms, errorRatePct: item.errorRatePct } : {}),
            version: item.version,
            sha: item.sha
          }))
      : [],
    manifest: Object.entries(definitions)
      .filter(([, def]) => can(def.grant))
      .map(([id, def]) => ({
        id,
        grant: def.grant,
        scope: def.scope,
        source: def.source,
        intervalMs: def.intervalMs,
        unit: def.unit,
        deadlineMs: 2500
      }))
  };
}
function allowed(socket) {
  return Boolean(
    socket.connected &&
    socket.data.userId &&
    socket.data.adminAccessVerified &&
    !socket.data.sessionInvalid &&
    Date.now() < socket.data.expiresAt &&
    permissions.any(socket.data.user || { role: socket.data.role })
  );
}
async function sample() {
  if (pending) return pending;
  pending = (async () => {
    await Promise.all(Object.entries(definitions).map(([name, definition]) => collect(name, definition, Date.now())));
    sequence++;
    const health = meta("health").state === "available" ? sources.get("health")?.value : null,
      api = meta("slo").state === "available" ? apiSummary(sources.get("slo")?.value) : {};
    const values = {
      cpu: health?.cpu?.usagePercent ?? null,
      availableBytes: health?.disk?.availableBytes ?? null,
      rps: api.rps,
      p95Ms: api.p95Ms,
      errorRatePct: api.errorRatePct
    };
    const redis = meta("redis").state === "available" ? sources.get("redis")?.value : null;
    const cacheSample = meta("cache").state === "available" ? sources.get("cache")?.value?.latest : null;
    values.redisCpuPct = redis?.cpuPct ?? null;
    values.redisClients = redis?.state === "available" ? Number(redis.info?.connected_clients) : null;
    values.redisMemoryBytes = redis?.state === "available" ? Number(redis.info?.used_memory) : null;
    values.redisServerHitRatePct = redis?.window?.hitRatePct ?? null;
    values.redisUptimeSeconds = redis?.state === "available" ? Number(redis.info?.uptime_in_seconds) : null;
    values.redisEvictions = redis?.state === "available" ? Number(redis.info?.evicted_keys) : null;
    values.redisEvictionsInSample = redis?.window?.evictions ?? null;
    values.redisErrorsInSample = cacheSample?.redisConfigured ? (cacheSample.changes?.redisErrors ?? null) : null;
    values.l1HitRate = cacheSample?.l1HitRate ?? null;
    values.redisLatencyMs = cacheSample?.redisConnected ? (cacheSample.redisLatencyMs ?? null) : null;
    ring.push({ at: Date.now(), ...values, version: release().coreVersion, sha: release().releaseSha });
    if (ring.length > 720) ring.shift();
    const bucket = Math.floor(Date.now() / 300000);
    if (bucket !== lastHistoryBucket) {
      lastHistoryBucket = bucket;
      history.write(8, values, { identity: nodeId + ":" + bootId }).catch(() => {});
    }
    for (const [socket, options] of watchers) {
      if (!allowed(socket)) {
        watchers.delete(socket);
        continue;
      }
      const user = socket.data.user || { role: socket.data.role };
      if (options.workersOnly) {
        const workers = workersSnapshot(user);
        if (!workers) watchers.delete(socket);
        else socket.emit("admin-operations:update", { generation: options.generation, workers });
      } else {
        socket.emit("admin-operations:update", {
          generation: options.generation,
          ...snapshot(user, options)
        });
      }
    }
  })().finally(() => {
    pending = null;
  });
  return pending;
}
function subscribe(socket, input = {}) {
  if (!allowed(socket)) throw new AppError(403, "errors.forbidden");
  if (input.enabled === false) {
    unsubscribe(socket);
    return { watching: false, generation: input.generation };
  }
  const options = {
    ...filterOptions(input),
    generation: String(input.generation || "").slice(0, 80),
    latestOnly: input.latestOnly === true,
    workersOnly: input.workersOnly === true
  };
  const user = socket.data.user || { role: socket.data.role };
  const data = options.workersOnly ? { workers: workersSnapshot(user) } : snapshot(user, options);
  if (options.workersOnly && !data.workers) throw new AppError(403, "errors.forbidden");
  watchers.set(socket, options);
  return { watching: true, generation: options.generation, ...data };
}
function unsubscribe(socket) {
  watchers.delete(socket);
}
function invalidateHosts() {
  const source = sources.get("hosts");
  if (source) source.attemptedAt = 0;
}
function start() {
  if (timer || process.env.ADMIN_OPERATIONS_ENABLED === "false") return;
  require("./adminCapacity").start();
  sample().catch(() => {});
  timer = setInterval(() => sample().catch(() => {}), 5000);
  timer.unref?.();
}
function stop() {
  require("./adminCapacity").stop();
  clearInterval(timer);
  timer = null;
  watchers.clear();
  sources.clear();
  ring.length = 0;
}
module.exports = {
  start,
  stop,
  sample,
  snapshot,
  workersSnapshot,
  subscribe,
  unsubscribe,
  allowed,
  apiSummary,
  metric,
  filterOptions,
  definitions,
  invalidateHosts,
  deadline
};
