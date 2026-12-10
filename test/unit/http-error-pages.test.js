"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const AppError = require("../../services/appError");

test("page errors render localized status-specific HTML and API errors remain JSON", async t => {
  const old = globalThis.configs;
  globalThis.configs = { setup_completed: true, analytics_enabled: false, app_name: "QuangIT" };
  const app = express();
  app.use(require("../../middleware/securityHeaders"));
  app.use(require("../../middleware/i18n"));
  app.use(require("../../middleware/response"));
  app.get("/errors/:status", (req, res, next) => next(new AppError(Number(req.params.status), "errors.internal")));
  app.get("/api/errors/:status", (req, res, next) => next(new AppError(Number(req.params.status), "errors.internal")));
  app.get("/api/failure/:role", (req, res, next) => {
    res.locals.adminErrorDetails = req.params.role === "admitted-admin";
    req.id = "test-request";
    const error = new Error("mongodb://user:password@secret");
    error.name = "MongoServerSelectionError";
    next(error);
  });
  app.use(require("../../middleware/errorHandler"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    globalThis.configs = old;
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  for (const lang of ["vi", "en"]) {
    for (const code of [
      400, 401, 403, 404, 405, 408, 409, 410, 413, 415, 422, 429, 500, 501, 502, 503, 504, 418, 599
    ]) {
      const res = await fetch(`${base}/errors/${code}`, { headers: { "accept-language": lang } });
      const html = await res.text();
      assert.equal(res.status, code);
      assert.match(res.headers.get("content-type"), /^text\/html/);
      assert.match(html, /card card-flush/);
      if (code !== 404) assert.match(html, new RegExp(`>${code}</span>`));
      assert.doesNotMatch(html, /http_error\.[a-z0-9]+\.(title|description)/);
    }
  }
  const denied = await fetch(`${base}/api/errors/403`);
  assert.equal(denied.status, 403);
  assert.match(denied.headers.get("content-type"), /application\/json/);
  assert.equal((await denied.json()).code, 403);
  const request = role =>
    fetch(`${base}/api/failure/${role}`, { headers: { "accept-language": "vi", cookie: "lang=vi" } });
  const publicError = await (await request("public")).json();
  assert.equal(publicError.message, "Có lỗi xảy ra khi xử lý yêu cầu của bạn, vui lòng thử lại sau.");
  assert.equal(publicError.requestId, undefined);
  const adminError = await (await request("admitted-admin")).json();
  assert.equal(adminError.code, 500);
  assert.equal(adminError.messageKey, "errors.admin_database_unavailable");
  assert.equal(adminError.requestId, "test-request");
  assert.doesNotMatch(JSON.stringify(adminError), /password|mongodb:\/\//);
});
