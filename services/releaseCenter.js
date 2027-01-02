"use strict";
const mongoose = require("mongoose");
const os = require("node:os");
const AppError = require("./appError");
const policy = require("./releasePolicy");
const identity = require("./releaseIdentity");
const updates = require("./systemUpdates");
const lock = require("./operationLock");
const audit = require("./audit");
const logger = require("./logger");
const { instanceId } = require("./runtimeIdentity");
const key = "production-release-policy";
const active = run =>
  ["queued", "waiting", "pending", "in_progress", "requested", "requested_unconfirmed"].includes(run?.status);
const store = () => mongoose.connection.db.collection("taskcentersettings");
let timer,
  pending,
  banner = null;
let api = [],
  errors = 0;
let lastTicks = null;

function meter(req, res, next) {
  if (timer && req.path.startsWith("/api/") && !/^\/api\/system\/(?:health|ready)$/.test(req.path)) {
    const start = performance.now();
    res.once("finish", () => {
      if (api.length >= 20000 || (res.statusCode === 503 && res.getHeader("X-Production-Update") === "1")) return;
      api.push(Math.round(performance.now() - start));
      if (res.statusCode >= 500) errors++;
    });
  }
  next();
}
function resources() {
  const ticks = os
    .cpus()
    .reduce((a, { times }) => [a[0] + times.idle, a[1] + Object.values(times).reduce((s, n) => s + n, 0)], [0, 0]);
  const before = lastTicks;
  lastTicks = ticks;
  return {
    cpu:
      before && ticks[1] > before[1] ? Math.round(100 * (1 - (ticks[0] - before[0]) / (ticks[1] - before[1]))) : null,
    ram: Math.round(100 * (1 - os.freemem() / os.totalmem())),
    online: require("./userPresence").onlineCount()
  };
}
function scope(p) {
  if (
    !p ||
    p.transportError ||
    p.error ||
    !Array.isArray(p.runs) ||
    !Number.isSafeInteger(p.repositoryId) ||
    p.repositoryId < 1 ||
    !/^[a-f0-9]{64}$/.test(p.generation)
  )
    throw new AppError(503, "errors.service_unavailable");
  return "release:" + p.generation;
}
async function admission(req, action, target, metadata) {
  if (!(await audit.record(req, { action: "system.release_" + action, resource: "system", target, metadata })))
    throw new AppError(503, "errors.service_unavailable");
}
function mergeHistory(production, data) {
  const rows = new Map((data.history || []).map(i => [i.key, i]));
  for (const run of production.runs) {
    if (run.status !== "completed" || run.assessment?.status === "skipped") continue;
    const item = policy.report(run);
    if (item) rows.set(item.key, { ...rows.get(item.key), ...item });
  }
  return [...rows.values()].sort((a, b) => b.started - a.started).slice(0, 365);
}
function phase(run) {
  return active(run)
    ? "starting"
    : run?.assessment?.eligibleHistory
      ? "deployed"
      : run?.assessment?.activation === "restored"
        ? "restored"
        : run?.status === "completed" && run?.assessment?.status !== "skipped"
          ? "failed"
          : "";
}
// Read the active repository's journal without triggering an update check,
// polling a deployment or evaluating a rollback.
async function timelineHistory() {
  return historyFor(await updates.readProduction());
}
async function historyFor(production) {
  const id = scope(production);
  const row = await store().findOne({ _id: id }, { projection: { history: 1 }, maxTimeMS: 1500 });
  return mergeHistory(production, row || {});
}

async function snapshot(query = {}) {
  const production = await updates.readProduction();
  const id = scope(production);
  const data = (await store().findOne({ _id: id })) || {};
  const from = Number(query.from || 0),
    to = Number(query.to || Date.now());
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from)
    throw new AppError(400, "errors.validation");
  const all = mergeHistory(production, data);
  const history = all.filter(i => i.started >= from && i.started <= to);
  const candidate = await updates.run("update-email-status").catch(() => null);
  const risk =
    candidate?.source?.generation === production.generation && candidate.updateAvailable
      ? policy.risk(candidate.release?.analysis)
      : null;
  const capture = production.runs.some(run => active(run) && run.host?.phase === "verified_backup_and_journal")
    ? await store().findOne({
        _id: "release-capture",
        releaseSha: identity.current().releaseSha,
        at: { $gt: Date.now() - 300000 }
      })
    : null;
  return {
    capture: capture ? { stage: capture.stage, bytes: capture.bytes, completed: capture.completed } : null,
    generation: production.generation,
    revision: data.revision || 0,
    policy: policy.policy(data.policy || {}),
    state: data.state || {},
    history,
    risk,
    summary: { ...policy.summary(history), eta: policy.summary(all).eta, samples: policy.summary(all).samples },
    monitor: data.monitor || null
  };
}
async function save(req) {
  const { generation, revision, settings, confirm } = req.body || {};
  const next = policy.policy(settings);
  if (confirm !== "RELEASE" || !Number.isSafeInteger(revision) || revision < 0)
    throw new AppError(400, "errors.validation");
  return lock.run(
    key,
    async lease => {
      const production = await updates.readProduction(true);
      const id = scope(production);
      const old = await store().findOne({ _id: id });
      if (generation !== production.generation || revision !== (old?.revision || 0) || production.runs.some(active))
        throw new AppError(409, "errors.validation");
      await admission(req, "policy", generation, { revision, settings: next });
      lease.assert();
      const result = await store().updateOne(
        { _id: id, ...(revision ? { revision } : { revision: { $exists: false } }) },
        { $set: { policy: next, revision: revision + 1 }, $unset: { "state.due": "" } },
        { upsert: !old }
      );
      if (!(result.modifiedCount || result.upsertedCount)) throw new AppError(409, "errors.validation");
      return snapshot();
    },
    { key }
  );
}
function publishBanner(value) {
  banner = value;
  require("./realtime").io?.emit("release:maintenance", value);
}
function setBanner(value) {
  if (JSON.stringify(banner) === JSON.stringify(value)) return;
  publishBanner(value);
  require("./realtimeCluster")
    .publish("release-maintenance", { until: value?.until || 0, due: value?.due || 0 })
    .catch(() => {});
}
function receiveBanner({ until, due }) {
  if (Number.isSafeInteger(until) && Number.isSafeInteger(due) && until <= Date.now() + 4 * 3600000)
    publishBanner(until > Date.now() ? { until, due } : null);
}
async function notice(event, p, sha, code) {
  const users = await require("../models/User")
    .find({ role: "admin", active: true, status: "active" })
    .select("role permissions settings.language +telegram.chatId")
    .limit(100)
    .lean();
  for (const user of users) {
    if (!require("./adminPermissions").can(user, "updates.read")) continue;
    const lang = user.settings?.language === "en" ? "en" : "vi";
    const messageKey = "release_center.event_" + event;
    const params = { sha: sha.slice(0, 8) };
    const tasks = [
      require("./notification").create({
        userId: user._id,
        category: "system",
        titleKey: "release_center.title",
        messageKey,
        params,
        lang,
        dedupeKey: "release:" + code,
        data: { url: "/admin?tab=updates" }
      })
    ];
    if (p.telegram && user.telegram?.chatId)
      tasks.push(
        require("./telegram").sendMessage(user.telegram.chatId, require("./i18n").translate(lang, messageKey, params))
      );
    const failure = (await Promise.allSettled(tasks)).some(r => r.status === "rejected");
    if (failure) logger.warn("release.notification_failed", { event });
  }
}
function nextWatch(previous, run, p, signals, now) {
  const m =
    previous?.key === run.key
      ? previous
      : {
          key: run.key,
          until: run.end + p.watch * 60000,
          baseline: signals.baseline || null,
          unready: 0,
          hot: 0,
          missed: 0,
          boots: [],
          restarts: 0,
          status: "watching"
        };
  if (m.status !== "watching") return m;
  if (now > m.until) {
    m.status =
      m.samples > 0 &&
      now - m.checkedAt <= 90000 &&
      signals.ready &&
      signals.worker &&
      !m.unready &&
      !m.missed &&
      !m.hot
        ? "stable"
        : "review";
    return m;
  }
  if (m.checkedAt && now - m.checkedAt > 90000) {
    m.status = "review";
    return m;
  }
  m.samples = (m.samples || 0) + 1;
  if (m.instance && m.instance !== instanceId) m.boots.push(now);
  m.boots = m.boots.filter(t => now - t < 300000);
  Object.assign(m, {
    instance: instanceId,
    checkedAt: now,
    requests: signals.requests,
    errors: signals.errors,
    p95: signals.p95,
    cpu: signals.cpu,
    ram: signals.ram,
    unready: signals.ready ? 0 : m.unready + 1,
    missed: signals.worker ? 0 : m.missed + 1,
    hot: Math.max(signals.cpu, signals.ram) > p.resourcePercent ? m.hot + 1 : 0,
    restarts: m.boots.length
  });
  m.reason = policy.incident(p, m);
  if (m.reason) m.status = "review";
  return m;
}
async function rollback(run, generation, lease) {
  const safety = await require("./releaseAssessment").safety();
  if (safety.blocker || !safety.backupFreeBytes) return false;
  const check = await updates.checkRollback(run.baseline);
  if (
    !timer ||
    require("./nodeLifecycle").isDraining() ||
    !check.eligible ||
    check.migration !== "compatible" ||
    check.baselineSha !== run.sha ||
    check.target !== run.baseline ||
    check.counts?.migration !== 0
  )
    return false;
  const fresh = await updates.readProduction(true);
  if (
    scope(fresh) !== "release:" + generation ||
    fresh.runs.some(active) ||
    fresh.runs[0]?.sha !== run.sha ||
    fresh.runs[0].runId + "-" + fresh.runs[0].attempt !== run.key ||
    !fresh.runs[0]?.assessment?.eligibleHistory ||
    identity.current().releaseSha !== run.sha
  )
    return false;
  await admission(null, "rollback", run.baseline, { baselineSha: run.sha, attempt: run.key });
  lease.assert();
  const result = await updates.trigger("rollback", run.baseline);
  return result?.started === true;
}
async function observe(lease) {
  const production = await updates.readProduction();
  const id = scope(production);
  const old = (await store().findOne({ _id: id })) || {};
  const p = policy.policy(old.policy || {}),
    state = { ...old.state },
    history = mergeHistory(production, old);
  const now = Date.now(),
    resource = resources(),
    current = identity.current();
  const recovering = production.recovery && !["active", "rolled_back"].includes(production.recovery.phase);
  const running = production.runs.some(active);
  const latest = production.runs[0];
  const last = history[0];
  if (
    !running &&
    latest?.assessment?.bound &&
    latest.status === "completed" &&
    ["verified", "restored"].includes(latest.assessment.activation) &&
    latest.assessment.observedSha === current.releaseSha
  ) {
    // Only clear markers established before this attempt finished.
    const settled = Date.parse(latest.assessment.observedAt);
    if (Number.isFinite(settled) && now - settled < 4 * 3600000)
      await require("../models/OperationLock").deleteOne({
        _id: "release-primary",
        kind: "release-primary",
        expiresAt: { $lte: new Date(settled + 4 * 3600000) }
      });
  }
  const priorDecision = state.decision;
  const previousStatus = old.monitor?.status;
  let monitor = old.monitor || null;
  let event = phase(latest),
    sha = latest?.sha,
    code = latest?.runId + "-" + latest?.attempt;
  const persist = async () => {
    lease.assert();
    await store().updateOne({ _id: id }, { $set: { state, history, monitor } }, { upsert: true });
  };
  const timings = api,
    errorCount = errors;
  api = [];
  errors = 0;
  if (
    last?.success &&
    last.sha === current.releaseSha &&
    latest?.sha === last.sha &&
    !running &&
    last.end <= now &&
    (last.end >= now - p.watch * 60000 || (monitor?.key === last.key && monitor.status === "watching"))
  ) {
    const workers = await require("../models/WorkerPresence").distinct("kind", {
      releaseSha: last.sha,
      lastSeenAt: { $gte: new Date(now - 60000) },
      draining: false
    });
    const before = monitor?.key === last.key ? monitor.status : null;
    monitor = nextWatch(
      monitor,
      last,
      p,
      {
        ...resource,
        ready: require("./health").ready().ready,
        worker: workers.includes("core") && workers.includes("fleet"),
        requests: timings.length,
        errors: errorCount,
        p95: policy.percentile(timings),
        baseline: history.find(i => i.sha === last.baseline && i.success)?.performance?.p95
      },
      now
    );
    if (monitor.status === "watching" || monitor.checkedAt === now) {
      const prev = last.performance || {};
      last.performance = {
        cpu: Math.max(prev.cpu || 0, resource.cpu || 0),
        ram: Math.max(prev.ram || 0, resource.ram),
        p95: timings.length ? Math.max(prev.p95 || 0, monitor.p95) : (prev.p95 ?? null),
        requests: (prev.requests || 0) + timings.length,
        errors: (prev.errors || 0) + errorCount
      };
    }
    if (monitor.status === "review" && before !== "review" && state.locked !== last.sha) {
      state.locked = last.sha;
      event = "review";
      await persist();
      if (monitor.reason && p.autoRollback && last.baseline !== last.sha) {
        try {
          if (await rollback(last, production.generation, lease)) {
            monitor.status = "recovering";
            event = "rollback";
          }
        } catch {
          logger.warn("release.rollback_blocked");
        }
      }
    }
  }
  state.online = resource.online;
  state.decision = p.mode;
  if (!["patch", "scheduled"].includes(p.mode) || running) state.due = 0;
  if (
    monitor?.status === "watching" &&
    (monitor.key !== last?.key || current.releaseSha !== last?.sha || monitor.until < now)
  )
    monitor.status = "review";
  if (
    !running &&
    !recovering &&
    (p.notify || ["patch", "scheduled"].includes(p.mode)) &&
    monitor?.status !== "watching"
  ) {
    const candidate = await updates.run("update-email-status");
    if (
      candidate.source?.generation !== production.generation ||
      candidate.source?.repositoryId !== production.repositoryId
    )
      throw new AppError(409, "errors.validation");
    if (
      candidate.updateAvailable &&
      candidate.current?.sha === current.releaseSha &&
      /^[a-f0-9]{40}$/.test(candidate.latest?.sha || "")
    ) {
      const target = candidate.latest.sha;
      if (state.target !== target) {
        Object.assign(state, { target, firstSeen: now, due: 0 });
        event = "available";
        sha = target;
        code = target;
      }
      if (["patch", "scheduled"].includes(p.mode)) {
        const data = await updates.run("status");
        if (
          data.latest?.sha !== target ||
          data.release?.repositoryId !== production.repositoryId ||
          data.release.repository !== production.repository
        )
          return;
        const safety = await require("./releaseAssessment").safety();
        state.decision = policy.checkDispatch(
          p,
          data,
          {
            ...state,
            busy: !!safety.blocker || ["queued", "running"].includes(data.state?.status) || current.source === "editor",
            capacity:
              safety.backupFreeBytes >= 2 ** 31 &&
              resource.cpu !== null &&
              Math.max(resource.cpu, resource.ram) < p.resourcePercent
          },
          now
        );
        if (state.decision === "ready") {
          if (!state.due) {
            state.due = now + 60000;
            event = "scheduled";
            sha = target;
            code = target;
          } else if (now >= state.due) {
            const fresh = await updates.readProduction(true);
            if (!timer || require("./nodeLifecycle").isDraining() || scope(fresh) !== id || fresh.runs.some(active))
              return;
            await admission(null, "dispatch", target, { baselineSha: current.releaseSha, revision: old.revision });
            state.requested = target;
            state.due = 0;
            state.decision = "dispatching";
            await persist();
            try {
              const result = await updates.trigger("deploy", target);
              if (!result?.started) state.decision = "review";
            } catch {
              state.decision = "review";
              state.locked = target;
              event = "failed";
              sha = target;
              code = target;
            }
          }
        } else state.due = 0;
      }
    } else state.due = 0;
  }
  const scheduled = state.due && state.decision === "ready";
  const watching =
    monitor?.status === "watching" &&
    monitor.key === last?.key &&
    last.sha === current.releaseSha &&
    monitor.until > now;
  const enabled = p.banner && (running || scheduled || watching);
  const due = scheduled ? state.due : 0;
  if (enabled && (!banner || banner.due !== due || banner.until < now + 60000)) setBanner({ due, until: now + 180000 });
  if (!enabled && banner) setBanner(null);
  const recovery = production.recovery;
  if (recovery && (recovery.alert || !["active", "post_verification_pending"].includes(recovery.phase))) {
    const kind = recovery.alert
      ? "recovery_blocked"
      : recovery.phase === "rolled_back"
        ? "restored"
        : "recovery_started";
    const key = [recovery.transaction, kind].join(":");
    if (state.lastRecovery !== key) {
      await admission(null, "recovery_observed", recovery.targetSha, {
        transaction: recovery.transaction,
        runId: recovery.runId,
        attempt: recovery.attempt,
        phase: recovery.phase,
        attempts: recovery.attempts,
        stale: recovery.stale
      });
      state.lastRecovery = key;
      require("./realtime").emitLocalPermission("updates.read", "system:updates:center", {});
    }
    const recoveryKey = kind + ":" + recovery.runId + "-" + recovery.attempt;
    if (p.notify && !(state.sent || []).includes(recoveryKey)) {
      state.sent = [...(state.sent || []), recoveryKey].slice(-80);
      await persist();
      await notice(kind, p, recovery.targetSha, recoveryKey);
    }
  }
  const noticeKey = event + ":" + code;
  const send =
    p.notify &&
    event &&
    sha &&
    !(state.sent || []).includes(noticeKey) &&
    (["scheduled", "available", "review", "rollback"].includes(event) || Date.parse(latest?.updatedAt) > now - 3600000);
  if (send) state.sent = [...(state.sent || []), noticeKey].slice(-80);
  await persist();
  if (send) await notice(event, p, sha, noticeKey);
  if (watching || running || state.decision !== priorDecision || previousStatus !== monitor?.status || send)
    require("./realtime").emitLocalPermission("updates.read", "system:updates:center", {});
}
function tick() {
  if (pending) return pending;
  pending = (async () => {
    if (await updates.available()) await lock.run(key, observe, { key });
  })()
    .catch(error => {
      if (error.code !== "operation_lock_busy") logger.warn("release.observation_unavailable");
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}
function start() {
  if (
    timer ||
    process.env.NODE_ENV !== "production" ||
    process.env.VPS_NODE_ID ||
    process.env.STAGING_SANDBOX === "true" ||
    identity.current().source === "editor"
  )
    return;
  timer = setInterval(tick, 30000);
  timer.unref();
  void tick();
}
function stop() {
  clearInterval(timer);
  timer = null;
  api = [];
  errors = 0;
  return pending;
}
async function analyze(req) {
  const profiles = require("./adminAssistantProfiles");
  profiles.assertAdmin(req);
  const profile = await profiles.read();
  if (!profile.enabled || (profile.authMode !== "none" && !profile.apiKey))
    throw new AppError(409, "admin_ai.not_configured");
  const data = await snapshot();
  const candidate = await updates.run("update-email-status");
  if (candidate.source?.generation !== data.generation) throw new AppError(409, "errors.validation");
  const risk = policy.risk(candidate.release?.analysis);
  // Only numbers, booleans and fixed enums cross the provider boundary.
  const history = data.history.slice(0, 10).map(i => ({
    success: i.success,
    rollback: i.rollback,
    seconds: i.duration / 1000,
    stages: i.stages,
    metrics: i.metrics,
    performance: i.performance,
    failure: [
      "canary_regression",
      "docker_backup_failed",
      "docker_backup_timeout",
      "docker_provider_check_failed",
      "docker_build_failed"
    ].includes(i.reason)
      ? i.reason
      : !i.success
        ? "unknown"
        : null
  }));
  const input = {
    instructions:
      "Provide advisory release analysis in " +
      (req.lang === "en" ? "English" : "Vietnamese") +
      ". Explain probable causes, uncertainty, estimated time, risk and safe checks. Do not issue commands or claim actions. No tools.",
    messages: [{ role: "user", content: JSON.stringify({ risk, history }) }],
    maxTokens: 700
  };
  await admission(req, "advice", data.generation, { samples: history.length, score: risk.score });
  const output = await require("./adminAssistantUsage").run(req, profile, input, () =>
    require("./adminAssistantProvider").complete(profile, input)
  );
  return { advice: profiles.mask(String(output.content || "")).slice(0, 4000) };
}
module.exports = {
  timelineHistory,
  historyFor,
  snapshot,
  save,
  analyze,
  start,
  stop,
  meter,
  nextWatch,
  mergeHistory,
  receiveBanner,
  get banner() {
    return banner && banner.until > Date.now() ? banner : null;
  }
};
