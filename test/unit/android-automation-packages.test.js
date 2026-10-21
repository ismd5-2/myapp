"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPackage, importPackage } = require("../../services/androidAutomationPackages");
const workflow = {
  formatVersion: 1,
  id: "demo_package",
  title: "Demo",
  scopes: ["ui.read"],
  steps: [{ type: "sleep", ms: 100 }]
};
test("S6 packages round-trip through the authoritative S2 validator", () => {
  const pack = createPackage(workflow, { tags: ["example"] });
  assert.deepEqual(importPackage(JSON.stringify(pack)), pack);
});
test("S6 rejects tampered content, unexpected fields and invalid tags", () => {
  const pack = createPackage(workflow);
  assert.throws(
    () => importPackage({ ...pack, workflow: { ...workflow, title: "Changed" } }),
    /ANDROID_PACKAGE_INVALID/
  );
  assert.throws(() => importPackage({ ...pack, grant: "admin" }), /ANDROID_PACKAGE_INVALID/);
  assert.throws(() => createPackage(workflow, { tags: ["../admin"] }), /ANDROID_PACKAGE_INVALID/);
});
test("S6 packages never execute scripts and reject malformed payloads", () => {
  assert.throws(() => importPackage("{broken"), /ANDROID_PACKAGE_INVALID/);
  assert.throws(() => importPackage("x".repeat(256 * 1024 + 1)), /ANDROID_PACKAGE_INVALID/);
});
