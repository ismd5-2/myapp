/** Persist exact requests across reloads; a lost response is not a rejected order. */
(function (root) {
  function createCheckout(storage, send, token) {
    const key = "food-order.pending-checkout";
    let flight = null;
    function pending() {
      const raw = storage.getItem(key);
      if (!raw) return null;
      let body;
      try {
        const value = JSON.parse(raw);
        if (!value || typeof value.body !== "string" || value.body.length > 65536) throw new Error();
        body = JSON.parse(value.body);
        if (!/^[a-f0-9]{64}$/.test(body.token) || !Array.isArray(body.items) || !body.customer) throw new Error();
      } catch {
        throw new Error("food_order.recovery.invalid");
      }
      return body;
    }
    function run(payload) {
      if (flight) return flight;
      flight = (async () => {
        let body = pending();
        const fresh = !body;
        if (!body) {
          if (!payload) throw new Error("food_order.recovery.invalid");
          body = JSON.parse(JSON.stringify({ ...payload, token: token() }));
          const value = JSON.stringify({ body: JSON.stringify(body) });
          try {
            storage.setItem(key, value);
            if (storage.getItem(key) !== value) throw new Error();
          } catch {
            throw new Error("food_order.recovery.storage");
          }
        }
        try {
          return { order: await send(body), body };
        } catch (error) {
          // A retry may race an earlier request whose outcome is still unknown.
          if (fresh && error.checkoutRejected) storage.removeItem(key);
          throw error;
        }
      })().finally(() => {
        flight = null;
      });
      return flight;
    }
    function complete(body) {
      if (pending()?.token === body.token) storage.removeItem(key);
    }
    return { pending, run, complete };
  }
  if (typeof module === "object" && module.exports) module.exports = createCheckout;
  else root.FoodOrderCheckout = createCheckout;
})(typeof window === "object" ? window : globalThis);
