const test = require("node:test");
const assert = require("node:assert/strict");
const health = require("../../services/databaseHealth");
const repair = require("../../services/repairTools");
const permissions = require("../../services/permissionEngine");

test("operation rates require two valid samples and reset after MongoDB restart", () => {
  const first = health.operationMetrics(
    { uptime: 20, opcounters: { query: 30 }, connections: { current: 2, available: 100 } },
    null,
    10000
  );
  assert.equal(first.perSecond, null);
  assert.deepEqual(first.connections, { current: 2, available: 100 });
  const second = health.operationMetrics({ uptime: 25, opcounters: { query: 40 } }, first.next, 15000);
  assert.equal(second.perSecond.query, 2);
  assert.equal(second.intervalSeconds, 5);
  assert.equal(health.operationMetrics({ uptime: 1, opcounters: { query: 100 } }, second.next, 16000).perSecond, null);
  assert.equal(health.operationMetrics({ uptime: 26, opcounters: { query: 1 } }, second.next, 16000).perSecond, null);
});

test("growth allows negative changes and requires a historical baseline", () => {
  assert.equal(health.growth({}, null), null);
  const result = health.growth(
    { documents: 5, dataBytes: 8, storageBytes: 3, indexBytes: 10 },
    {
      measuredAt: "2026-10-01",
      totals: { documents: 10, dataBytes: 12, storageBytes: 8, indexBytes: 8 }
    }
  );
  assert.equal(result.documents, -5);
  assert.equal(result.storageBytes, -5);
  assert.equal(result.indexBytes, 2);
});

test("TTL repairs must never mask unique-option conflicts", async () => {
  const Model = {
    schema: { indexes: () => [[{ expiresAt: 1 }, { unique: true, expireAfterSeconds: 0 }]] },
    collection: { indexes: async () => [{ name: "expiresAt_1", key: { expiresAt: 1 }, expireAfterSeconds: 50 }] }
  };
  const plan = await repair.indexPlan(Model);
  assert.equal(plan.ttlDrift.length, 0);
  assert.equal(plan.conflicts[0].option, "unique");
});

test("uncreated collection plans schema indexes as missing", async () => {
  const plan = await repair.indexPlan({
    schema: { indexes: () => [[{ key: 1 }, { unique: true }]] },
    collection: {
      indexes: async () => {
        throw Object.assign(new Error("missing"), { code: 26 });
      }
    }
  });
  assert.equal(plan.missing.length, 1);
});

test("database metrics require their own read grant, repair remains separately authorized", () => {
  assert.equal(
    permissions.forRequest({ originalUrl: "/api/admin/core/database-health?force=1", method: "GET" }),
    "database.read"
  );
  assert.equal(
    permissions.forRequest({ originalUrl: "/api/admin/core/repair/missing_indexes/run", method: "POST" }),
    "repair.write"
  );
  const user = { role: "user", permissions: { admin: ["database.read"] } };
  assert.equal(permissions.can(user, "database.read"), true);
  assert.equal(permissions.can(user, "repair.write"), false);
  assert.equal(permissions.can({ role: "user" }, "database.read"), false);
});

test("read-only index inspection leaves the runtime model registry unchanged", async () => {
  const mongoose = require("mongoose");
  const names = mongoose.modelNames().sort();
  const originals = names.map(name => [mongoose.model(name).collection, mongoose.model(name).collection.indexes]);
  try {
    for (const [collection] of originals) collection.indexes = async () => [];
    await repair.inspectIndexes({ loadModels: false });
    assert.deepEqual(mongoose.modelNames().sort(), names);
  } finally {
    for (const [collection, indexes] of originals) collection.indexes = indexes;
  }
});
