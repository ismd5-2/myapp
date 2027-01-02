"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { decorate } = require("../../services/standaloneCookieUi");
const frontendI18n = require("../../services/frontendI18n");
const i18n = require("../../services/i18n");

const root = path.resolve(__dirname, "../..");
const read = filename => fs.readFileSync(path.join(root, filename), "utf8");
const example = `<!doctype html>
<html lang="vi">
<head><title>Native Profile</title><meta name="app-layout" content="standalone"></head>
<body class="profile-public">
<main id="profile-content">Existing installed profile content</main>
<footer><nav class="footer-legal-links"><a href="/privacy">Privacy</a></nav></footer>
<script src="/js/home.js"></script>
</body>
</html>`;

for (const lang of ["vi", "en"]) {
  test("installed standalone homepage receives reusable cookie and no-JavaScript controls in " + lang, async () => {
    const output = await decorate(example, { lang });
    assert.match(output, /<link href="\/css\/cookie-consent\.css\?v=[\w-]+" rel="stylesheet"/);
    assert.match(output, /<script src="\/js\/cookie-consent\.js\?v=[\w-]+" defer><\/script>/);
    assert.match(output, /<script src="\/js\/i18n\.js\?v=4"><\/script>/);
    assert.match(output, /<noscript>/);
    assert.match(output, /id="app-nojs-title"/);
    assert.doesNotMatch(output, /id="app-cookie-consent"|data-cookie-action/);
    assert.match(output, /<span data-nosnippet><a [^>]+data-cookie-settings/);
    assert.match(output, /id="profile-content">Existing installed profile content/);
    assert.match(output, /src="\/js\/home.js"/);
    assert.match(output, /<meta name="app-layout" content="standalone">/);
    assert.match(output, lang === "vi" ? /Cài đặt cookie/ : /Cookie settings/);
    assert.equal((output.match(/data-cookie-settings/g) || []).length, 1);
    assert.equal(await decorate(output, { lang }), output, "decoration is idempotent");

    const html = frontendI18n.finalize(output, { lang, originalUrl: "/" });
    const scope = html.match(/translations\.js\?scope=([\w.-]+)/)[1];
    assert.ok(html.indexOf("translations.js") < html.indexOf("/js/i18n.js"));
    const bundle = await frontendI18n.refresh({ lang, query: { scope } });
    const key = "frontend.cookie_consent.title";
    assert.equal(bundle.messages[key], i18n.translate(lang, key));
    assert.ok(!output.includes(bundle.messages[key]));
  });
}

test("standalone pages identify full admins even when the update socket is anonymous", async () => {
  for (const role of ["admin", "user"]) {
    const systemData = { loggedin: true, canAdmin: true, dataUser: { role } };
    const html = await decorate(example, { systemData });
    assert.equal(html.includes('data-app-full-admin="true"'), role === "admin");
    assert.match(html, /data-qit-standalone-update/);
  }
});

test("native documents with the i18n runtime keep a single copy", async () => {
  const input = example.replace("</head>", '<script src="/js/i18n.js"></script></head>');
  const output = await decorate(input);
  assert.equal((output.match(/\/js\/i18n\.js/g) || []).length, 1);
});

test("fragment and partial native output remain unchanged", async () => {
  for (const input of [
    "",
    "plain text",
    '<div class="fragment">Partial</div>',
    "<html><main>Missing head/body</main></html>"
  ]) {
    assert.equal(await decorate(input, { lang: "vi" }), input);
  }
});

test("native document dispatcher applies shared decorator to already installed package renderers", () => {
  const source = read("services/addons/native.js");
  assert.match(source, /await require\("\.\.\/standaloneCookieUi"\)\.decorate\(rendered, data\)/);
  assert.match(source, /navigation\.sendHtml\(req, res, html, \{ layout: "standalone" \}\);/);
  assert.match(read("examples/addons/personal-profile/views/public.ejs"), /footer-legal-links/);
});

test("standalone analytics only attaches one eligible server visit without exporting identity", async () => {
  const visitId = "0123456789abcdef01234567";
  const render = (enabled, id, html = example) =>
    decorate(html, {
      systemData: { analytics: { enabled, visitId: id, visitorId: "private-browser", sessionId: "private-session" } }
    });
  for (const html of [
    await render(false, visitId),
    await render(true, ""),
    await render(true, visitId + '"><script>'),
    await render(true, visitId, example.replace("</head>", '<script src="/js/scripts.js?v=1"></script></head>'))
  ]) {
    assert.doesNotMatch(html, /data-qit-standalone-visit|private-browser|private-session/);
    if (html.includes("/js/scripts.js")) assert.doesNotMatch(html, /socket\.io\/socket\.io/);
    else {
      assert.match(html, /data-qit-standalone-update/);
      assert.equal((html.match(/socket\.io\/socket\.io/g) || []).length, 1);
    }
  }
  const allowed = await render(true, visitId);
  assert.match(allowed, /data-qit-standalone-visit="0123456789abcdef01234567"/);
  assert.doesNotMatch(allowed, /private-browser|private-session/);
  assert.equal((allowed.match(/socket\.io\/socket\.io/g) || []).length, 1);
  assert.equal(await render(true, visitId, allowed), allowed);
});
