"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const registry = require("../../services/mcp/requests"),
  catalog = require("../../services/mcp/catalog");
const user = { role: "admin" };
for (const [name, action] of Object.entries(require("../../services/mcp/reviews"))) {
  test(name + " is bound, requires opt-in and has no native executor", async () => {
    assert.equal(catalog.bundleTools.includes(name), false);
    assert.equal(action.apply, undefined);
    assert.match(action.route, /^\/admin\?tab=/);
    assert(action.schema.safeParse(action.sample).success);
    assert(!action.schema.safeParse({ ...action.sample, url: "https://example.invalid" }).success);
    assert.equal(
      await registry.resolve(user, { tool: name, parameters: { ...action.sample, shell: "ignored" } }),
      null
    );
  });
}
test("Cached review revisions, provider and release requests fail closed", async t => {
  const { tools } = require("../../services/mcp/observations");
  const resolve = tool => registry.resolve(user, { tool, parameters: registry.actions[tool].sample });
  t.mock.method(require("../../services/cache"), "rebuildGroups", () => [{ reload: true, entries: 0 }]);
  const first = await resolve("cache_refresh_request");
  assert.equal(first.preview.entries, 0);
  t.mock.method(tools.recovery_preview, "read", async () => ({
    latest: "0".repeat(16),
    tested: null,
    verified: false,
    resources: false,
    collections: null,
    documents: null,
    scope: "isolated"
  }));
  assert.equal(await resolve("recovery_drill_request"), null);
  t.mock.method(tools.vps_maintenance_preview, "read", async () => ({
    ref: "0".repeat(16),
    wouldDrainLast: true,
    otherReady: 0,
    reviewRequired: true,
    sourceStale: false
  }));
  assert.equal(await resolve("maintenance_request"), null);
  t.mock.method(require("../../services/mcp/evidence"), "production", async () => ({ runs: [{ status: "pending" }] }));
  assert.equal(await resolve("release_request"), null);
});
