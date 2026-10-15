const test = require("node:test");
const assert = require("node:assert/strict");
const create = require("../../examples/addons/food-order/assets/checkout");
const payload = {
  menuRevision: 1,
  customer: { mode: "takeaway" },
  items: [{ productId: "rice", quantity: 1, selections: [], note: "" }]
};
const token = () => "a".repeat(64);
function storage() {
  const map = new Map();
  return { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) };
}
test("committed response lost then reload replays exact request and keeps one order", async () => {
  const db = new Map(),
    saved = storage(),
    sent = [];
  let lose = true;
  const send = async body => {
    sent.push(structuredClone(body));
    if (!db.has(body.token)) db.set(body.token, { id: "one" });
    if (lose) {
      lose = false;
      throw new Error("network lost");
    }
    return db.get(body.token);
  };
  const first = create(saved, send, token);
  await assert.rejects(first.run(payload), /network lost/);
  const reloaded = create(saved, send, () => {
    throw new Error("must not mint another key");
  });
  const result = await reloaded.run({ ...payload, menuRevision: 99 });
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(db.size, 1);
  assert.equal(result.order.id, "one");
  assert.ok(reloaded.pending(), "keep recovery until receipt storage succeeds");
  reloaded.complete(result.body);
  assert.equal(reloaded.pending(), null);
});
test("double submit shares one in-flight request", async () => {
  let finish,
    calls = 0;
  const c = create(
    storage(),
    () => {
      calls++;
      return new Promise(resolve => {
        finish = resolve;
      });
    },
    token
  );
  const a = c.run(payload),
    b = c.run(payload);
  assert.equal(a, b);
  finish({ id: "one" });
  await a;
  assert.equal(calls, 1);
});
test("blocked or silently failing storage prevents network submission", async () => {
  for (const setItem of [
    () => {
      throw new Error("quota");
    },
    () => {}
  ]) {
    let calls = 0;
    const c = create(
      { getItem: () => null, setItem },
      async () => {
        calls++;
      },
      token
    );
    await assert.rejects(c.run(payload), /food_order.recovery.storage/);
    assert.equal(calls, 0);
  }
});
test("corrupt recovery blocks new submission rather than losing previous identity", async () => {
  const s = storage();
  s.setItem("food-order.pending-checkout", "broken");
  const c = create(s, () => assert.fail("must not send"), token);
  await assert.rejects(c.run(payload), /food_order.recovery.invalid/);
});
test("first definitive rejection permits correction; ambiguous retry rejection retains recovery", async () => {
  const error = Object.assign(new Error("rejected"), { checkoutRejected: true });
  const first = create(
    storage(),
    async () => {
      throw error;
    },
    token
  );
  await assert.rejects(first.run(payload));
  assert.equal(first.pending(), null);
  const saved = storage(),
    uncertain = create(
      saved,
      async () => {
        throw new Error("lost");
      },
      token
    );
  await assert.rejects(uncertain.run(payload));
  const retry = create(
    saved,
    async () => {
      throw error;
    },
    token
  );
  await assert.rejects(retry.run());
  assert.ok(retry.pending());
});
test("draft mutation after sending cannot change replay", async () => {
  const draft = structuredClone(payload),
    saved = storage();
  const c = create(
    saved,
    async () => {
      throw new Error("lost");
    },
    token
  );
  const result = c.run(draft);
  draft.items[0].quantity = 8;
  await assert.rejects(result);
  assert.equal(c.pending().items[0].quantity, 1);
});
