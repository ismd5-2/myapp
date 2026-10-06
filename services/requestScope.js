const { AsyncLocalStorage } = require("node:async_hooks");

const storage = new AsyncLocalStorage();

function run(req, next) {
  return storage.run({ req }, next);
}

function request() {
  return storage.getStore()?.req || null;
}

module.exports = { run, request };
