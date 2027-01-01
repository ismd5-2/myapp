"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const assets = require("../../services/adminBrowserAssets");
const permissions = require("../../services/permissionEngine");

test("every Dashboard asset is registered outside the public file root", () => {
  const files = fs
    .readdirSync(assets.directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(assets.directory, path.join(entry.parentPath, entry.name)))
    .sort();
  assert.deepEqual(files, Object.keys(assets.files).sort());
  const publicDirectory = path.resolve(assets.directory, "../public");
  const knownGrants = permissions.grants();
  for (const file of files) {
    assert.equal(fs.existsSync(path.join(publicDirectory, file)), false, file);
    const rule = assets.lookup(file);
    for (const grant of rule.grants || []) assert.ok(grant === "*" || knownGrants.includes(grant), file + ": " + grant);
  }
  assert.deepEqual(
    files.filter(file => assets.lookup(file).entry),
    ["css/admin-navigation.css", "js/admin-access.js"]
  );
  assert.equal(assets.lookup("js/admin.js.map"), null);
  assert.equal(assets.lookup("js/../js/admin.js"), null);
});

test("Shop uses only the public controller and provides no Admin Commerce messages", () => {
  const translations = require("../../services/frontendI18n");
  const publicController = fs.readFileSync(path.resolve(assets.directory, "../public/js/shop.js"), "utf8");
  assert.doesNotMatch(publicController, /\/api\/admin\/commerce|admin:commerce-changed|refund_reason|save_product/);
  assert.deepEqual(assets.lookup("js/admin/commerce.js").grants, ["commerce.read"]);
  assert.equal(assets.lookup("js/admin/commerce.js").entry, undefined);
  const keys = translations.select(["/js/shop.js"]);
  for (const key of ["shop.add_cart", "shop.checkout", "shop.fulfilled", "shop.refunded"])
    assert.ok(keys.includes(key), key);
  for (const key of ["shop.admin_title", "shop.save_product", "shop.refund_reason"])
    assert.ok(!keys.includes(key), key);
});

test("modular dictionaries keep lazy tab keys separate even after a full scan of the same source", () => {
  const { select } = require("../../services/frontendI18n");
  const js = "/api/admin/assets/js/";
  const pages = "frontend.layout_editor.add_page";
  assert.ok(select([js + "layout-editor.js"]).includes(pages));
  for (const [parent, child, key] of [
    ["layout-editor", "studio-pages", pages],
    ["admin/system", "admin/system-cron", "frontend.system.create_job"],
    ["core-platform", "core-platform-cache", "frontend.core_platform.no_expiry"]
  ]) {
    assert.ok(!select([js + parent + ".js"], [], [], true).includes(key), key);
    assert.ok(select([js + child + ".js"], [], [], true).includes(key), key);
  }
});
