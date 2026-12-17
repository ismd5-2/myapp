"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const trends = require("../../services/databaseTrends");
const perf = require("../../services/databasePerformance");
const lab = require("../../services/databaseIndexLab");
const plan = require("../../services/databaseIndexPlan");
const permission = require("../../services/permissionEngine");
const HOUR = 3600000,
  NOW = Date.UTC(2026, 11, 15, 6);
const node = "abcd12345678",
  other = "9876fedc1234";
const indexes = [
  { name: "region_1", key: { region: 1 } },
  { name: "other", key: { region: 1 }, sparse: true },
  { name: "region_2", key: { region: 1, t: 1 } },
  { name: "credentials_1", key: { credentials: 1 } }
];
function samples(hours, ops = i => i) {
  return Array.from({ length: hours + 1 }, (_, i) => {
    const bucket = new Date(NOW - (hours - i) * HOUR);
    return {
      bucket,
      measuredAt: bucket,
      state: "available",
      storageBytes: 20000 + 1000 * i,
      nodes: [{ node, indexes: [{ name: "region_1", count: ops(i), since: new Date(0) }] }]
    };
  });
}
test("DB11 keeps 7 and 30 day coverage separate and requires contiguous observations before a rare-use flag", () => {
  const points = samples(168, () => 123);
  const full = trends.summarize(points, indexes, 7, NOW);
  assert.equal(full.samples, 169);
  assert.equal(full.items[0].rare, true);
  assert.equal(full.items[0].accesses, 0);
  assert.equal(full.items[1].accesses, null);
  assert.equal(full.items[1].rare, false);
  assert.deepEqual(full.items[0].duplicates, ["other"]);
  assert.doesNotMatch(JSON.stringify(full), /credentials/);
  assert.equal(full.storage.perDay, 24000);
  assert.equal(full.storage.forecast7d, 356000);
  assert.equal(full.storage.unusual, false);
  points.at(-1).storageBytes += 10 * 1024 * 1024;
  const partial = trends.summarize(points, indexes, 30, NOW);
  assert.equal(partial.items[0].rare, false);
  assert.equal(partial.storage.unusual, true);
  assert.equal(partial.first, full.first);
  assert.deepEqual(partial.issues, [{ reason: "no_sample", from: partial.from, until: full.first }]);
  const recent = trends.summarize(samples(9), indexes, 30, NOW);
  assert.equal(recent.storage.forecast7d, null);
  assert.equal(recent.items[0].accesses, 9);
  assert.equal(trends.summarize([], indexes, 7, NOW).storage.bytes, null);
});
test("DB11 detects node restart, falling counters, missing permission, missing hourly buckets and node changes", () => {
  const rows = samples(720, i => (i < 80 ? i : i - 80));
  for (const entry of rows.slice(200)) entry.nodes[0].indexes[0].since = new Date(1);
  rows[500].state = "permission";
  rows[500].nodes = [];
  rows[510].nodes = [{ node: other, indexes: rows[510].nodes[0].indexes }];
  rows.splice(515, 4);
  const result = trends.summarize(rows, indexes, 30, NOW);
  const first = result.items[0];
  assert.deepEqual(first.parts[0].resets, [rows[80].measuredAt.toISOString(), rows[200].measuredAt.toISOString()]);
  assert.equal(first.parts[1].accesses, null);
  assert.equal(first.accesses, 720 - 2 - 2 - 2 - 5);
  assert.equal(first.complete, false);
  assert.equal(result.storage.forecast7d, null);
  assert.deepEqual(new Set(result.issues.map(x => x.reason)), new Set(["permission", "node_gap", "no_sample"]));
});
test("DB11 namespaces shapes without raw literals and refuses sensitive collections or other replica identities", async () => {
  const command = { find: "items", filter: { price: 34567, secret: "literal-sentinel" } };
  const source = perf.queryShape("find", command, "source");
  assert.doesNotMatch(JSON.stringify(source), /source|literal-sentinel|34567/);
  assert.notEqual(source.id, perf.queryShape("find", command, "other").id);
  assert.deepEqual(perf.operators(perf.shape({ $or: [{ value: { $in: ["sample"] } }], other: "secret" })), [
    "$or",
    "$in"
  ]);
  assert.deepEqual(perf.allowedOperators(["never-log", "$gt", null]), ["$gt"]);
  assert.equal(perf.queryShape("find", { find: "tokens" }, "source").namespace, undefined);
  const hello = { isWritablePrimary: true, setName: "live", topologyVersion: { processId: "one" } };
  assert.equal(lab.isolated(hello, hello), false);
  assert.equal(lab.isolated(hello, { ...hello, setName: "lab" }), false);
  assert.equal(lab.isolated(hello, { ...hello, setName: "lab", topologyVersion: { processId: "two" } }), true);
  assert.equal(
    lab.supported({ options: {}, indexes: [{ name: "_id_", key: { _id: 1 }, expireAfterSeconds: 1 }] }),
    false
  );
  assert.equal(
    permission.forRequest({ method: "GET", originalUrl: "/api/admin/core/database-explorer/advisor/trends" }),
    "database.performance.read"
  );
  assert.equal(
    permission.forRequest({
      method: "POST",
      originalUrl: "/api/admin/core/database-explorer/workbench/index/rehearse"
    }),
    "database.index.write"
  );
  await assert.rejects(
    lab.rehearse({ user: { _id: "a", role: "user", permissions: { admin: ["database.index.write"] } } }),
    { statusCode: 403 }
  );
});
test("DB11 compares ordered keys, omitted indexes and options after a Workbench action", () => {
  const before = { options: {}, scope: "same", indexes: [{ name: "_id_", key: { _id: 1 } }] };
  const key = { a: 1, b: -1 };
  const check = index =>
    plan.matches(before, { ...before, indexes: [...before.indexes, index] }, "create", "plan", key);
  assert.ok(check({ name: "plan", key }));
  assert.equal(check({ name: "plan", key: { b: -1, a: 1 } }), false);
  assert.equal(check({ name: "plan", key, hidden: true }), false);
  assert.equal(plan.matches(before, { ...before, indexes: [] }, "drop", "other"), false);
  assert.equal(plan.matches(before, { ...before, indexes: [], scope: "new" }, "drop", "_id_"), false);
});
