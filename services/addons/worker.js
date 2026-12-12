/** A worker bounds crashes/time/memory, NOT a security sandbox for untrusted Node code. */
const { parentPort, workerData } = require("node:worker_threads");
let sequence = 0;
const pending = new Map();
parentPort.on("message", message => {
  const waiter = pending.get(message.id);
  if (!waiter) return;
  pending.delete(message.id);
  if (message.error) waiter.reject(new Error(message.error));
  else waiter.resolve(message.value);
});
function rpc(method, args) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    parentPort.postMessage({ type: "rpc", id, method, args });
  });
}
globalThis.addonLimits = Object.freeze(workerData.limits || {});
const api = Object.freeze({
  limits: Object.freeze({
    get: (key, fallback) => (Object.hasOwn(workerData.limits || {}, key) ? workerData.limits[key] : fallback),
    upper: (key, fallback) =>
      (Object.hasOwn(workerData.limits || {}, key) ? workerData.limits[key] : fallback) || Infinity
  }),
  data: Object.freeze({
    get: key => rpc("get", [key]),
    set: (key, value) => rpc("set", [key, value]),
    remove: key => rpc("remove", [key]),
    list: () => rpc("list", [])
  }),
  shared: Object.freeze({ get: key => rpc("sharedGet", [key]), set: (key, value) => rpc("sharedSet", [key, value]) }),
  publicShare: Object.freeze({
    set: (slug, key, value, options = {}) => rpc("publicShareSet", [slug, key, value, options]),
    remove: (slug, key) => rpc("publicShareRemove", [slug, key])
  }),
  content: Object.freeze({ note: html => rpc("noteContent", [html]) }),
  notify: (title, message) => rpc("notify", [title, message]),
  network: Object.freeze({
    request: options => rpc("networkRequest", [options])
  }),
  log: message => rpc("log", [String(message)])
});
(async () => {
  const addon = require(workerData.entry);
  if (typeof addon.handle !== "function") throw new Error("Addon must export handle(request, api)");
  const result = workerData.validateOnly ? { valid: true } : await addon.handle(workerData.request, api);
  parentPort.postMessage({ type: "result", value: result ?? null });
})().catch(error =>
  parentPort.postMessage({ type: "failure", message: String(error.message), stack: String(error.stack) })
);
