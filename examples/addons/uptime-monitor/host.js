module.exports = host => {
  host.tools = require("./services/internetTools")(host);
  host.models.InternetMonitor = require("./models/InternetMonitor")(host);
  host.monitors = require("./services/internetMonitor")(host);
  const api = require("./routers/internetTools")(host);
  return { api, init: host.monitors.init, stop: host.monitors.stop, removeData: host.monitors.removeAddon };
};
