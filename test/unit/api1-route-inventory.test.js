const test = require("node:test");
const assert = require("node:assert/strict");
const { entries, files } = require("../../scripts/audit-api1-routes");

test("API1 static route inventory covers core, admin, commerce and wallet declarations", () => {
  assert.ok(files.length >= 40, "inventory must scan the router directory");
  assert.ok(entries.length >= 350, "inventory unexpectedly lost many literal route declarations");
  for (const [file, method, path] of [
    ["routers/coreApi.js", "GET", "/v1/users"],
    ["routers/coreApi.js", "GET", "/openapi.json"],
    ["routers/commerce.js", "POST", "/checkout"],
    ["routers/wallet.js", "GET", "/transactions"],
    ["routers/coreAdmin.js", "GET", "/api-management"]
  ])
    assert.ok(
      entries.some(x => x.file === file && x.method === method && x.path === path),
      file + " " + path
    );
  assert.ok(entries.every(x => Number.isInteger(x.line) && x.line > 0));
});
