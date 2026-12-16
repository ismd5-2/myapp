const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const pagination = require("../../services/apiPagination");
const commerce = require("../../services/commerce");
const wallet = require("../../services/wallet");
const notification = require("../../services/notification");
const queue = require("../../services/jobQueue");
const Product = require("../../models/CommerceProduct");
const Transaction = require("../../models/WalletTransaction");
const Notification = require("../../models/Notification");
const CoreJob = require("../../models/CoreJob");
const oid = n => n.toString(16).padStart(24, "0");

test("API2 field-selection and sorting accept only supported, bounded fields", () => {
  assert.equal(pagination.fields(undefined, ["name", "email"], "name email"), "name email");
  assert.equal(pagination.fields("name,email", ["name", "email"], "name email"), "name email");
  for (const x of ["passwordHash", "name,passwordHash", "$where", "name,name", "name, email", "", ["name"]])
    assert.throws(() => pagination.fields(x, ["name", "email"], "name email"), { statusCode: 400 });
  assert.equal(pagination.order({ sort: "newest" }), -1);
  assert.equal(pagination.order({ sort: "oldest" }), 1);
  assert.throws(() => pagination.order({ sort: { $where: "x" } }), { statusCode: 400 });
});

test("API2 product catalog keeps the legacy array and cursor + kind/sort opt-in", async () => {
  const original = Product.find;
  const calls = [];
  const items = Array.from({ length: 24 }, (_, i) => ({
    _id: oid(24 - i),
    sku: "sku" + i,
    name: "Product",
    description: "",
    kind: i % 2 ? "service" : "digital",
    price: 100,
    active: true,
    delivery: "private",
    addon: "",
    days: 0,
    requirePurchase: false,
    revision: 1,
    sales: 0
  }));
  items.push({ ...items[0], _id: oid(25), sku: "trashed-fixture", _trash: { id: "fixture" } });
  Product.find = filter => {
    const call = { filter, direction: -1, limit: 200 };
    calls.push(call);
    return {
      select() {
        return this;
      },
      sort(obj) {
        call.direction = obj._id;
        return this;
      },
      limit(n) {
        call.limit = n;
        return this;
      },
      async lean() {
        return items
          .filter(p => !filter._trash || !Object.hasOwn(p, "_trash"))
          .filter(p => !filter.kind || p.kind === filter.kind)
          .filter(p => !filter._id || (filter._id.$lt ? p._id < filter._id.$lt : p._id > filter._id.$gt))
          .sort((a, b) => call.direction * a._id.localeCompare(b._id))
          .slice(0, call.limit);
      }
    };
  };
  try {
    const admin = { user: { _id: "admin" }, query: {} };
    const old = await commerce.catalog(admin, true);
    assert.ok(Array.isArray(old));
    assert.equal(old.length, 24);
    const first = await commerce.catalog({ ...admin, query: { limit: "10", kind: "digital" } }, true);
    assert.equal(first.items.length, 10);
    assert.equal(first.hasMore, true);
    const second = await commerce.catalog(
      { ...admin, query: { limit: "10", kind: "digital", cursor: first.nextCursor } },
      true
    );
    assert.equal(second.items.length, 2);
    assert.equal(second.nextCursor, null);
    assert.equal(new Set([...first.items, ...second.items].map(x => x.id)).size, 12);
    const ascending = await commerce.catalog({ ...admin, query: { limit: "10", sort: "oldest" } }, true);
    assert.equal(ascending.items[0].id, oid(1));
    assert.deepEqual(calls.at(-1).filter, { _trash: { $exists: false } });
    assert.equal(calls.at(-1).direction, 1);
    for (const kind of ["", { $ne: "service" }, ["digital"], "invalid"])
      await assert.rejects(() => commerce.catalog({ ...admin, query: { kind } }, true), { statusCode: 400 });
    await assert.rejects(() => commerce.catalog({ ...admin, query: { limit: "1e2" } }, true), { statusCode: 400 });
  } finally {
    Product.find = original;
  }
});

test("API2 wallet sequence cursor aliases are bounded, owner-scoped and legacy-safe", async () => {
  const original = Transaction.find;
  const calls = [];
  const user = oid(1);
  Transaction.find = filter => {
    const request = { filter, limit: 0 };
    calls.push(request);
    return {
      sort() {
        return this;
      },
      limit(n) {
        request.limit = n;
        return this;
      },
      async lean() {
        return Array.from({ length: 26 }, (_, i) => ({
          _id: oid(26 - i),
          user,
          actor: oid(2),
          sequence: 26 - i,
          type: "credit",
          amount: 1,
          balanceBefore: i,
          balanceAfter: i + 1
        }))
          .filter(row => !filter.sequence || row.sequence < filter.sequence.$lt)
          .slice(0, request.limit);
      }
    };
  };
  try {
    const old = await wallet.history(user);
    assert.deepEqual(Object.keys(old), ["items", "next"]);
    assert.equal(old.items.length, 20);
    const pages = [];
    let cursor;
    for (let i = 0; i < 4; i++) {
      const page = await wallet.history(user, { limit: "10", ...(cursor ? { cursor } : {}) });
      pages.push(...page.items.map(item => item.sequence));
      cursor = page.next ?? null;
      if (i > 0) assert.equal(page.nextCursor, page.next);
      if (!cursor) break;
    }
    assert.deepEqual(
      pages,
      Array.from({ length: 26 }, (_, i) => 26 - i)
    );
    assert.ok(calls.every(c => c.filter.user === user));
    for (const query of [{ cursor: "0" }, { cursor: "1.2" }, { cursor: ["10"] }, { cursor: "1", before: "2" }])
      await assert.rejects(() => wallet.history(user, query), { statusCode: 400 });
  } finally {
    Transaction.find = original;
  }
});

test("API2 notifications retain owner/read boundaries, add category cursor with no duplicates", async () => {
  const originals = { find: Notification.find, countDocuments: Notification.countDocuments };
  const user = oid(3);
  const docs = Array.from({ length: 24 }, (_, i) => ({
    _id: oid(24 - i),
    user,
    category: i % 2 ? "account" : "security",
    title: "Test",
    message: "Message",
    source: "system",
    visible: true,
    readAt: null,
    createdAt: new Date()
  }));
  const filters = [];
  Notification.find = filter => {
    filters.push(filter);
    const chain = {
      bound: 0,
      sort() {
        return this;
      },
      limit(n) {
        this.bound = n;
        return this;
      },
      populate() {
        return this;
      },
      async lean() {
        return docs
          .filter(item => item.user === filter.user && (!filter.category || item.category === filter.category))
          .filter(item => !filter._id || item._id < filter._id.$lt)
          .slice(0, this.bound);
      }
    };
    return chain;
  };
  Notification.countDocuments = async () => 24;
  try {
    const legacy = await notification.inbox(user, "vi");
    assert.equal(legacy.items.length, 20);
    assert.equal("hasMore" in legacy, false);
    const first = await notification.inbox(user, "vi", { limit: "5", category: "security" });
    const second = await notification.inbox(user, "vi", {
      limit: "5",
      category: "security",
      cursor: first.nextCursor
    });
    assert.equal(first.items.length, 5);
    assert.equal(second.items.length, 5);
    assert.equal(new Set([...first.items, ...second.items].map(x => String(x.id))).size, 10);
    assert.equal(first.hasMore, true);
    assert.ok(filters.every(f => f.user === user && f.visible.$ne === false));
    for (const q of [{ $ne: "" }, ["term"], "a".repeat(101), "a\0b"])
      await assert.rejects(() => notification.inbox(user, "vi", { q }), { statusCode: 400 });
    for (const category of [{ $ne: "security" }, "invalid", ["security"]])
      await assert.rejects(() => notification.inbox(user, "vi", { category }), { statusCode: 400 });
  } finally {
    Notification.find = originals.find;
    Notification.countDocuments = originals.countDocuments;
  }
});

test("API2 CoreJob supports opt-in cursor pages and preserves offset callers", async () => {
  const originals = { find: CoreJob.find, countDocuments: CoreJob.countDocuments };
  const calls = [];
  const docs = Array.from({ length: 26 }, (_, i) => ({
    _id: oid(26 - i),
    name: "core.echo",
    status: "completed",
    attempts: 1
  }));
  CoreJob.find = filter => {
    const call = { filter, skipped: 0, n: null };
    calls.push(call);
    return {
      sort() {
        return this;
      },
      skip(n) {
        call.skipped = n;
        return this;
      },
      limit(n) {
        call.n = n;
        return this;
      },
      select(s) {
        assert.equal(s, "-payload -runToken");
        return this;
      },
      async lean() {
        return docs
          .filter(
            x =>
              (!filter.status || x.status === filter.status) &&
              (!filter.name || x.name === filter.name) &&
              (!filter._id || x._id < filter._id.$lt)
          )
          .slice(call.skipped, call.skipped + call.n);
      }
    };
  };
  CoreJob.countDocuments = async () => 26;
  try {
    const legacy = await queue.list({});
    assert.deepEqual(Object.keys(legacy), ["items", "total", "page", "limit"]);
    assert.equal(legacy.items.length, 10);
    assert.equal(legacy.total, 26);
    const first = await queue.list({ mode: "cursor", limit: "10", status: "completed" });
    assert.equal(first.items.length, 10);
    assert.equal(first.hasMore, true);
    const second = await queue.list({ mode: "cursor", limit: "10", cursor: first.nextCursor });
    assert.equal(second.items.length, 10);
    assert.equal(new Set([...first.items, ...second.items].map(x => String(x._id))).size, 20);
    assert.equal(calls[0].skipped, 0);
    const numbered = await queue.list({ page: "2", includeTotal: true });
    assert.equal(numbered.recordsTotal, 26);
    assert.equal(numbered.items.length, 10);
    for (const q of [
      { page: "0" },
      { limit: "1e2" },
      { status: { $ne: "failed" } },
      { name: { $regex: ".*" } },
      { cursor: "bad" },
      { mode: "cursor", page: "2" }
    ])
      await assert.rejects(() => queue.list(q), { statusCode: 400 });
  } finally {
    CoreJob.find = originals.find;
    CoreJob.countDocuments = originals.countDocuments;
  }
});
