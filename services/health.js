/**
 * Trạng thái sống/sẵn sàng của tiến trình cho health check.
 */
const mongoose = require("mongoose");

function live() {
  return { status: "ok", uptimeSeconds: Math.floor(process.uptime()), timestamp: new Date().toISOString() };
}

function ready() {
  const mongoReady = mongoose.connection.readyState === 1;
  return {
    ready: mongoReady,
    checks: { mongodb: mongoReady ? "up" : "down" },
    timestamp: new Date().toISOString()
  };
}

module.exports = { live, ready };
