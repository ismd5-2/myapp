"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const cookie = require("../../services/cookieConsent");
const analytics = require("../../middleware/analytics");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const theme = "views/themes/default";

test("analytics requires an explicit, versioned opt-in", () => {
  const req = value => ({ cookies: value === null ? {} : { qit_cookie_consent: value }, headers: { cookie: "" } });
  assert.equal(cookie.analyticsAllowed(req(null)), false);
  assert.equal(cookie.analyticsAllowed(req("v1_necessary")), false);
  assert.equal(cookie.analyticsAllowed(req("unknown")), false);
  assert.equal(cookie.analyticsAllowed(req("v1_analytics")), true);
  assert.equal(cookie.analyticsAllowed({ headers: { cookie: "unrelated=ok; qit_cookie_consent=v1_analytics" } }), true);
  assert.equal(
    analytics.shouldTrack({ method: "GET", path: "/", headers: { cookie: "" }, get: () => "Mozilla/5.0" }),
    false
  );
});

test("revocation clears only analytics identifiers, never authentication cookies", () => {
  const removed = [];
  const res = { clearCookie: (name, options) => removed.push({ name, options }) };
  cookie.clearAnalyticsCookies(
    {
      cookies: {
        qit_cookie_consent: "v1_necessary",
        visitor_id: "old-id",
        session_id: "old-session",
        auth_token: "keep"
      },
      headers: { cookie: "" }
    },
    res
  );
  assert.deepEqual(
    removed.map(item => item.name),
    ["visitor_id", "session_id"]
  );
  assert.ok(removed.every(item => item.options.path === "/" && item.options.httpOnly === true));
  removed.length = 0;
  cookie.clearAnalyticsCookies(
    {
      cookies: { qit_cookie_consent: "v1_analytics", visitor_id: "old-id" },
      headers: { cookie: "" }
    },
    res
  );
  assert.equal(removed.length, 0);
});

for (const lang of ["vi", "en"]) {
  test("cookie panel and JavaScript-disabled screen render accessibly in " + lang, async () => {
    const locals = { lang, i18n: { language: lang } };
    const panel = await ejs.renderFile(path.join(root, theme, "shared/cookie-consent.ejs"), locals);
    const nojs = await ejs.renderFile(path.join(root, theme, "shared/javascript-required.ejs"), locals);
    assert.match(panel, /id="app-cookie-consent"[^>]+role="dialog"/);
    assert.match(panel, /data-cookie-action="necessary"/);
    assert.match(panel, /data-cookie-action="accept"/);
    assert.match(panel, /data-cookie-action="save"/);
    assert.match(panel, /data-cookie-analytics/);
    assert.match(nojs, /<noscript>/);
    assert.match(nojs, /<main class="app-nojs-screen" role="main">/);
    assert.match(nojs, /href=""/);
    assert.match(nojs, lang === "vi" ? /Vui lòng bật JavaScript/ : /Please enable JavaScript/);
  });
}

test("all interactive site entrypoints mount the same cookie and no-JavaScript UI", () => {
  for (const template of ["container.ejs", "auth/login.ejs", "auth/regsiter.ejs", "auth/password-reset.ejs"]) {
    const source = read(theme + "/" + template);
    assert.match(source, /javascript-required/);
    assert.match(source, /shared\/consent-assets.*placement: "head"/);
    assert.match(source, /shared\/cookie-consent/);
    assert.match(source, /shared\/consent-assets.*placement: "footer"/);
  }
  const assets = read(theme + "/shared/consent-assets.ejs");
  assert.match(assets, /cookie-consent\.css/);
  assert.match(assets, /cookie-consent\.js/);
  assert.match(assets, /<noscript><link href="\/css\/javascript-required\.css/);
  assert.match(read(theme + "/footer/legal-links.ejs"), /data-cookie-settings/);
  assert.match(read("public/js/cookie-consent.js"), /app:cookie-preference/);
});
