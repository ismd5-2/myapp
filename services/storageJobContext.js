/** Queue fences follow awaited storage I/O without changing public driver contracts. */
const { AsyncLocalStorage } = require("node:async_hooks");
const context = new AsyncLocalStorage();
function check() {
  const guard = context.getStore();
  guard?.lease?.assert();
  guard?.assertLease?.();
  guard?.signal?.throwIfAborted();
}
function run(guard, work) {
  return context.run({ ...guard }, () => {
    check();
    return work();
  });
}
function bindLease(lease) {
  const guard = context.getStore();
  if (guard) guard.lease = lease;
  check();
}
function signal() {
  return context.getStore()?.signal;
}
function id() {
  return context.getStore()?.id || "";
}
function watch(stream) {
  const active = signal();
  const abort = () => stream.destroy(active.reason instanceof Error ? active.reason : new Error("storage job stopped"));
  active?.addEventListener("abort", abort, { once: true });
  if (active?.aborted) abort();
  return () => active?.removeEventListener("abort", abort);
}
module.exports = { check, run, bindLease, signal, watch, id };
