const Addon = require("../../models/Addon");
const AddonLock = require("../../models/AddonLock");
const AddonNode = require("../../models/AddonNode");
const replicas = require("./replicas");
let timer, running;
const blocked = new Map();
let state = { initialized: false, ready: true, reason: "not_initialized" };
let checkedAt = 0;
function readiness() {
  if (state.initialized && Date.now() - checkedAt > 15000) return { ...state, ready: false, reason: "stale" };
  return { ...state };
}
async function tick() {
  if (running) return running;
  running = (async () => {
    const native = require("./native");
    const docs = await Addon.find().lean();
    const enabled = new Set(docs.filter(d => d.enabled && d.health?.status !== "quarantined").map(d => d._id));
    for (const id of native.sessionIds()) if (!enabled.has(id)) await native.unload(id);
    const items = [];
    for (const doc of docs) {
      let state = !doc.enabled ? "disabled" : doc.health?.status === "quarantined" ? "quarantined" : "ready";
      let reason = "";
      try {
        if (state === "ready") {
          if (await AddonLock.exists({ _id: doc._id, expiresAt: { $gt: new Date() } })) {
            state = "busy";
            // A lifecycle writer may still be waiting for a running child.
            if (!(await require("./manager").hasActivity(doc._id))) await native.unload(doc._id);
          } else {
            await replicas.ensure(doc);
            if (doc.manifest.native) await native.load(doc);
          }
        }
      } catch (error) {
        state = "blocked";
        reason = String(error.i18nKey || error.code || "addons.execution_failed").slice(0, 160);
        await native.unload(doc._id).catch(() => {});
        // Missing files on this node must never disable the registry for healthy nodes.
        if (blocked.get(doc._id) !== reason)
          require("../logger").warn("addon.node_blocked", { addon: doc._id, reason });
        blocked.set(doc._id, reason);
      }
      if (state !== "blocked") blocked.delete(doc._id);
      items.push({ id: doc._id, digest: doc.digest, state, reason });
    }
    await AddonNode.updateOne(
      { _id: require("../realtimeCluster").instanceId },
      { $set: { checkedAt: new Date(), items } },
      { upsert: true }
    );
    checkedAt = Date.now();
    // The five-second Addon reconciler already has the fresh registry: notify
    // API Monitor without an additional query or restarting the server.
    try {
      require("../apiMonitor").syncAddonCatalog(docs);
    } catch (error) {
      require("../logger").warn("addon.api_catalog_sync_failed", { error: error.message });
    }
    const unavailable = items.some(i => ["blocked", "busy"].includes(i.state));
    state = { initialized: true, ready: !unavailable, reason: unavailable ? "unavailable" : "ready" };
    return items;
  })();
  try {
    return await running;
  } finally {
    running = null;
  }
}
async function start() {
  await tick();
  if (!timer) {
    timer = setInterval(
      () => tick().catch(error => require("../logger").warn("addon.reconcile_failed", { error: error.message })),
      5000
    );
    timer.unref();
  }
}
async function stop() {
  clearInterval(timer);
  timer = null;
  if (running) await running;
  await AddonNode.deleteOne({ _id: require("../realtimeCluster").instanceId });
  state = { initialized: true, ready: false, reason: "stopped" };
  replicas.clear();
  blocked.clear();
}
module.exports = { tick, start, stop, readiness };
