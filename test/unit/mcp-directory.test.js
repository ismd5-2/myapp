"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { directory } = require("../../services/mcp/directory");
const catalog = require("../../services/mcp/catalog");
const oauth = require("../../services/mcp/oauth");
const user = { role: "admin" };
test("MCP directory accounts for all OAuth scopes, keeps special operations out of read profiles", () => {
  const { entries, profiles } = directory(user);
  const supported = oauth.metadata("https://app.example.invalid", true).scopes_supported;
  assert.deepEqual(entries.map(e => e.scope).sort(), [...supported].sort());
  assert.equal(new Set(supported).size, supported.length);
  for (const e of entries) {
    assert(e.required.includes("mcp.write"));
    assert(e.required.length > 1);
    if (e.risk === "R2" || e.kind === "mika") assert(!catalog.bundleTools.includes(e.name));
  }
  assert(entries.find(e => e.name === "docker_diagnostics").required.includes("role=admin"));
  for (const name of Object.values(profiles).flat()) assert(catalog.bundleTools.includes(name));
  assert.deepEqual(directory({ role: "user" }).profiles, {});
  assert.deepEqual(catalog.names({ tool: "system_health" }), ["system_health"]);
  assert.equal(catalog.bundleAllowed(user, { tool: "bundle", tools: ["mika_task_status"], durationHours: 8 }), false);
});
