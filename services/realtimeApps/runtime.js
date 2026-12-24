const bridge = require("./bridge");
const metrics = require("./metrics");
const access = require("./policy");
const logger = require("../logger");
let server;
async function start(realtime) {
  if (!access.configured) return;
  metrics.init((userId, message) => {
    realtime.emitLocalUser(userId, "realtime:usage", message);
    realtime.emitLocalPermission("api.read", "admin:realtime-usage", message);
  });
  try {
    server = await bridge.listen(
      process.env.REALTIME_APPS_SOCKET || "/run/realtime/core.sock",
      metrics.ingest,
      async () => (await access.policy()).enabled,
      access.permitted
    );
  } catch (error) {
    logger.warn("realtime_apps.bridge_unavailable", { code: error.code });
  }
}
function stop() {
  server?.close();
  server = undefined;
}
module.exports = { start, stop };
