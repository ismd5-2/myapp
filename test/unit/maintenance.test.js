const test = require("node:test");
const assert = require("node:assert/strict");

function load(configs) {
  globalThis.configs = Object.freeze({ ...configs });
  delete require.cache[require.resolve("../../middleware/maintenance")];
  return require("../../middleware/maintenance");
}

function response() {
  return {
    headers: {}, statusCode: null, error: null,
    set(key, value) { this.headers[key] = value; return this; },
    apiError(code, key) { this.statusCode = code; this.error = key; return this; }
  };
}

test("maintenance disabled passes through", () => {
  const mw = load({ maintenance: false }); let called = false;
  mw({ path: "/api/demo", method: "POST", accepts: () => "json", t: x => x }, response(), () => { called = true; });
  assert.equal(called, true);
});

test("maintenance blocks API with 503 and retry-after", () => {
  const mw = load({ maintenance: true, maintenance_retry_after: 120 }); const res = response();
  mw({ path: "/api/demo", method: "POST", accepts: () => "json", t: x => x }, res, () => {});
  assert.equal(res.statusCode, 503); assert.equal(res.error, "maintenance.message"); assert.equal(res.headers["Retry-After"], "120");
});

test("maintenance allows health and admins", () => {
  const mw = load({ maintenance: true });
  for (const req of [
    { path: "/api/system/health" },
    { path: "/api/admin/users" },
    { path: "/anything", user: { role: "admin" } }
  ]) {
    let called = false; mw({ method: "GET", accepts: () => "json", t:x=>x, ...req }, response(), () => { called = true; }); assert.equal(called, true);
  }
});
