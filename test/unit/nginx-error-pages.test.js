"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const directory = path.join(root, "deploy/error-pages");
const nginx = fs.readFileSync(path.join(root, "deploy/nginx-error-pages.conf.example"), "utf8");

for (const code of [502, 503, 504]) {
  test("EP1 " + code + ": offline standalone HTML, safe to serve without Node", () => {
    const html = fs.readFileSync(path.join(directory, code + ".html"), "utf8");
    assert.match(html, /<!doctype html>/i);
    assert.match(html, new RegExp('data-error-code="' + code + '"'));
    assert.match(html, /lang="vi"/);
    assert.match(html, /<svg\b/);
    assert.match(html, /<style>/);
    assert.match(html, /<script>/);
    assert.match(html, /data-i18n="title"/);
    assert.match(html, /data-i18n="description"/);
    assert.match(html, /aria-live="polite"/);
    assert.match(html, /@media\(max-width:700px\)/);
    assert.match(html, /prefers-color-scheme:dark/);
    assert.match(html, /location\.reload\(\)/);
    assert.match(html, /method:"HEAD"/);
    assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+(?:href|src)=|url\(https?:/i);
    assert.doesNotMatch(html, /http:\/\/127\.0\.0\.1|<iframe/i);
    assert.ok(Buffer.byteLength(html, "utf8") < 16_000);
  });
  test("EP1 " + code + ": internal exact-match Nginx fallback", () => {
    assert.match(nginx, new RegExp("error_page " + code + " /" + code + "\\.html;"));
    assert.match(
      nginx,
      new RegExp(
        "location = /" +
          code +
          "\\.html \\{[\\s\\S]*?internal;[\\s\\S]*?alias /www/wwwroot/quangit\\.pro/error-pages/" +
          code +
          "\\.html;"
      )
    );
  });
}

test("EP1: do not intercept application responses or expose direct fallback URLs", () => {
  assert.doesNotMatch(nginx, /^\s*proxy_intercept_errors\s+on;/m);
  assert.match(nginx, /Do not switch on proxy_intercept_errors globally/);
  assert.match(nginx, /Cache-Control "no-store, max-age=0"/);
});
