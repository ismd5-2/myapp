const { AsyncLocalStorage } = require("node:async_hooks");

const storage = new AsyncLocalStorage();

function run(req, next) {
  return storage.run({ req }, next);
}

function request() {
  return storage.getStore()?.req || null;
}

function correlation() {
  const id = storage.getStore()?.correlationId || request()?.id || request()?.requestId || "";
  return typeof id === "string" && /^[A-Za-z0-9._:-]{1,100}$/.test(id) ? id : "";
}
function runCorrelation(id, work) {
  return storage.run({ correlationId: typeof id === "string" && /^[A-Za-z0-9._:-]{1,100}$/.test(id) ? id : "" }, work);
}
module.exports = { run, request, correlation, runCorrelation };
