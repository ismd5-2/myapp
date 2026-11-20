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
