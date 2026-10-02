module.exports = host => {
  host.formatter = require("./services/codeFormatter")(host);
  const api = require("./routers/codeFormatter")(host);
  return { api };
};
