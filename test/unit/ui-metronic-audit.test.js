"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { run, isFirstParty } = require("../../scripts/audit-ui-metronic");

test("UI0 inventory scans first-party UI and avoids vendor bundles", () => {
  const result = run();
  assert.equal(result.schemaVersion, 1);
  assert.ok(result.scannedFiles > 100);
  assert.ok(result.files.some(file => file.path === "public/js/admin.js"));
  assert.ok(result.files.some(file => file.path === "public/js/admin/seo.js"));
  assert.ok(result.files.some(file => file.path === "public/js/ui-feedback.js"));
  assert.ok(result.files.some(file => file.path.startsWith("examples/addons/")));
  assert.ok(result.files.every(file => !file.path.startsWith("public/plugins/")));
  assert.ok(result.files.every(file => !file.path.startsWith("public/default/")));
  assert.ok(result.files.every(file => !file.path.startsWith("public/js/custom/")));
  assert.ok(result.files.every(file => !file.path.startsWith("android/")));
  assert.equal(result.scannedFiles, result.files.length);
});

test("UI0 inventory evidence lines refer to existing source lines", () => {
  const result = run();
  const root = path.resolve(__dirname, "../..");
  for (const file of result.files) {
    const source = fs.readFileSync(path.join(root, file.path), "utf8");
    const lines = source.split(/\r?\n/);
    assert.equal(file.lineCount, lines.length, file.path);
    for (const finding of Object.values(file.features)) {
      assert.ok(finding.count > 0, file.path);
      assert.ok(finding.lines.length <= 8, file.path);
      assert.ok(
        finding.lines.every(line => line > 0 && line <= file.lineCount),
        file.path
      );
    }
  }
});

test("UI0 scope distinguishes addon frontend assets from backend and vendor files", () => {
  assert.equal(isFirstParty("examples/addons/food-order/assets/admin.js"), true);
  assert.equal(isFirstParty("examples/addons/food-order/views/admin.ejs"), true);
  assert.equal(isFirstParty("examples/addons/food-order/services/payments.js"), false);
  assert.equal(isFirstParty("public/default/js/scripts.js"), false);
  assert.equal(isFirstParty("public/plugins/custom/datatables/datatables.bundle.js"), false);
  assert.equal(isFirstParty("public/js/vendor/foo.js"), false);
  assert.equal(isFirstParty("public/js/admin/users.js"), true);
});

test("UI0 audit has deterministic results and a parseable checked-in baseline", () => {
  const result = run();
  assert.deepEqual(result, run());
  const baseline = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../docs/UI0_METRONIC_INVENTORY.json")));
  assert.equal(baseline.schemaVersion, 1);
  assert.ok(baseline.files.length > 100);
  assert.ok(baseline.assets.some(asset => asset.path.endsWith("datatables.bundle.js") && asset.packaged));
});
