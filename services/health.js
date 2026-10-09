/**
 * Trạng thái sống/sẵn sàng của tiến trình cho health check.
 */
const mongoose = require("mongoose");
const identity = require("./releaseIdentity");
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
  return {
    ready: mongoReady && compatible && !require("./nodeLifecycle").isDraining() && addonReconcile.readiness().ready,
    release: identity.current(),
    checks: {
      mongodb: mongoReady ? "up" : "down",
      ...(migration.initialized ? { migrations: migration.reason } : {}),
      node: require("./nodeLifecycle").isDraining() ? "draining" : "serving",
      addons: addonReconcile.readiness().reason
    },
    timestamp: new Date().toISOString()
  };
}

module.exports = { live, ready };
