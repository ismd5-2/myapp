"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const AppError = require("../../services/appError");
const root = path.resolve(__dirname, "../..");
const variants = {
  400: ["split", "fa-file-circle-exclamation"],
  401: ["center", "fa-key"],
  403: ["shield", "fa-shield-halved"],
  404: ["orbit", "fa-compass"],
  429: ["clock", "fa-clock"],
  500: ["server", "fa-server"]
};

test("EP2 has six distinct Metronic templates and custom illustrations", () => {
  const css = fs.readFileSync(path.join(root, "public/css/http-error-pages.css"), "utf8");
  const artworks = new Set();
  for (const [code, variant] of Object.entries(variants)) {
    const ejs = fs.readFileSync(path.join(root, "views/themes/default/error/" + code + ".ejs"), "utf8");
    assert.match(ejs, /<!doctype html>/i);
    assert.match(ejs, /card card-flush ep-card/);
    assert.ok(ejs.includes("ep-" + code + " error-" + variant[0]));
    assert.ok(ejs.includes(variant[1]));
    assert.match(ejs, /<svg viewBox="0 0 360 280"/);
    assert.match(ejs, /<h1 class="ep-title"/);
    assert.match(ejs, /css\/http-error-pages\.css/);
    assert.match(ejs, /data-bs-theme/);
    assert.match(ejs, /meta name="robots" content="noindex,nofollow"/);
    assert.doesNotMatch(ejs, /error\.stack|<%- error/i);
    const svg = ejs.match(/<svg viewBox="0 0 360 280".*?<\/svg>/s)?.[0];
    assert.ok(svg);
    assert.ok(!artworks.has(svg), code + " illustration is repeated");
    artworks.add(svg);
    assert.ok(css.includes(".ep-" + code));
  }
  assert.equal(artworks.size, 6);
  assert.match(css, /max-width:700px/);
  assert.match(css, /data-bs-theme=dark/);
});

test("EP2 retains VI/EN HTTP, JSON API and AJAX contracts", async t => {
  const old = globalThis.configs;
  globalThis.configs = { setup_completed: true, analytics_enabled: false, app_name: "QuangIT" };
  const app = express();
  app.use(require("../../middleware/securityHeaders"));
  app.use(require("../../middleware/i18n"));
  app.use(require("../../middleware/response"));
  app.get("/ep2/:code", (req, res, next) => next(new AppError(Number(req.params.code), "errors.internal")));
  app.get("/api/ep2/:code", (req, res, next) => next(new AppError(Number(req.params.code), "errors.internal")));
  app.use(require("../../middleware/errorHandler"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    globalThis.configs = old;
  });
  const url = "http://127.0.0.1:" + server.address().port;
  for (const lang of ["vi", "en"]) {
    for (const [code, variant] of Object.entries(variants)) {
      const response = await fetch(url + "/ep2/" + code, { headers: { "accept-language": lang } });
      const html = await response.text();
      assert.equal(response.status, Number(code));
      assert.match(response.headers.get("content-type"), /^text\/html/);
      assert.match(response.headers.get("cache-control"), /no-store/);
      assert.match(response.headers.get("content-security-policy"), /default-src/i);
      assert.ok(html.includes("ep-" + code + " error-" + variant[0]));
      assert.ok(html.includes('lang="' + lang + '"'));
      assert.match(html, /<h1 class="ep-title"/);
      assert.doesNotMatch(html, /http_error\.[a-z0-9]+\.(title|description)/);
      assert.doesNotMatch(html, /secret-error-details/);
    }
    const ajax = await fetch(url + "/ep2/403", {
      headers: { "accept-language": lang, "X-Requested-Page": "ajax" }
    });
    assert.equal(ajax.status, 403);
    assert.equal(ajax.headers.get("x-app-page-mode"), "native");
    assert.match(ajax.headers.get("content-type"), /^text\/html/);
    const api = await fetch(url + "/api/ep2/403", { headers: { "accept-language": lang } });
    assert.equal(api.status, 403);
    assert.match(api.headers.get("content-type"), /application\/json/);
    assert.equal((await api.json()).code, 403);
  }
});
