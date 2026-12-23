// Disposable native JSON runner. Trusted code, not an OS security sandbox.
const pending = new Map();
let sequence = 0;
function rpc(method, args) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    process.send({ type: "rpc", id, method, args });
  });
}
let policy = Object.freeze({});
const host = Object.freeze({
  limits: Object.freeze({
    get: (key, fallback) => (Object.hasOwn(policy, key) ? policy[key] : fallback),
    upper: (key, fallback) => (Object.hasOwn(policy, key) ? policy[key] : fallback) || Infinity
  }),
  storage: Object.freeze(
    Object.fromEntries(["get", "set", "remove", "list"].map(method => [method, (...args) => rpc(method, args)]))
  ),
  network: Object.freeze({ request: input => rpc("networkRequest", [input]) }),
  log: message => rpc("log", [message])
});
const readUsage = process.resourceUsage.bind(process);
function usage(message) {
  if (!message.measure) return;
  try {
    const { userCPUTime, systemCPUTime, maxRSS } = readUsage();
    return { cpuMicros: userCPUTime + systemCPUTime, maxRSS };
  } catch {
    // A missing observation must never change the addon response.
    return undefined;
  }
}
process.on("message", async message => {
  if (message.type === "reply") {
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    message.error ? waiter.reject(new Error(message.error)) : waiter.resolve(message.value);
    return;
  }
  if (message.type !== "run") return;
  try {
    policy = Object.freeze(message.limits || {});
    globalThis.addonLimits = policy;
    const factory = require(message.entry);
    if (typeof factory !== "function") throw new Error("Invalid process addon factory");
    const instance = await factory(host);
    for (const route of message.routes)
      if (typeof instance?.[route.export] !== "function") throw new Error("Missing process route");
    let value = true;
    if (message.phase !== "validate") {
      await instance.init?.();
      if (message.phase === "request") value = await instance[message.export](message.request);
      if (message.phase === "migrate") {
        if (typeof instance.migrate !== "function") throw new Error("Migration required");
        value = await instance.migrate(message.request);
      }
      if (message.phase === "removeData") value = await instance.removeData?.();
      await instance.stop?.();
    }
    const json = JSON.stringify(value ?? null);
    if (message.responseBytes && Buffer.byteLength(json) > message.responseBytes)
      throw new Error("Response budget exceeded");
    process.send({ type: "result", json, usage: usage(message) });
  } catch (error) {
    process.send({ type: "failure", usage: usage(message), message: String(error?.message || error).slice(0, 1000) });
  }
});
