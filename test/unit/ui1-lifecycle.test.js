"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("UI1 registry is loaded once after App and before feature script bundles", () => {
  const layout = read("views/themes/default/container.ejs");
  const nav = read("public/js/scripts.js");
  assert.ok(layout.indexOf("/js/scripts.js?v=") < layout.indexOf("/js/ui-components.js?v="));
  assert.ok(layout.indexOf("/js/ui-components.js?v=") < layout.indexOf("/js/mobile-shell.js?v="));
  assert.match(nav, /"\/js\/ui-components\.js",/);
  assert.match(nav, /window\.App\.ui\?\.mount\(target\)/);
});

test("UI1 registry reuses AJAX events and has no parallel navigation or backend transport", () => {
  const src = read("public/js/ui-components.js");
  assert.match(src, /App\.ui = Object\.freeze/);
  assert.match(src, /"app:page-unloading"/);
  assert.match(src, /"app:page-loaded"/);
  assert.match(src, /"app:resume"/);
  assert.match(src, /AbortController/);
  assert.match(src, /App\.request\(url,/);
  assert.match(src, /controller\.abort\(\)/);
  assert.doesNotMatch(src, /history\.(pushState|replaceState)|location\.assign|window\.fetch\(/);
});

test("UI1 lazy asset lookup is limited to declared Metronic paths", () => {
  const src = read("public/js/ui-components.js");
  assert.match(src, /Object\.hasOwn\(assetCatalog, name\)/);
  assert.match(src, /plugins\/custom\/datatables\/datatables\.bundle\.js/);
  assert.match(src, /plugins\/custom\/fullcalendar\/fullcalendar\.bundle\.js/);
  assert.match(src, /assets\.delete\(name\)/);
  assert.match(src, /UI asset timeout/);
  assert.doesNotMatch(src, /eval\(|innerHTML|new Function\(/);
});

test("UI1 Admin avoids stale toast or DOM mutations after navigation", () => {
  const src = read("admin-assets/js/admin.js");
  assert.match(src, /const isStaleRequest = error => disposed/);
  assert.match(src, /if \(disposed \|\| !root\.isConnected\) return;/);
  assert.match(src, /if \(!isStaleRequest\(error\)\) note/);
});
