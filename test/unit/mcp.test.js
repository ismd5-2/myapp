"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validRedirect } = require("../../services/mcp/management");
const { metadata } = require("../../services/mcp/oauth");
const { isClient, origin } = require("../../services/mcp/policy");
const catalog = require("../../services/mcp/catalog");
const monitor = require("../../services/apiMonitor");
const documents = require("../../services/databaseDocuments");
const explorer = require("../../services/databaseExplorer");
const models = require("../../models/Mcp");
const roles = admin => ({ role: "user", permissions: { admin } });

test("MCP only accepts exact redirect URIs and public client identifiers", () => {
  for (const url of ["https://app.example.invalid/callback", "http://127.0.0.1:8899/oauth", "http://[::1]:8080/cb"])
    assert.ok(validRedirect(url));
  for (const url of [
    "http://app.example.invalid/",
    "http://localhost:8100/",
    "http://127.0.0.1/cb",
    "https://app.example.invalid/cb?token=1",
    "https://app.example.invalid/cb#x",
    "https://example.invalid:443/callback",
    "https://user@example.invalid/cb",
    "https://*.example.invalid/",
    "https://example.invalid/a/../b",
    "file:///tmp/cb",
    "//host/path",
    "javascript:void(0)"
  ])
    assert.equal(validRedirect(url), false, url);
  assert.ok(isClient("mcpc_" + "x".repeat(43)));
  for (const id of [null, 123, ["mcpc_" + "x".repeat(43)], "qit_" + "x".repeat(43), "mcpc_" + "/".repeat(43)])
    assert.equal(isClient(id), false);
});
test("MCP checks the canonical site and advertises only pre-registered S256 clients", () => {
  const before = globalThis.configs;
  try {
    globalThis.configs = Object.freeze({ site_url: "http://app.example.invalid" });
    assert.throws(() => origin());
    globalThis.configs = Object.freeze({ site_url: "https://app.example.invalid" });
    const issuer = metadata(origin(), false);
    assert.deepEqual(issuer.code_challenge_methods_supported, ["S256"]);
    assert.deepEqual(issuer.token_endpoint_auth_methods_supported, ["none"]);
    assert.equal(issuer.registration_endpoint, undefined);
    assert.deepEqual(issuer.grant_types_supported, ["authorization_code", "refresh_token"]);
    assert.deepEqual(metadata(origin(), true).authorization_servers, ["https://app.example.invalid"]);
  } finally {
    globalThis.configs = before;
  }
});
test("MCP grants require a source permission and expose no generic tools", () => {
  assert.deepEqual(Object.keys(catalog.scopes).sort(), ["system_health", "task_status"]);
  for (const tool of Object.keys(catalog.scopes)) {
    for (const grants of [[], ["mcp.read", "system.read"], ["tasks.read"], ["mcp.write"]])
      assert.equal(catalog.permitted(roles(grants), tool), false);
    assert.equal(catalog.permitted(roles(["mcp.write", "system.read"]), tool), true);
  }
  assert.equal(catalog.permitted(roles(["mcp.write", "tasks.read"]), "system_health"), false);
  assert.equal(catalog.permitted({ role: "admin" }, "task_cancel"), false);
  assert.equal(catalog.permitted({ role: "admin" }, "constructor"), false);
});
test("MCP health fails closed for old and invalid observations without disclosing operational metadata", async t => {
  const service = require("../../services/health");
  const user = roles(["mcp.write", "system.read"]),
    registration = { tool: "system_health" };
  const when = new Date().toISOString();
  const read = delta => catalog.read(user, registration, {}, () => Date.parse(when) + delta);
  const mocked = t.mock.method(service, "ready", () => ({
    ready: true,
    timestamp: when,
    checks: { private: "internal" },
    release: { sha: "private" }
  }));
  assert.deepEqual(await read(0), { ready: true, stale: false, observedAt: when });
  for (const delta of [-1000, 30001])
    assert.deepEqual(await read(delta), { ready: false, stale: true, observedAt: when });
  mocked.mock.mockImplementation(() => ({ ready: true, timestamp: "invalid" }));
  assert.equal(await read(0), null);
});
test("MCP authorization records cannot be queried, edited or exported via the generic document service", () => {
  for (const model of Object.values(models)) {
    const collection = model.collection.name;
    assert.equal(explorer.privateCollection(collection), true);
    for (const write of [false, true])
      assert.throws(
        () => documents.safeCollection(collection, write),
        e => e.statusCode === 403
      );
  }
  assert.equal(explorer.privateCollection("other"), false);
  assert.ok(monitor.protectedRoute("/api/admin/core/mcp/clients/:id/revoke"));
});
