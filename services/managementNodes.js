const os = require("node:os");
const { createHash } = require("node:crypto");
const Model = require("../models/ManagementNode");
const identity = require("./runtimeIdentity");
let timer,
  pending,
  previous,
  sampling,
  lastBlocklist = "";
function stateAt(row, now) {
  if (row.draining) return "draining";
  const age = now - new Date(row.lastSeenAt || 0).getTime();
  return age >= -5000 && age < 20000 ? "online" : "offline";
}
function fresh(row) {
  return stateAt(row, Date.now()) === "online";
}
function view(row) {
  return { ...row, state: stateAt(row, Date.now()) };
}
async function nodeSignature() {
  // Stream in stable order so a large fleet needs no in-memory inventory or arbitrary cutoff.
  const rows = Model.find()
    .select("nodeId host role environment sourceSha coreVersion revision draining lastSeenAt")
    .sort({ _id: 1 })
    .lean()
    .cursor({ batchSize: 500 });
  // Heartbeat times are inputs to liveness, never changes in their own right.
  const now = Date.now();
  const hash = createHash("sha256");
  for await (const row of rows) {
    hash.update(
      JSON.stringify([
        row._id,
        row.nodeId,
        row.host,
        row.role,
        row.environment,
        row.sourceSha,
        row.coreVersion,
        row.revision,
        stateAt(row, now)
      ])
    );
  }
  return hash.digest("hex");
}
async function sampleManagement() {
  const [nodes, run] = await Promise.all([
    nodeSignature(),
    require("../models/AutomationRun").findOne().sort({ updatedAt: -1 }).select("updatedAt status").lean()
  ]);
  const next = {
    nodes,
    runs: JSON.stringify([run?._id, run?.updatedAt, run?.status])
  };
  const before = previous;
  previous = next;
  if (!before) return;
  const change = { nodes: before.nodes !== next.nodes, runs: before.runs !== next.runs };
  if (change.nodes || change.runs) require("./realtime").managementChanged(change);
}
// Prime once on subscription, then reuse the existing heartbeat even without Redis.
async function observeManagement(prime = false) {
  if (sampling) return sampling;
  if (prime && previous) return;
  if (!require("./realtime").managementWatching()) {
    previous = null;
    return;
  }
  sampling = sampleManagement().finally(() => {
    sampling = null;
  });
  return sampling;
}
async function heartbeat() {
  if (Model.db.readyState !== 1) return { state: "unavailable", reason: "database_disconnected" };
  const release = require("./releaseIdentity").current();
  const node = /^[a-f0-9]{24}$/i.test(identity.nodeId())
    ? await require("../models/VpsNode").findById(identity.nodeId()).lean()
    : null;
  const localCache = require("./cache").stats();
  const config = require("./config");
  const policyKeys = [
    "security_request_limits",
    "defense_emergency_registration",
    "defense_emergency_file_upload",
    "defense_pause_github",
    "defense_pause_telegram"
  ];
  const persisted = await require("../models/Config")
    .find({ key: { $in: policyKeys } })
    .select("key value")
    .lean();
  const revisionOf = value => (typeof value === "number" ? value : value?.revision || 0);
  const versions = new Map(persisted.map(doc => [doc.key, revisionOf(doc.value)]));
  if (policyKeys.some(key => revisionOf(config.get(key)) !== (versions.get(key) || 0))) await config.refresh();
  const defense = require("./requestRateLimits").settings();
  const row = {
    nodeId: identity.nodeId(),
    host: os.hostname(),
    role: identity.role(),
    environment: release.environment,
    sourceSha: release.releaseSha,
    coreVersion: release.coreVersion,
    revision: node?.revision || 0,
    draining: require("./nodeLifecycle").isDraining(),
    backupOwner: process.env.APP_BACKUP_OWNER === "true" || identity.role() === "combined",
    queue: require("./jobQueue").health(),
    cache: {
      configured: Boolean(localCache.distributed?.configured),
      connected: Boolean(localCache.distributed?.connected)
    },
    defenseRevision: defense.revision,
    defenseObserved: defense.observed,
    urlBlocklist: identity.role() === "worker" ? undefined : require("./urlBlocklist").status(),
    lastSeenAt: new Date(),
    purgeAt: new Date(Date.now() + 7 * 86400000)
  };
  await Model.updateOne({ _id: identity.instanceId }, { $set: row }, { upsert: true });
  await reportWorker(row.draining);
  if (!row.draining) await require("./releaseCheckpoint").acknowledge();
  const blocklist = JSON.stringify([
    row.urlBlocklist?.verified,
    row.urlBlocklist?.digest,
    row.urlBlocklist?.lastError,
    row.draining
  ]);
  if (row.urlBlocklist && lastBlocklist !== blocklist) {
    lastBlocklist = blocklist;
    require("./realtime").emitLocalPermission("security.read", "security:url-blocklist", {});
  }
  await observeManagement();
  return row;
}
async function list(query = {}) {
  const limit = require("./validation").integer(query.limit, { min: 1, max: 100, fallback: 30 });
  if (limit === null) throw new (require("./appError"))(400, "errors.validation");
  const filter = {};
  if (query.q) {
    const q = String(query.q)
      .slice(0, 160)
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [{ nodeId: { $regex: q, $options: "i" } }, { role: { $regex: q, $options: "i" } }];
  }
  if (query.cursor) {
    if (!/^[a-f0-9-]{36}$/i.test(query.cursor)) throw new Error("invalid_cursor");
    filter._id = { $gt: query.cursor };
  }
  if (query.nodeId) filter.nodeId = String(query.nodeId).slice(0, 160);
  return require("./tablePresentation").mongoPage(Model, filter, query, { limit, direction: 1, serialize: view });
}
async function detail(id) {
  const row = await Model.findById(String(id).slice(0, 120)).lean();
  if (!row) throw new (require("./appError"))(404, "errors.not_found");
  const runs = await require("../models/AutomationRun")
    .find({ targetNode: row.nodeId })
    .sort({ _id: -1 })
    .limit(20)
    .lean();
  const incidents = await require("../models/Incident")
    .find({ $or: [{ "sample.path": row.nodeId }, { host: row.host }], status: { $nin: ["resolved", "ignored"] } })
    .sort({ _id: -1 })
    .limit(20)
    .lean();
  const recoveryHistory = await require("../models/ModuleRecoveryState")
    .find({ nodeId: row.nodeId })
    .select("-runToken -leaseOwner")
    .sort({ updatedAt: -1 })
    .limit(50)
    .lean();
  return { node: view(row), runs, incidents, recoveryHistory };
}
async function queueHealth() {
  if (Model.db.readyState !== 1) return { state: "unavailable", scope: "database", reason: "database_disconnected" };
  let result;
  const targetNode =
    identity.role() === "web" ? process.env.APP_WORKER_NODE_ID || identity.nodeId() : identity.nodeId();
  if (identity.role() !== "web") result = require("./jobQueue").health();
  else {
    const rows = await Model.find({
      nodeId: targetNode,
      sourceSha: require("./releaseIdentity").current().releaseSha,
      role: { $in: ["worker", "combined"] }
    })
      .sort({ lastSeenAt: -1 })
      .limit(10)
      .lean();
    const live = rows.find(x => fresh(x) && x.queue?.state === "up") || rows.find(fresh);
    result = live
      ? { ...live.queue, scope: "worker", nodeId: live.nodeId, instanceId: live._id }
      : {
          state: rows.length ? "unavailable" : "awaiting_sample",
          scope: "worker",
          measuredAt: rows[0]?.lastSeenAt || null
        };
  }
  const backlog = await require("../models/CoreJob").countDocuments({
    status: { $in: ["queued", "retry"] },
    $or: [{ targetNode }, { targetNode: "" }, { targetNode: { $exists: false } }]
  });
  return { ...result, backlog, state: result.state === "up" && backlog > 100 ? "backlogged" : result.state };
}
function reportWorker(draining) {
  return require("./workerOverview").record("core", require("./jobQueue").workerActivity(), draining);
}
function tick() {
  if (!pending)
    pending = heartbeat().finally(() => {
      pending = null;
    });
  return pending;
}
async function start() {
  if (timer) return;
  await tick();
  timer = setInterval(
    () => tick().catch(e => require("./logger").warn("management.heartbeat_failed", { error: e })),
    5000
  );
  timer.unref();
}
async function stop() {
  clearInterval(timer);
  timer = null;
  await pending;
  await reportWorker(true);
  await Model.updateOne(
    { _id: identity.instanceId },
    { $set: { draining: true, lastSeenAt: new Date(), queue: require("./jobQueue").health() } }
  );
}
module.exports = { fresh, view, heartbeat, list, detail, queueHealth, start, stop, observeManagement };
