"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { decorate } = require("../../services/standaloneCookieUi");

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
    assert.match(output, /<noscript>/);
    assert.match(output, /id="app-nojs-title"/);
    assert.match(output, /id="app-cookie-consent"/);
    assert.match(output, /data-cookie-action="necessary"/);
    assert.match(output, /data-cookie-action="accept"/);
    assert.match(output, /data-cookie-settings/);
    assert.match(output, /id="profile-content">Existing installed profile content/);
    assert.match(output, /src="\/js\/home.js"/);
    assert.match(output, /<meta name="app-layout" content="standalone">/);
    assert.match(output, lang === "vi" ? /Cài đặt cookie/ : /Cookie settings/);
    assert.equal((output.match(/id="app-cookie-consent"/g) || []).length, 1);
    assert.equal((output.match(/data-cookie-settings/g) || []).length, 1);
    assert.equal(await decorate(output, { lang }), output, "decoration is idempotent");
  });
}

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
