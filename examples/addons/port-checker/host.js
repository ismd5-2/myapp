module.exports = host => {
  host.tools = require("./services/internetTools")(host);
  const api = require("./routers/internetTools")(host);
  return { api };
};
