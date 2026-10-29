"use strict";
/** 0 disables a resource deadline; large values never overflow Node's 32-bit timer. */
function schedule(milliseconds, callback) {
  if (!milliseconds) return null;
  const deadline = Date.now() + milliseconds;
  let handle,
    closed = false;
  const tick = () => {
    if (closed) return;
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      closed = true;
      callback();
      return;
    }
    handle = setTimeout(tick, Math.min(remaining, 2147483647));
    handle.unref?.();
  };
  tick();
  return {
    cancel() {
      closed = true;
      clearTimeout(handle);
    },
    unref() {
      handle?.unref?.();
    }
  };
}
function cancel(timer) {
  if (timer?.cancel) timer.cancel();
  else clearTimeout(timer);
}
module.exports = { schedule, cancel };
