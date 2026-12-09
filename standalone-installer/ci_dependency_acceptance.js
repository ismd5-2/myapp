"use strict";

// Executed inside the built image, so this checks the actual production tree.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { canonical, digest } = require("./ci_dr_fixture");

test("GCP detector uses the patched gaxios without the vulnerable rimraf subtree", async () => {
  const fromDetector = createRequire(require.resolve("@opentelemetry/resource-detector-gcp"));
  const fromMetadata = createRequire(fromDetector.resolve("gcp-metadata"));
  const packagePath = path.resolve(path.dirname(fromMetadata.resolve("gaxios")), "../../../package.json");
  const pkg = JSON.parse(fs.readFileSync(packagePath, "utf8"));
  assert.equal(pkg.name, "gaxios");
  assert.equal(pkg.version, "7.1.6");
  assert.equal(pkg.dependencies.rimraf, undefined);
  const { Gaxios } = fromMetadata("gaxios");
  const server = http.createServer((req, res) => {
    assert.equal(req.headers["metadata-flavor"], "Google");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ projectId: "synthetic-ci-project" }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await new Gaxios().request({
      url: `http://127.0.0.1:${server.address().port}/metadata`,
      headers: { "metadata-flavor": "Google" },
      proxy: false,
      timeout: 2000
    });
    assert.equal(response.status, 200);
    assert.deepEqual(response.data, { projectId: "synthetic-ci-project" });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("DR canonical fingerprints preserve arrays and BSON tags while ignoring object key order", () => {
  assert.deepEqual(canonical({ z: 1, a: { b: 2, a: 1 } }), { a: { a: 1, b: 2 }, z: 1 });
  assert.equal(digest({ a: 1, b: 2 }), digest({ b: 2, a: 1 }));
  assert.notEqual(digest([1, 2]), digest([2, 1]));
  assert.notEqual(digest({ $numberLong: "1" }), digest({ $numberInt: "1" }));
  assert.notEqual(digest("AA=="), digest("AP8="));
});

test("MongoDB driver and backup code can exchange typed BSON values", () => {
  const { Binary, Decimal128, EJSON, Long, ObjectId } = require("bson");
  const { BSON } = require("mongoose").mongo;
  const expected = {
    _id: new ObjectId("000000000000000000000001"),
    total: Long.fromString("9223372036854775000"),
    cost: Decimal128.fromString("17.50"),
    payload: new Binary(Buffer.from([0, 255]))
  };
  const persisted = BSON.serialize(expected);
  const returned = BSON.deserialize(persisted, { promoteLongs: false });
  assert.equal(EJSON.stringify(returned, { relaxed: false }), EJSON.stringify(expected, { relaxed: false }));
});
