"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Long, Int32, Decimal128, Double } = require("bson");
const profile = require("../../services/databaseProfile");
const sampling = require("../../services/databaseIndexSampling");
const permissions = require("../../services/permissionEngine");
const documents = require("../../services/databaseDocuments");

test("DB8 counts each array path only once per record, distinguishes BSON types and omits protected paths", () => {
  const scan = profile.accumulator();
  scan.add({
    list: [{ x: new Double(1) }, { x: new Double(2) }, { x: new Int32(3) }],
    large: Long.fromNumber(1),
    decimal: Decimal128.fromString("1.30"),
    password: "secret",
    apiKey: "secret"
  });
  scan.add({ list: [], large: null });
  const data = scan.read();
  const field = name => data.fields.find(row => row.path === name);
  assert.deepEqual(field("list[].x").types, { Double: 1, Int32: 1 });
  assert.equal(field("list[].x").present, 1);
  assert.equal(field("list[].x").missing, 1);
  assert.equal(field("list").percent, 100);
  assert.deepEqual(field("large").types, { Long: 1, Null: 1 });
  assert.equal(field("decimal").types.Decimal128, 1);
  assert.doesNotMatch(JSON.stringify(data), /password|apiKey|secret|1\.30/);
  scan.add({ list: Array.from({ length: 60 }, (_, i) => i) });
  assert.equal(scan.read().truncated, true);
  assert.equal(scan.read().fields[0].missing, null);
  for (const route of ["profile", "profile/history"])
    assert.equal(
      permissions.forRequest({ method: "POST", originalUrl: "/api/admin/core/database-explorer/" + route }),
      "database.documents.read"
    );
  for (const path of ["databaseprofilesamples", "databaseindexsamples"])
    assert.throws(() => documents.safeCollection(path), { statusCode: 403 });
});
test("DB8 partial samples retain actual scope, abort requests and close cursors", async () => {
  let closed = 0;
  const col = {
    find: () => ({
      async *[Symbol.asyncIterator]() {
        yield { a: "hidden" };
        throw Object.assign(Error("timeout"), { code: 50 });
      },
      async close() {
        closed++;
      }
    })
  };
  const result = await profile.readSample(col, 100);
  assert.equal(result.sampled, 1);
  assert.equal(result.reason, "timeout");
  assert.equal(closed, 1);
  const signal = AbortSignal.abort();
  await assert.rejects(profile.readSample(col, 100, signal), { name: "AbortError" });
  assert.equal(closed, 2);
});
test("DB8 per-node counters never persist raw hosts, documents, filters or secret keys", () => {
  const at = new Date();
  const data = sampling.summarize(
    ["local-1", "local-2"].map(host => ({
      host,
      name: "status_1",
      key: { status: 1 },
      spec: { partialFilterExpression: { kind: "raw-literal" } },
      accesses: { ops: Long.fromNumber(2), since: at }
    }))
  );
  assert.equal(data.length, 2);
  assert.notEqual(data[0].node, data[1].node);
  assert.equal(data[0].indexes[0].count, 2);
  assert.equal(data[0].indexes[0].since, at);
  assert.doesNotMatch(JSON.stringify(data), /local-1|local-2|raw-literal/);
});
