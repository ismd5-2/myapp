"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const source = name => fs.readFileSync(`examples/addons/qr-studio/${name}`, "utf8");

test("QR Studio uses server pages of ten, same Metronic 80% observer and stale guards", () => {
  const ui = source("assets/qr-studio.js");
  assert.match(ui, /current\.set\("page", String\(page\)\)/);
  assert.match(ui, /current\.set\("limit", "10"\)/);
  assert.match(ui, /result\.items\.forEach\(appendItem\)/);
  assert.match(ui, /page \* 10 < result\.total/);
  assert.match(ui, /qrListInfinite = App\.infiniteTable\(\{/);
  assert.match(ui, /threshold: 0\.8/);
  assert.match(ui, /qrListGeneration/);
  assert.match(ui, /qrListInfinite\?\.destroy\(\)/);
  assert.match(ui, /await qrListInfinite\.check\(true\)/);
});

test("QR Studio backend retains validated pagination, per-owner filtering and deterministic tie order", () => {
  const service = source("services/qrStudio.js");
  const model = source("models/AddonQrCode.js");
  assert.match(service, /const filter = \{ owner \}/);
  assert.match(service, /Math\.min\(100, Number\.parseInt\(query\.limit, 10\) \|\| 24\)/);
  assert.match(service, /\.sort\(\{ updatedAt: -1, _id: -1 \}\)/);
  assert.match(service, /\.skip\(\(page - 1\) \* limit\)/);
  assert.match(service, /\.limit\(limit\)/);
  assert.match(model, /owner: 1, updatedAt: -1, _id: -1/);
  const addon = require("../../examples/addons/qr-studio/addon.json");
  assert.equal(addon.version, "1.5.0");
});
