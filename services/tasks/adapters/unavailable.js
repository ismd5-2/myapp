"use strict";
function createAdapter(id, kinds, reason = "native_adapter_not_implemented_or_not_verified") {
  return Object.freeze({
    id,
    kinds: Object.freeze([...kinds]),
    available: () => false,
    health: () => ({ available: false, reason }),
    async get() {
      return null;
    },
    map() {
      throw new Error("native_adapter_unavailable");
    },
    async scan() {
      return { items: [], nextCursor: null, done: true, available: false, reason };
    }
  });
}
module.exports = { createAdapter };
