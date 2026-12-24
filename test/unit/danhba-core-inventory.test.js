"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { classifyText, summarize, REQUIRED_CORE } = require("../../scripts/danhba-core-inventory");

test("inventory detects addon and wallet integration points without mutating source", () => {
  const source = [
    'app.use("/api/addons", addons.api);',
    'const wallet = require("./wallet");',
    'const model = WalletDeposit;',
    'app.use("/api/admin/core", coreAdmin);'
  ].join("\n");
  const result = classifyText(source);
  assert.deepEqual(result.addons, [1]);
  assert.deepEqual(result.wallet, [2, 3]);
});

test("required Core/Admin protection list contains login, admin and backup", () => {
  for (const file of [
    "routers/admin.js",
    "routers/coreAdmin.js",
    "services/backup.js",
    "models/User.js",
    "middleware/auth.js"
  ]) {
    assert.ok(REQUIRED_CORE.includes(file), file + " must be protected");
  }
});

test("summary reports incomplete protected Core instead of certifying removal", () => {
  const summary = summarize({
    scannedFiles: 3,
    categories: {
      addons: [{ file: "app.js", lines: [3], entryPoint: true }],
      wallet: []
    },
    requiredCore: [{ file: "models/User.js", present: false }]
  });
  assert.match(summary, /MISSING PROTECTED CORE/);
  assert.match(summary, /No changes made/);
});
