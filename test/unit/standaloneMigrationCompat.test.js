"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const original = path.join(root, "migrations/20261012_001_commerce_access.js");
const engine = fs.readFileSync(path.join(root, "services/migrations.js"), "utf8");
const pin = "3ee3d4e0ce45d6d5cc198110a374ee1bcc7891165788d8786b44bd2aa03a8f59";

function fixture(t, files) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "qit-compat-pin-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.mkdirSync(path.join(folder, "services"));
  fs.mkdirSync(path.join(folder, "migrations"));
  for (const [name, body] of Object.entries(files)) {
    fs.writeFileSync(path.join(folder, "migrations", name), body);
  }
  const module = { exports: {} };
  const localRequire = id => {
    if (["fs", "path", "crypto"].includes(id)) return require(id);
    if (path.isAbsolute(id)) return require(id);
    return {}; // No DB connection or dependency I/O during discovery.
  };
  localRequire.cache = require.cache;
  localRequire.resolve = require.resolve;
  vm.runInNewContext(
    engine,
    { module, require: localRequire, __dirname: path.join(folder, "services") },
    { timeout: 1500 }
  );
  return { folder, discover: module.exports.discover };
}

test("Original applied index-only migration bytes never change to obtain compatibility", () => {
  const text = fs.readFileSync(original);
  assert.equal(crypto.createHash("sha256").update(text).digest("hex"), pin);
  assert.match(engine, /reviewedIndexOnlyCompatibility/);
  assert.match(engine, /reviewedIndexOnlyCompatibility\.get\(id\) === checksum/);
  assert.match(engine, /legacy\.has\(id\) \|\| reviewedIndexOnlyCompatibility/);
});

test("Exact reviewed historical commerce index migration is compatible and never rollback-safe by default", t => {
  const body = fs.readFileSync(original, "utf8");
  const a = fixture(t, { "20261012_001_commerce_access.js": body });
  const [record] = a.discover();
  assert.equal(record.id, "20261012_001_commerce_access");
  assert.equal(record.checksum, pin);
  assert.equal(record.compatibility, "backward-compatible");
  assert.equal(record.rollbackSafe, false);
});

test("Unreviewed change to historical migration is fail-closed UNKNOWN", t => {
  const body = fs.readFileSync(original, "utf8");
  const a = fixture(t, { "20261012_001_commerce_access.js": body + "\n// tampered\n" });
  const [record] = a.discover();
  assert.notEqual(record.checksum, pin);
  assert.equal(record.compatibility, "unknown");
});

test("Any other newly unannotated migration remains UNKNOWN", t => {
  const a = fixture(t, {
    "20261104_001_unreviewed.js": 'module.exports={id:"20261104_001_unreviewed",async up() {}};\n'
  });
  const [record] = a.discover();
  assert.equal(record.compatibility, "unknown");
  assert.equal(record.rollbackSafe, false);
});

test("An existing explicitly approved affiliate migration keeps its original compatibility", t => {
  const body = fs.readFileSync(path.join(root, "migrations/20261012_002_affiliate_access.js"), "utf8");
  const a = fixture(t, { "20261012_002_affiliate_access.js": body });
  assert.equal(a.discover()[0].compatibility, "backward-compatible");
  assert.equal(a.discover()[0].rollbackSafe, false);
});
