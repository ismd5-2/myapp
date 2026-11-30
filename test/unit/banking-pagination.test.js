"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const mongoose = require("mongoose");
const createBanking = require("../../examples/addons/banking/services/banking");
const oid = n => n.toString(16).padStart(24, "0");

function fixture(size = 123) {
  const rows = Array.from({ length: size }, (_, i) => ({
    _id: oid(size - i),
    owner: "user-A",
    account: oid(500),
    bank: "vcb",
    transactionId: "tx-" + i,
    occurredAt: new Date("2026-10-18T00:00:00.000Z"),
    amount: "1000",
    direction: "credit",
    description: "Payment " + i
  }));
  const transfers = Array.from({ length: size }, (_, i) => ({
    _id: oid(size - i),
    owner: "user-A",
    account: oid(500),
    createdAt: new Date(Date.UTC(2026, 9, 18, 8, 0, -i)),
    status: "confirmed",
    details: { amount: "1000", accountName: "Recipient", accountNumber: "000000", bankCode: "VCB" }
  }));
  rows.push({ ...rows[0], owner: "user-B", _id: oid(999) });
  transfers.push({ ...transfers[0], owner: "user-B", _id: oid(999) });
  const calls = [];
  const fake = (dataset, name) => ({
    find(filter) {
      const call = { name, filter, limit: size + 1, order: {} };
      calls.push(call);
      return {
        sort(order) {
          call.order = order;
          return this;
        },
        limit(limit) {
          call.limit = limit;
          return this;
        },
        async lean() {
          return dataset
            .filter(row => {
              if (row.owner !== filter.owner) return false;
              if (filter._id && !(row._id < filter._id.$lt)) return false;
              if (filter.account && row.account !== filter.account) return false;
              return true;
            })
            .sort((a, b) => (call.order._id === -1 ? b._id.localeCompare(a._id) : b.createdAt - a.createdAt))
            .slice(0, call.limit);
        }
      };
    }
  });
  const service = createBanking(
    {
      services: {
        secrets: { encrypt() {}, decrypt() {} },
        validation: {
          objectId(value) {
            if (!mongoose.isValidObjectId(value)) throw new Error("invalid oid");
          }
        }
      }
    },
    {
      Transaction: fake(rows, "transactions"),
      Transfer: fake(transfers, "transfers")
    },
    {}
  );
  return { service, calls, rows, transfers };
}

test("Bank transaction history fetches 10 records per cursor and exhausts all entries", async () => {
  const { service, calls } = fixture(27);
  const seen = [];
  let before;
  do {
    const page = await service.transactions("user-A", { limit: "10", ...(before ? { before } : {}) });
    seen.push(...page.items.map(item => item.id));
    before = page.nextCursor;
  } while (before);
  assert.deepEqual(
    seen,
    Array.from({ length: 27 }, (_, i) => oid(27 - i))
  );
  assert.equal(new Set(seen).size, 27);
  assert.deepEqual(
    calls.map(call => call.limit),
    [11, 11, 11]
  );
  assert.ok(calls.every(call => call.filter.owner === "user-A"));
});

test("Bank transfers cursor handles more than legacy 100 and new transfers mid-scroll", async () => {
  const { service, calls, transfers } = fixture(123);
  const first = await service.transfers("user-A", { limit: "10" });
  assert.equal(first.items.length, 10);
  transfers.push({ ...transfers[0], _id: oid(200), owner: "user-A", createdAt: new Date() });
  let cursor = first.nextCursor;
  const ids = [...first.items.map(item => item.id)];
  while (cursor) {
    const page = await service.transfers("user-A", { limit: "10", cursor });
    ids.push(...page.items.map(item => item.id));
    cursor = page.nextCursor;
  }
  assert.equal(ids.length, 123);
  assert.equal(new Set(ids).size, 123);
  assert.ok(!ids.includes(oid(200)));
  assert.ok(calls.every(call => call.filter.owner === "user-A"));
  assert.ok(calls.some(call => call.filter._id?.$lt));
});

test("Bank paging keeps old default API limit and transfer array shape", async () => {
  const { service, calls } = fixture(123);
  const legacyTx = await service.transactions("user-A");
  const legacyTransfers = await service.transfers("user-A");
  assert.equal(legacyTx.items.length, 50);
  assert.equal(calls[0].limit, 51);
  assert.equal(legacyTransfers.length, 100);
  assert.equal(calls[1].limit, 100);
  assert.equal(calls[1].order.createdAt, -1);
  assert.equal((await service.transfers("user-B", { limit: "10" })).items.length, 1);
});

test("Bank pagination rejects invalid limits and malformed transfer cursors", async () => {
  const { service } = fixture();
  for (const limit of ["0", "101", "foo", "1.5", "-1", "Infinity"])
    await assert.rejects(() => service.transactions("user-A", { limit }), { statusCode: 400 });
  for (const limit of ["0", "101", "foo", "1.5", "-1", "Infinity"])
    await assert.rejects(() => service.transfers("user-A", { limit }), { statusCode: 400 });
  await assert.rejects(() => service.transfers("user-A", { cursor: "bad-cursor" }));
});

test("Bank user UI applies Metronic 80% infinite scroll and cleanup to two histories", () => {
  const ui = fs.readFileSync(path.join(__dirname, "../../examples/addons/banking/ui.js"), "utf8");
  const host = fs.readFileSync(path.join(__dirname, "../../examples/addons/banking/host.js"), "utf8");
  assert.equal((ui.match(/App\.infiniteTable\(\{/g) || []).length, 2);
  assert.equal((ui.match(/threshold: 0\.8/g) || []).length, 2);
  assert.match(ui, /\/transactions\?" \+ query/);
  assert.match(ui, /query\.set\("limit", "10"\)/);
  assert.match(ui, /new URLSearchParams\(\{ limit: "10" \}\)/);
  assert.match(ui, /request\("\/transfers\?" \+ query\.toString\(\)\)/);
  assert.match(ui, /txInfinite\?\.destroy\(\)/);
  assert.match(ui, /transferInfinite\?\.destroy\(\)/);
  assert.match(ui, /new MutationObserver/);
  assert.doesNotMatch(ui, /const txMore = button\(/);
  assert.match(host, /service\.transfers\(req\.user\._id, req\.query\)/);
});

test("Banking package version advances for explicit addon upgrade", async () => {
  const examples = require("../../services/addons/example");
  const pkg = require("../../services/addons/package");
  assert.equal((await examples.manifest("banking")).version, "1.4.1");
  const archive = await examples("banking");
  assert.equal((await pkg.inspect(archive)).manifest.version, "1.4.1");
});
