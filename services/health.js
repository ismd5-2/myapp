/**
 * Trạng thái sống/sẵn sàng của tiến trình cho health check.
 */
const mongoose = require("mongoose");
const identity = require("./releaseIdentity");
const urlBlocklist = require("./urlBlocklist");
const addonReconcile = require("./addons/reconcile");

function live() {
  return {
    release: identity.current(),
    node: { id: require("./realtimeCluster").instanceId, label: process.env.CLUSTER_NODE_LABEL || "" },
    status: "ok",
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString()
  };
}

function ready() {
  const mongoReady = mongoose.connection.readyState === 1;
  const migration = require("./migrations").readiness();
  const compatible = !migration.initialized || migration.ready;
  const managed = process.env.VPS_FLEET_PRIMARY === "true" || Boolean(process.env.VPS_NODE_ID);
  const blocklist = urlBlocklist.status();
  const preview = process.env.STAGING_SANDBOX === "true" && process.env.CODE_EDITOR_PREVIEW_SANDBOX === "true";
  const previewBoot = process.env.CODE_EDITOR_PREVIEW_BOOT;
  const realtimeReady = !managed || require("./realtimeCluster").stats().status === "up";
  return {
    ready:
      mongoReady &&
      compatible &&
      (!blocklist.required || blocklist.ready) &&
      realtimeReady &&
      !require("./nodeLifecycle").isDraining() &&
      addonReconcile.readiness().ready,
    release: identity.current(),
    ...(preview && /^(?:base|[a-f0-9]{64})$/.test(previewBoot || "")
      ? { preview: { boot: previewBoot, pid: process.pid } }
      : {}),
    checks: {
      mongodb: mongoReady ? "up" : "down",
      ...(blocklist.required ? { urlBlocklist: blocklist.ready ? "ready" : "loading" } : {}),
      ...(managed ? { realtime: realtimeReady ? "up" : "down" } : {}),
      ...(migration.initialized ? { migrations: migration.reason } : {}),
      node: require("./nodeLifecycle").isDraining() ? "draining" : "serving",
      addons: addonReconcile.readiness().reason
    },
    timestamp: new Date().toISOString()
  };
}

module.exports = { live, ready };
