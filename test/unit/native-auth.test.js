const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const i18n = require("../../services/i18n");
const response = require("../../middleware/response");
const maintenance = require("../../services/maintenancePolicy");

test("API error adds a stable known key while preserving localized envelope and null success", async () => {
  const app = express();
  app.use((req, res, next) => {
    req.lang = req.get("accept-language") === "en" ? "en" : "vi";
    req.t = key => i18n.translate(req.lang, key);
    next();
  }, response);
  app.get("/known", (req, res) => res.apiError(403, "csrf_error"));
  app.get("/unknown", (req, res) => res.apiError(400, "fixture raw text"));
  app.get("/success", (req, res) => res.apiSuccess(null));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  try {
    const base = "http://127.0.0.1:" + server.address().port;
    const notices = [];
    for (const lang of ["vi", "en"]) {
      const result = await fetch(base + "/known", { headers: { "accept-language": lang } });
      const body = await result.json();
      assert.equal(result.status, 403);
      assert.deepEqual(Object.keys(body).sort(), ["status", "code", "message", "messageKey", "data"].sort());
      assert.equal(body.messageKey, "csrf_error");
      assert.equal(body.status, false);
      assert.equal(body.code, 403);
      assert.equal(body.data, null);
      notices.push(body.message);
    }
    assert.notEqual(notices[0], notices[1]);
    assert.equal((await (await fetch(base + "/unknown")).json()).messageKey, null);
    assert.deepEqual(await (await fetch(base + "/success")).json(), {
      status: true,
      code: 200,
      message: i18n.translate("vi", "common.success"),
      data: null
    });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("native maintenance entry and browser challenge keep a narrow auth lane", () => {
  const previous = globalThis.configs;
  globalThis.configs = Object.freeze({ maintenance: true });
  try {
    const request = (path, method = "GET", cookies = {}, query = {}) => ({ path, method, cookies, query });
    assert.equal(maintenance.bypass(request("/api/auth/native/admin-entry", "POST")), true);
    assert.equal(maintenance.bypass(request("/api/auth/native/admin-entry")), false);
    assert.equal(maintenance.bypass(request("/api/auth/register", "POST", { maintenance_admin: "1" })), false);
    assert.equal(maintenance.bypass(request("/api/admin/users", "GET", { maintenance_admin: "1" })), false);
    assert.equal(maintenance.bypass(request("/auth/native-captcha", "GET", {}, { admin: "1" })), true);
    assert.equal(
      maintenance.bypass(request("/api/auth/native/captcha/info", "POST", { maintenance_admin: "1" })),
      true
    );
    assert.equal(maintenance.bypass(request("/api/auth/native/captcha/info", "POST")), false);
  } finally {
    globalThis.configs = previous;
  }
});
