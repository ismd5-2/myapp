const test = require("node:test");
const assert = require("node:assert/strict");
const commerce = require("../../services/commerce");
const wallet = require("../../services/wallet");
const Entitlement = require("../../models/CommerceEntitlement");
const User = require("../../models/User");
const Wallet = require("../../models/Wallet");
const oid = n => n.toString(16).padStart(24, "0");

test("API2 entitlements keep legacy array and use owner-scoped cursor on opt-in", async () => {
  const saved = Entitlement.find;
  const owner = oid(5);
  const docs = Array.from({ length: 24 }, (_, i) => ({
    _id: oid(24 - i),
    user: owner,
    status: "active",
    sku: "sku" + i,
    kind: "digital",
    units: 1,
    expiresAt: null
  }));
  const calls = [];
  Entitlement.find = filter => {
    const call = { filter, n: 1000 };
    calls.push(call);
    return {
      select(fields) {
        assert.equal(fields, "sku kind addon units expiresAt order");
        return this;
      },
      sort() {
        return this;
      },
      limit(n) {
        call.n = n;
        return this;
      },
      async lean() {
        return docs.filter(item => !filter._id || item._id < filter._id.$lt).slice(0, call.n);
      }
    };
  };
  try {
    const req = { user: { _id: owner }, query: {} };
    const old = await commerce.entitlements(req);
    assert.ok(Array.isArray(old));
    assert.equal(old.length, 24);
    const first = await commerce.entitlements({ ...req, query: { limit: "10" } });
    assert.equal(first.items.length, 10);
    assert.equal(first.hasMore, true);
    const second = await commerce.entitlements({ ...req, query: { limit: "10", cursor: first.nextCursor } });
    assert.equal(second.items.length, 10);
    assert.equal(new Set([...first.items, ...second.items].map(item => item._id)).size, 20);
    assert.ok(calls.every(call => call.filter.user === owner && call.filter.status === "active"));
    for (const cursor of ["bad", { $gt: oid(1) }, ["1"]])
      await assert.rejects(() => commerce.entitlements({ ...req, query: { cursor } }), { statusCode: 400 });
  } finally {
    Entitlement.find = saved;
  }
});

test("API2 wallet directory retains offset mode while enabling stable ascending cursor", async () => {
  const saved = { find: User.find, walletFind: Wallet.find };
  const docs = Array.from({ length: 26 }, (_, i) => ({
    _id: oid(i + 1),
    name: "User" + i,
    username: "testuser" + i,
    email: "u" + i + "@example.invalid"
  }));
  const calls = [];
  User.find = filter => {
    const call = { filter, skip: 0, limit: 100 };
    calls.push(call);
    return {
      select() {
        return this;
      },
      sort() {
        return this;
      },
      skip(n) {
        call.skip = n;
        return this;
      },
      limit(n) {
        call.limit = n;
        return this;
      },
      async lean() {
        return docs.filter(item => !filter._id || item._id > filter._id.$gt).slice(call.skip, call.skip + call.limit);
      }
    };
  };
  Wallet.find = () => ({
    async lean() {
      return [];
    }
  });
  try {
    const original = await wallet.list({ page: "2", limit: "10" });
    assert.equal(original.items.length, 10);
    assert.equal(original.page, 2);
    assert.equal("nextCursor" in original, false);
    const all = [];
    let cursor;
    for (let i = 0; i < 3; i++) {
      const result = await wallet.list({ mode: "cursor", limit: "10", ...(cursor ? { cursor } : {}) });
      all.push(...result.items.map(item => item.id));
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    assert.equal(all.length, 26);
    assert.equal(new Set(all).size, 26);
    assert.ok(calls.every(call => !call.filter.$where));
    assert.ok(calls.slice(1).every(call => call.skip === 0));
    for (const query of [
      { mode: "cursor", page: "2" },
      { cursor: "not-valid" },
      { mode: "unknown" },
      { cursor: { $gt: oid(1) } }
    ])
      await assert.rejects(() => wallet.list(query), { statusCode: 400 });
  } finally {
    User.find = saved.find;
    Wallet.find = saved.walletFind;
  }
});
