"use strict";
// Projections, never raw provider responses. No commands, sockets, arbitrary
// queries, private logs, browser cookies or user-supplied target URLs.
const { createHash } = require("node:crypto");
const { z } = require("zod");
const access = require("../tasks/access");
const tasks = require("../tasks/readModel");
const states = require("../tasks/stateMachine");
const permission = require("../adminPermissions");
const Task = require("../../models/SystemTask");
const when = z.iso.datetime();
const count = z.number().int().nonnegative();
const flag = z.boolean();
const optionalTime = when.nullable();
const refType = z.string().regex(/^[a-f0-9]{16}$/);
const digest = (kind, id) =>
  createHash("sha256")
    .update(kind + ":" + String(id))
    .digest("hex")
    .slice(0, 16);
const iso = value => (value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toISOString() : null);
const recent = (now, at, span) => !!at && now >= Date.parse(at) && now - Date.parse(at) < span;
const empty = z.strictObject({});
const take = z.number().int().min(1).max(20).optional();
const page = z.strictObject({ limit: take });
const list = (schema, max = 20) => z.strictObject({ items: z.array(z.strictObject(schema)).max(max), limited: flag });
const summary = z.strictObject({ total: count, stale: count, failed: count, active: count });
const stats = rows => ({
  total: rows.length,
  stale: rows.filter(r => r.stale).length,
  failed: rows.filter(r => r.failed).length,
  active: rows.filter(r => r.active).length
});
const tools = Object.create(null);
function add(name, grants, description, inputSchema, outputSchema, read) {
  tools[name] = {
    grants,
    description,
    inputSchema,
    outputSchema,
    read,
    scope: "mcp." + name.replaceAll("_", ".") + ".read"
  };
}
function allowed(user, name) {
  if (!Object.hasOwn(tools, name)) return false;
  if (tools[name].adminOnly && user?.role !== "admin") return false;
  return tools[name].grants.every(grant =>
    grant === "tasks.read" ? access.canRead(user) : permission.can(user, grant)
  );
}
const taskGrants = ["tasks.read"];
const taskShape = {
  taskId: z.string().regex(/^[a-f0-9]{24}$/),
  status: z.enum(states.STATUSES),
  progress: z.number().min(0).max(100).nullable(),
  stale: flag,
  updatedAt: when
};
function projectTask(row, now) {
  const updatedAt = iso(row.updatedAt);
  return {
    taskId: String(row._id),
    status: row.status,
    progress: row.progress ?? null,
    stale: row.stale !== false || (!states.isTerminal(row.status) && !recent(now, updatedAt, 90000)),
    updatedAt
  };
}
async function taskRows(user, query, extra = {}, limit = 10) {
  const { scope, filter } = tasks.filterTask({ user, query });
  const docs = await Task.find({ $and: [scope, filter, extra, { deletedAt: null, erasedAt: null }] })
    .select(
      "status progress stale updatedAt kind actor category sourceNamespace metadata.sha metadata.runId metadata.runAttempt metadata.workflow metadata.backupId metadata.source deletedAt"
    )
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .maxTimeMS(1500)
    .lean();
  return { items: docs.slice(0, limit).filter(row => access.canReadTask(user, row)), limited: docs.length > limit };
}
for (const name of ["task_list", "task_failures"]) {
  const failed = name === "task_failures";
  add(
    name,
    taskGrants,
    failed
      ? "Recent visible failures, timeouts and interruptions. No log text."
      : "Newest tasks currently visible in Task Center. No titles or logs.",
    failed ? page : z.strictObject({ limit: take, status: z.enum(states.STATUSES).optional() }),
    list(taskShape),
    async (user, args, now) => {
      const rows = await taskRows(
        user,
        { status: failed ? ["failed", "timed_out", "interrupted"] : args.status },
        {},
        args.limit
      );
      return { ...rows, items: rows.items.map(r => projectTask(r, now)) };
    }
  );
}
add(
  "task_summary",
  taskGrants,
  "Task Center totals by state. Excludes archived, erased and deleted tasks.",
  empty,
  z.strictObject({ total: count, active: count, failed24h: count, stale: count }),
  async (user, args, now) => {
    const { scope, filter } = tasks.filterTask({ user });
    const terminal = states.STATUSES.filter(s => states.isTerminal(s));
    const number = cond => ({ $sum: { $cond: [cond, 1, 0] } });
    const active = { $and: [{ $ne: ["$isTerminal", true] }, { $not: [{ $in: ["$status", terminal] }] }] };
    const ended = { $ifNull: ["$finishedAt", "$updatedAt"] };
    const [row] = await Task.aggregate([
      { $match: { $and: [scope, filter, { deletedAt: null, erasedAt: null }] } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          active: number(active),
          failed24h: number({
            $and: [
              { $eq: ["$status", "failed"] },
              { $gte: [ended, new Date(now - 86400000)] },
              { $lte: [ended, new Date(now)] }
            ]
          }),
          stale: number({
            $and: [
              active,
              {
                $or: [
                  { $ne: ["$stale", false] },
                  { $lt: ["$updatedAt", new Date(now - 90000)] },
                  { $gt: ["$updatedAt", new Date(now)] }
                ]
              }
            ]
          })
        }
      }
    ]).option({ maxTimeMS: 1500 });
    return { total: row?.total || 0, active: row?.active || 0, failed24h: row?.failed24h || 0, stale: row?.stale || 0 };
  }
);
const sha = z
  .string()
  .regex(/^[0-9a-f]{40}$/)
  .nullable();
const ciShape = { ...taskShape, sha, runId: count.nullable(), attempt: count.nullable() };
for (const name of ["github_ci_status", "deployment_history", "deployment_status"]) {
  const deploy = name !== "github_ci_status";
  add(
    name,
    ["updates.read", ...taskGrants],
    deploy
      ? "Recorded deploy.yml workflow states. These observations do not attest runtime readiness."
      : "Recorded GitHub Actions states for the selected repository. No live provider call.",
    name === "deployment_status" ? empty : page,
    list(ciShape),
    async (user, args, now) => {
      const source = await require("../githubRepository").current();
      if (!source?.repositoryId) return null;
      const rows = await taskRows(
        user,
        { taskGroup: "github" },
        {
          sourceNamespace: "github-actions",
          "metadata.repositoryId": source.repositoryId,
          ...(deploy ? { "metadata.workflow": ".github/workflows/deploy.yml" } : {})
        },
        name === "deployment_status" ? 1 : args.limit
      );
      return {
        ...rows,
        items: rows.items.map(r => ({
          ...projectTask(r, now),
          sha: r.metadata.sha || null,
          runId: r.metadata.runId ?? null,
          attempt: r.metadata.runAttempt ?? null
        }))
      };
    }
  );
}
add(
  "github_pr_status",
  ["updates.read"],
  "Latest signed pull request events for this repository. A closed event alone is not proof of merge.",
  z.strictObject({ number: z.number().int().positive().optional() }),
  list({ number: count, action: z.string().regex(/^[a-z0-9_]{1,48}$/), at: when }),
  async (user, args) => {
    const source = await require("../githubRepository").current();
    if (!source?.repositoryId) return null;
    const rows = await require("../../models/GithubWebhookDelivery")
      .find({
        repositoryId: source.repositoryId,
        event: "pull_request",
        expiresAt: { $gt: new Date() },
        number: args.number ?? { $gt: 0 }
      })
      .sort({ receivedAt: -1 })
      .limit(21)
      .select("number action receivedAt")
      .maxTimeMS(1200)
      .lean();
    return {
      items: rows.slice(0, 20).map(r => ({ number: r.number, action: r.action, at: iso(r.receivedAt) })),
      limited: rows.length > 20
    };
  }
);
const nodeShape = {
  ref: refType,
  role: z.enum(["app", "worker"]),
  environment: z.enum(["production", "staging", "test"]),
  maintenance: flag,
  state: z.enum([
    "registered",
    "provisioning",
    "active",
    "draining",
    "rebuilding",
    "blocked",
    "failed",
    "cleanup_pending",
    "removed"
  ]),
  ready: flag.nullable(),
  stale: flag,
  checkedAt: optionalTime
};
async function nodes(now) {
  const rows = await require("../../models/VpsNode")
    .find({ activeRegistration: true, removedAt: null })
    .sort({ _id: 1 })
    .limit(64)
    .select("role environment state maintenance observed.routing")
    .maxTimeMS(1200)
    .lean();
  return rows.map(row => {
    const route = row.observed?.routing,
      checkedAt = iso(route?.checkedAt),
      stale = !recent(now, checkedAt, 90000);
    return {
      ref: digest("node", row._id),
      role: row.role,
      environment: row.environment,
      state: row.state,
      maintenance: row.maintenance === true,
      checkedAt,
      stale,
      ready: !stale && typeof route.ready === "boolean" ? route.ready : null
    };
  });
}
const fleet = ["loadbalancer.read", "vps.inspect"];
add(
  "vps_list",
  fleet,
  "Registered nodes with opaque references and routing state. No host names or addresses.",
  empty,
  list(nodeShape, 64),
  async (user, args, now) => ({ items: await nodes(now), limited: false })
);
add(
  "vps_health",
  fleet,
  "Counts of active, failed and stale routing observations.",
  empty,
  summary,
  async (user, args, now) =>
    stats(
      (await nodes(now)).map(r => ({
        stale: r.stale,
        failed: r.state === "failed" || r.ready === false,
        active: r.ready === true && !r.maintenance && r.state === "active"
      }))
    )
);
const usage = {
  ref: refType,
  measuredAt: when,
  stale: flag,
  cpuPct: z.number().nonnegative().nullable(),
  memoryUsedPct: z.number().nonnegative().nullable(),
  rssMb: z.number().nonnegative().nullable()
};
async function capacity(user, args, now) {
  const rows = await require("../../models/ClusterCapacityNode")
    .find({})
    .sort({ measuredAt: -1 })
    .select("measuredAt summary.capacity.process")
    .limit(65)
    .maxTimeMS(1000)
    .lean();
  return {
    limited: rows.length > 64,
    items: rows.slice(0, 64).map(r => {
      const p = r.summary?.capacity?.process,
        measuredAt = iso(r.measuredAt);
      return {
        ref: digest("capacity", r._id),
        measuredAt,
        stale: !recent(now, measuredAt, 150000),
        cpuPct: p?.cpuPct ?? null,
        memoryUsedPct: p?.memoryUsedPct ?? null,
        rssMb: p?.rssMb ?? null
      };
    })
  };
}
add(
  "vps_metrics",
  [...fleet, "capacity.read"],
  "Per-instance process samples, not physical host totals. References identify capacity reporters.",
  empty,
  list(usage, 64),
  capacity
);
add(
  "system_metrics",
  ["system.read", "capacity.read"],
  "Application capacity samples with observation times. No machine identifiers.",
  empty,
  list(usage, 64),
  capacity
);
add(
  "system_overview",
  ["system.read"],
  "Release and readiness of this application instance.",
  empty,
  z.strictObject({ version: z.string().max(80), sha, observedAt: when, ready: flag, stale: flag }),
  async (user, args, now) => {
    const release = require("../releaseIdentity").current();
    const { ready, timestamp } = require("../health").ready();
    const stale = !recent(now, timestamp, 30000);
    return {
      version: release.coreVersion,
      sha: release.releaseSha || null,
      ready: !stale && ready === true,
      stale,
      observedAt: timestamp
    };
  }
);
const container = {
  ref: refType,
  state: z.enum(["created", "restarting", "running", "removing", "paused", "exited", "dead"]),
  stale: flag,
  observedAt: optionalTime
};
const dockerGrants = ["docker.read", "loadbalancer.read"];
async function containers(user) {
  const { nodes, limited } = await require("../dockerFleetView").list({ user });
  const items = nodes.flatMap(node =>
    node.items.map(c => ({
      ref: digest("docker", c.id),
      state: c.state,
      stale: node.stale,
      observedAt: iso(node.collectedAt)
    }))
  );
  return {
    items,
    limited: limited || nodes.some(r => r.limited || r.stale),
    missing: nodes.filter(r => r.stale).length
  };
}
add(
  "docker_list",
  dockerGrants,
  "Up to 100 cached container observations. Opaque references only.",
  empty,
  list(container, 100),
  async user => {
    const r = await containers(user);
    return { items: r.items.slice(0, 100), limited: r.limited || r.items.length > 100 };
  }
);
add(
  "docker_health",
  dockerGrants,
  "Cached state counts. A running container is not proof of application readiness.",
  empty,
  summary.extend({ limited: flag, staleNodes: count }),
  async user => {
    const r = await containers(user);
    return {
      ...stats(
        r.items.map(c => ({
          stale: c.stale,
          active: !c.stale && c.state === "running",
          failed: !c.stale && ["dead", "exited", "restarting"].includes(c.state)
        }))
      ),
      limited: r.limited,
      staleNodes: r.missing
    };
  }
);
const snapshotShape = { ref: refType, createdAt: optionalTime };
async function backups() {
  const rows = await require("../backup").list({ readOnly: true, includeSize: false });
  return rows.map(r => ({ createdAt: iso(r.createdAt), ref: digest("backup", r.id) }));
}
add(
  "backup_list",
  ["backups.read"],
  "Local backup inventory without contents, file names, paths or secrets.",
  page,
  list(snapshotShape),
  async (user, { limit = 10 }) => {
    const rows = await backups();
    return { items: rows.slice(0, limit), limited: rows.length > limit };
  }
);
add(
  "backup_health",
  ["backups.read"],
  "Local backup freshness. Does not verify archive integrity.",
  empty,
  z.strictObject({ total: count, latest: optionalTime, olderThan24h: flag }),
  async (user, args, now) => {
    const rows = await backups();
    const latest =
      rows
        .map(r => r.createdAt)
        .filter(t => t && Date.parse(t) <= now)
        .sort()
        .at(-1) || null;
    return { total: rows.length, latest, olderThan24h: !recent(now, latest, 86400000) };
  }
);
const ownAudit = (user, args, now) =>
  require("../../models/AuditLog")
    .find({
      actor: user._id,
      action: "mcp.request",
      resource: "mcp",
      createdAt: { $gte: new Date(now - 86400000) },
      ...args
    })
    .select("requestId createdAt metadata.method metadata.decision metadata.reason metadata.durationMs")
    .sort({ createdAt: -1, _id: -1 })
    .limit(501)
    .maxTimeMS(1000)
    .lean();
const auditItem = {
  at: when,
  method: z.string().max(40),
  allowed: flag,
  reason: z.string().max(40),
  durationMs: count.nullable()
};
for (const name of ["logs_summary", "logs_search"]) {
  const search = name === "logs_search";
  add(
    name,
    ["audit.read"],
    "Own MCP decisions only. Up to 500 recent records from 24 hours. No private identifiers or log text.",
    search ? z.strictObject({ limit: take, deniedOnly: flag.optional() }) : empty,
    search
      ? list(auditItem)
      : z.strictObject({ allowed: count, denied: count, averageMs: count.nullable(), limited: flag }),
    async (user, args, now) => {
      const rows = await ownAudit(user, {}, now);
      const { items, allowed, denied, averageMs } = require("./inspection").projectActivity(rows.slice(0, 500), 500);
      const picked = args.deniedOnly ? items.filter(r => !r.allowed) : items,
        n = args.limit || 10;
      return search
        ? { items: picked.slice(0, n), limited: picked.length > n || rows.length > 500 }
        : { allowed, denied, averageMs, limited: rows.length > 500 };
    }
  );
}
function inbox(user) {
  return {
    ...require("../notification").visibleTo(user._id, user),
    source: "system",
    type: "notifyvn",
    category: "messages",
    "data.approvalId": { $exists: false }
  };
}
add(
  "notification_list",
  ["notifications.write"],
  "Own NotifyVN receipts, no titles, sender or messages.",
  page,
  list({ at: when, read: flag }),
  async (user, { limit = 10 }) => {
    const rows = await require("../../models/Notification")
      .find(inbox(user))
      .select("readAt createdAt")
      .sort({ createdAt: -1 })
      .limit(limit + 1)
      .maxTimeMS(1000)
      .lean();
    return {
      items: rows.slice(0, limit).map(r => ({ at: iso(r.createdAt), read: !!r.readAt })),
      limited: rows.length > limit
    };
  }
);
add(
  "notification_status",
  ["notifications.write"],
  "Unread NotifyVN receipt count for the owner.",
  empty,
  z.strictObject({ unread: count }),
  async user => ({
    unread: await require("../../models/Notification")
      .countDocuments({ ...inbox(user), readAt: null })
      .maxTimeMS(1000)
  })
);
const deviceShape = { ref: refType, lastSeen: optionalTime, stale: flag, busy: flag };
async function devices(user, now) {
  const rows = await require("../../models/AndroidDevice")
    .find({ createdBy: user._id, revokedAt: null })
    .select("lastSeen busy")
    .limit(65)
    .sort({ lastSeen: -1 })
    .maxTimeMS(1000)
    .lean();
  return {
    limited: rows.length > 64,
    items: rows.slice(0, 64).map(r => ({
      ref: digest("device", r._id),
      lastSeen: iso(r.lastSeen),
      stale: !recent(now, iso(r.lastSeen), 90000),
      busy: !!r.busy
    }))
  };
}
add(
  "android_list_devices",
  ["android.read"],
  "Recent device observations for devices enrolled by this owner. No content or commands.",
  empty,
  list(deviceShape, 64),
  async (user, args, now) => devices(user, now)
);
add(
  "android_device_health",
  ["android.read"],
  "Count recently observed, busy and stale owned devices.",
  empty,
  z.strictObject({ total: count, busy: count, stale: count, limited: flag }),
  async (user, args, now) => {
    const { limited, items } = await devices(user, now);
    return {
      total: items.length,
      busy: items.filter(i => i.busy).length,
      stale: items.filter(i => i.stale).length,
      limited
    };
  }
);
async function zones() {
  return require("../../models/CloudflareManagerZone")
    .find({})
    .sort({ _id: 1 })
    .limit(65)
    .maxTimeMS(1000)
    .select("dnsEnabled cacheEnabled")
    .lean();
}
add(
  "cloudflare_zones",
  ["cloudflare.read"],
  "Saved zone references and local switches. Excludes tokens, domains and IPs.",
  empty,
  list({ ref: refType, dnsEnabled: flag, cacheEnabled: flag }, 64),
  async () => {
    const rows = await zones();
    return {
      items: rows.slice(0, 64).map(r => ({
        ref: digest("zone", r._id),
        dnsEnabled: r.dnsEnabled === true,
        cacheEnabled: r.cacheEnabled === true
      })),
      limited: rows.length > 64
    };
  }
);
add(
  "dns_list",
  ["cloudflare.read"],
  "Read record types and proxy flags for a saved zoneRef through the configured Cloudflare integration. No names or record values.",
  z.strictObject({ zoneRef: refType, page: z.number().int().min(1).max(100).optional() }),
  list({ type: z.string().regex(/^[A-Z0-9]{1,20}$/), proxied: flag }, 10),
  async (user, { zoneRef, page = 1 }) => {
    const zone = (await zones()).slice(0, 64).find(row => digest("zone", row._id) === zoneRef);
    if (!zone) return null;
    const data = await require("../cloudflareManagerZones").records(zone._id, { page, perPage: 10 });
    return {
      items: data.items.map(r => ({ type: r.type, proxied: r.proxied === true })),
      limited: data.total === null ? data.items.length === 10 : data.total > page * 10
    };
  }
);
const addonRow = { ref: refType, enabled: flag, quarantined: flag };
async function addons() {
  const rows = await require("../../models/Addon")
    .find({})
    .sort({ _id: 1 })
    .limit(65)
    .select("enabled health.quarantinedAt")
    .maxTimeMS(1200)
    .lean();
  return {
    items: rows
      .slice(0, 64)
      .map(r => ({ ref: digest("addon", r._id), enabled: r.enabled === true, quarantined: !!r.health?.quarantinedAt })),
    limited: rows.length > 64
  };
}
add(
  "addon_list",
  ["addons.manage"],
  "Installed addon references and switch states only.",
  empty,
  list(addonRow, 64),
  addons
);
add(
  "addon_status",
  ["addons.manage"],
  "Counts of installed, enabled and quarantined addons.",
  empty,
  z.strictObject({ total: count, enabled: count, quarantined: count, limited: flag }),
  async () => {
    const { items, limited } = await addons();
    return {
      total: items.length,
      enabled: items.filter(i => i.enabled).length,
      quarantined: items.filter(i => i.quarantined).length,
      limited
    };
  }
);
require("./knowledge").install(add);
function advanced(...args) {
  add(...args);
  tools[args[0]].advanced = true;
}
require("./chatgpt/status").install(advanced);
tools.chatgpt_status.adminOnly = true;
require("./evidence").install(advanced);
require("./infrastructure").install(advanced, { nodes, digest, tools });
require("./dataHealth").install(advanced, { digest });
require("./edge").install(advanced, { digest, zones });
require("./releases").install(advanced, { digest, taskRows, projectTask, taskShape });
require("./administration").install(advanced, { digest, tools, ownAudit });
require("./triage").install(advanced, tools, digest);
require("./workspaceReports").install(advanced, { digest });
require("./deviceOrders").install(advanced, tools);
require("./desk/insights").install(advanced);
require("./desk/commerce").install(advanced, tools, digest);
module.exports = { tools, allowed };
