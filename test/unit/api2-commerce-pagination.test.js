const test = require("node:test");
const assert = require("node:assert/strict");
const commerce = require("../../services/commerce");
const Order = require("../../models/CommerceOrder");
const pagination = require("../../services/apiPagination");

const oid = n => n.toString(16).padStart(24, "0");
const docs = Array.from({ length: 27 }, (_, i) => ({
  _id: oid(27 - i),
  user: i === 26 ? "other" : "owner",
  reference: "ORD" + i,
  total: 100,
  currency: "VND",
  status: i % 2 ? "refunded" : "fulfilled",
  createdAt: new Date(),
  payment: oid(100 + i),
  refund: null,
  refundReason: "",
  items: [{ name: "Example", delivery: "private" }]
}));

async function mockedOrders(run) {
  const original = Order.find;
  const calls = [];
  Order.find = filter => {
    const call = { filter, sort: null, limit: null };
    calls.push(call);
    return {
      sort(sort) {
        call.sort = sort;
        return this;
      },
      limit(n) {
        call.limit = n;
        return this;
      },
      async lean() {
        return docs
          .filter(item => !filter.user || String(item.user) === String(filter.user))
          .filter(item => !filter.status || item.status === filter.status)
          .filter(item => !filter._id || (filter._id.$lt ? item._id < filter._id.$lt : item._id > filter._id.$gt))
          .sort((a, b) => call.sort._id * a._id.localeCompare(b._id))
          .slice(0, call.limit);
      }
    };
  };
  try {
    await run(calls);
  } finally {
    Order.find = original;
  }
}

test("API2 cursor parsing is bounded and rejects ambiguous or malformed inputs", () => {
  assert.deepEqual(pagination.parse(), { limit: 20, before: null, modern: false });
  assert.deepEqual(pagination.parse({ limit: "10", cursor: oid(10) }), {
    limit: 10,
    before: oid(10),
    modern: true
  });
  for (const query of [
    { limit: "0" },
    { limit: "101" },
    { limit: "1.5" },
    { limit: "abc" },
    { limit: ["10"] },
    { limit: "1e2" },
    { cursor: "not-object-id" },
    { before: oid(10), cursor: oid(11) }
  ])
    assert.throws(() => pagination.parse(query), { statusCode: 400 });
});

test("API2 orders preserve legacy 20-row shape and provide opt-in cursor metadata", async () => {
  await mockedOrders(async calls => {
    const req = { user: { _id: "owner" } };
    const legacy = await commerce.orders(req);
    assert.deepEqual(Object.keys(legacy), ["items", "next"]);
    assert.equal(legacy.items.length, 20);
    assert.equal(legacy.next, oid(8));
    assert.equal(calls[0].limit, 21);
    assert.deepEqual(calls[0].sort, { _id: -1 });

    const all = [];
    let cursor;
    for (let round = 0; round < 3; round++) {
      const page = await commerce.orders(req, { limit: "10", ...(cursor ? { cursor } : {}) });
      all.push(...page.items.map(item => item.id));
      cursor = page.nextCursor;
      assert.equal(page.next, page.nextCursor);
      assert.equal(page.hasMore, Boolean(cursor));
      assert.ok(page.items.every(item => item.items[0].delivery === "" || item.status === "fulfilled"));
      if (!cursor) break;
    }
    assert.equal(all.length, 26);
    assert.equal(new Set(all).size, 26);
    assert.equal(all.includes(oid(1)), false, "other owner's order must not be exposed");
  });
});

test("API2 status filter validates enum and keeps owner isolation", async () => {
  await mockedOrders(async calls => {
    const req = { user: { _id: "owner" } };
    const result = await commerce.orders(req, { limit: "10", status: "refunded" });
    assert.equal(result.items.length, 10);
    assert.ok(result.items.every(item => item.status === "refunded" && !item.items[0].delivery));
    assert.equal(calls.at(-1).filter.user, "owner");
    assert.equal(calls.at(-1).filter.status, "refunded");
    const asc = await commerce.orders(req, { limit: "5", sort: "oldest" });
    assert.equal(asc.items[0].id, oid(2));
    assert.deepEqual(calls.at(-1).sort, { _id: 1 });
    const following = await commerce.orders(req, { limit: "5", sort: "oldest", cursor: asc.nextCursor });
    assert.ok(following.items.every(item => item.id > asc.items.at(-1).id));
    for (const status of ["", "unknown", { $ne: "refunded" }, ["refunded"]])
      await assert.rejects(() => commerce.orders(req, { status }), { statusCode: 400 });
    const admin = await commerce.orders(req, { limit: "5" }, true);
    assert.equal(admin.items.length, 5);
    assert.equal(calls.at(-1).filter.user, undefined);
  });
});
