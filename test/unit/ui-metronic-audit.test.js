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
      assert.ok(finding.lines.length <= finding.count, file.path);
      assert.equal(new Set(finding.lines).size, finding.lines.length, file.path);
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
  assert.equal(isFirstParty("examples/addons/banking/ui.js"), true);
  assert.equal(isFirstParty("examples/addons/_shared/osint-ui.js"), true);
  assert.equal(isFirstParty("examples/addons/banking/server.js"), false);
  assert.equal(isFirstParty("examples/addons/banking/host.js"), false);
  assert.equal(isFirstParty("examples/addons/_shared/osint.js"), false);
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

test("UI0 includes every declared addon UI entry and every matching source line", () => {
  const result = run();
  const root = path.resolve(__dirname, "../..");
  const addons = path.join(root, "examples/addons");
  const paths = new Set(result.files.map(file => file.path));
  for (const entry of fs.readdirSync(addons, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifest = path.join(addons, entry.name, "addon.json");
    if (!fs.existsSync(manifest)) continue;
    const { ui } = JSON.parse(fs.readFileSync(manifest, "utf8"));
    if (!ui) continue;
    const directory = path.join(addons, entry.name);
    const bundleFile = path.join(directory, "bundle.json");
    const bundle = fs.existsSync(bundleFile) ? JSON.parse(fs.readFileSync(bundleFile, "utf8")) : {};
    const resolved = path
      .relative(root, path.resolve(directory, bundle[ui] || ui))
      .split(path.sep)
      .join("/");
    assert.ok(paths.has(resolved), `${entry.name}: ${ui} -> ${resolved}`);
  }
  const app = result.files.find(file => file.path === "public/js/core-platform.js");
  const source = fs.readFileSync(path.join(root, app.path), "utf8").split(/\r?\n/);
  const expected = source.flatMap((line, index) => (line.includes(".addEventListener(") ? [index + 1] : []));
  assert.ok(expected.length > 8, "fixture must exercise the former evidence truncation");
  assert.deepEqual(app.features.domEvent.lines, expected);
});
