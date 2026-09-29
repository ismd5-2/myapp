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
const api = Object.freeze({
  data: Object.freeze({
    get: key => rpc("get", [key]),
    set: (key, value) => rpc("set", [key, value]),
    remove: key => rpc("remove", [key]),
    list: () => rpc("list", [])
  }),
  shared: Object.freeze({ get: key => rpc("sharedGet", [key]), set: (key, value) => rpc("sharedSet", [key, value]) }),
  publicShare: Object.freeze({
    set: (slug, value) => rpc("publicShareSet", [slug, value]),
    remove: slug => rpc("publicShareRemove", [slug])
  }),
  notify: (title, message) => rpc("notify", [title, message]),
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
