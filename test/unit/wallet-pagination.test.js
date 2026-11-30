"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const wallet = require("../../services/wallet");
const User = require("../../models/User");
const Wallet = require("../../models/Wallet");
const Transaction = require("../../models/WalletTransaction");
const read = file => fs.readFileSync(path.join(__dirname, "../..", file), "utf8");
const oid = n => n.toString(16).padStart(24, "0");

async function withMocks(fn) {
  const previous = { user: User.find, account: Wallet.find, transactions: Transaction.find };
  const users = Array.from({ length: 27 }, (_, i) => ({
    _id: oid(i + 1),
    name: "User " + String(i + 1).padStart(2, "0"),
    email: `member${i}@example.invalid`,
    username: "wallet_user_" + i
  }));
  const ledger = Array.from({ length: 27 }, (_, i) => ({
    _id: oid(i + 1),
    user: oid(1),
    actor: oid(2),
    sequence: 27 - i,
    type: "credit",
    amount: 1,
    balanceBefore: i,
    balanceAfter: i + 1,
    reason: "Test",
    createdAt: new Date()
  }));
  const calls = { user: [], ledger: [] };
  User.find = filter => {
    const call = { filter, skip: 0, limit: 100 };
    calls.user.push(call);
    return {
      select() {
        return this;
      },
      sort() {
        return this;
      },
      skip(value) {
        call.skip = value;
        return this;
      },
      limit(value) {
        call.limit = value;
        return this;
      },
      async lean() {
        const found = users.filter(
          u =>
            !filter.$or ||
            filter.$or.some(rule => {
              const [field, pattern] = Object.entries(rule)[0];
              return new RegExp(pattern.$regex, "i").test(u[field]);
            })
        );
        return found.slice(call.skip, call.skip + call.limit);
      }
    };
  };
  Wallet.find = filter => ({
    async lean() {
      return filter.user.$in.map(id => ({ user: id, balance: 100 }));
    }
  });
  Transaction.find = filter => {
    const call = { filter, limit: 100 };
    calls.ledger.push(call);
    return {
      sort() {
        return this;
      },
      limit(value) {
        call.limit = value;
        return this;
      },
      async lean() {
        return ledger.filter(entry => !filter.sequence || entry.sequence < filter.sequence.$lt).slice(0, call.limit);
      }
    };
  };
  try {
    await fn({ users, ledger, calls });
  } finally {
    User.find = previous.user;
    Wallet.find = previous.account;
    Transaction.find = previous.transactions;
  }
}

test("wallet directory fetches 10 per page with stable next-page flags", async () => {
  await withMocks(async ({ calls }) => {
    const all = [];
    for (let page = 1; page <= 3; page++) {
      const result = await wallet.list({ page: String(page), limit: "10" });
      assert.equal(result.page, page);
      all.push(...result.items.map(item => item.id));
      assert.equal(result.hasMore, page < 3);
      assert.ok(result.items.every(item => item.wallet.balance === 100));
    }
    assert.equal(all.length, 27);
    assert.equal(new Set(all).size, 27);
    assert.deepEqual(
      calls.user.map(call => [call.skip, call.limit]),
      [
        [0, 11],
        [10, 11],
        [20, 11]
      ]
    );
  });
});

test("wallet list validates limits and preserves legacy page size", async () => {
  await withMocks(async ({ calls }) => {
    const old = await wallet.list({});
    assert.equal(old.items.length, 20);
    assert.equal(calls.user[0].limit, 21);
    for (const limit of ["0", "101", "abc", "1.5", "-1"])
      await assert.rejects(() => wallet.list({ limit }), { statusCode: 400 });
    const filtered = await wallet.list({ search: "User 02", limit: "10" });
    assert.equal(filtered.items.length, 1);
  });
});

test("wallet history 10-entry cursor follows descending sequence with no duplicates", async () => {
  await withMocks(async ({ calls }) => {
    const all = [];
    let before;
    do {
      const result = await wallet.history(oid(1), { limit: "10", ...(before ? { before } : {}) });
      all.push(...result.items.map(item => item.sequence));
      before = result.next;
    } while (before);
    assert.deepEqual(
      all,
      Array.from({ length: 27 }, (_, i) => 27 - i)
    );
    assert.equal(new Set(all).size, 27);
    assert.deepEqual(
      calls.ledger.map(call => call.limit),
      [11, 11, 11]
    );
  });
});

test("wallet history retains old limit, admin-only actor and input validation", async () => {
  await withMocks(async ({ calls }) => {
    const legacy = await wallet.history(oid(1));
    assert.equal(legacy.items.length, 20);
    assert.equal(calls.ledger[0].limit, 21);
    assert.equal(legacy.items[0].actorId, undefined);
    const admin = await wallet.history(oid(1), { limit: "10" }, true);
    assert.equal(admin.items[0].actorId, oid(2));
    for (const limit of ["0", "101", "abc", "2.5"])
      await assert.rejects(() => wallet.history(oid(1), { limit }), { statusCode: 400 });
    await assert.rejects(() => wallet.history(oid(1), { limit: "10", before: "invalid" }), { statusCode: 400 });
  });
});

test("Admin and personal wallet tables use managed pages, cursor fallback and cleanup", () => {
  const admin = read("admin-assets/js/admin/wallets.js");
  const user = read("public/js/wallet.js");
  assert.match(admin, /infinite = App\.ui\.dataTable\(\{/);
  assert.match(admin, /tableId: "admin.wallets",\s*target: body,\s*mode: "page"/);
  assert.match(admin, /fetchPage: \(\{ page, limit, signal \}\) =>/);
  assert.match(admin, /new URLSearchParams\(\{ page, limit, search: query, count: "1" \}\)/);
  assert.match(admin, /version !== generation/);
  assert.match(admin, /infinite\?\.destroy\(\)/);
  assert.doesNotMatch(admin, /t\("previous"\)|t\("next"\)/);
  assert.match(user, /return App\.ui\.dataTable\(\{/);
  assert.match(user, /mode: "cursor"/);
  assert.match(user, /if \(numbered\) params\.set\("page", page\)/);
  assert.match(user, /historyInfinite\.refresh\(\)/);
  assert.match(user, /historyInfinite\?\.destroy\(\)/);
  assert.doesNotMatch(user, /App\.infiniteTable\(\{/);
  assert.doesNotMatch(user, /const more = button\(t\("more"\)/);
});
