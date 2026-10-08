/**
 * Trạng thái sống/sẵn sàng của tiến trình cho health check.
 */
const mongoose = require("mongoose");
const identity = require("./releaseIdentity");

function live() {
  return {
    release: identity.current(),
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
    ready: mongoReady && compatible,
    release: identity.current(),
    checks: { mongodb: mongoReady ? "up" : "down", ...(migration.initialized ? { migrations: migration.reason } : {}) },
    timestamp: new Date().toISOString()
  };
}

module.exports = { live, ready };
