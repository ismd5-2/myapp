/**
 * Bật/tắt toàn bộ hệ thống thu thập analytics.
 */
const config = require("./config");

// Existing installations continue collecting until an admin explicitly disables tracking.
function enabled() {
  return config.get("analytics_enabled", true) !== false;
}

async function setEnabled(value) {
  await config.set("analytics_enabled", value, "boolean", "Collect traffic and online analytics");
  if (!value) {
    require("./analyticsWriter").clearPending();
    require("./analytics").clearPresence();
  }
  require("./realtime").broadcastOnline();
  return enabled();
}

module.exports = { enabled, setEnabled };
