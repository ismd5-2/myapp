const test = require("node:test");
const assert = require("node:assert/strict");
const layout = require("../../services/siteLayout");
const pages = require("../../services/systemPageAppearance");
const view = require("../../services/view");
test("system page drafts migrate old appearances and sanitize active content", () => {
  const draft = layout.defaults();
  delete draft.systemPages;
  assert.equal(Object.keys(layout.normalize(draft).systemPages).length, 7);
  draft.systemPages = pages.defaults();
  draft.systemPages.login.enabled = true;
  draft.systemPages.login.content.vi =
    '<p>Hello</p><script>alert(1)</script><form><input></form><img src=x onerror="alert(1)">';
  const result = layout.normalize(draft);
  assert.match(result.systemPages.login.content.vi, /Hello/);
  assert.doesNotMatch(result.systemPages.login.content.vi, /script|form|input|onerror/);
  draft.systemPages.login.accent = "red;display:none";
  assert.throws(() => layout.normalize(draft));
  assert.throws(() => pages.normalize({ unknown: {} }, layout.cleanHtml));
});
test("each real Auth and maintenance template renders safe localized presentation and keeps forms", async () => {
  const draft = layout.defaults();
  for (const key of pages.KEYS) {
    const item = draft.systemPages[key];
    item.enabled = true;
    item.title = { vi: "<Title>", en: "English title" };
    item.content = { vi: "<p>Vietnamese content</p>", en: "<p>English content</p>" };
    const name =
      key === "reset"
        ? "auth/password-reset"
        : Object.keys(pages.templates).find(name => pages.templates[name] === key);
    const data = view.commonData(
      { lang: "vi", t: k => k },
      { systemPagePreview: draft, mode: key === "reset" ? "reset" : "forgot", token: "", verificationSent: false }
    );
    const html = await view.renderPage(name, data);
    assert.match(html, /&lt;Title&gt;/, key);
    assert.match(html, /Vietnamese content/, key);
    assert.match(html, /auth-system.css/, key);
    if (["login", "forgot", "register"].includes(key)) assert.match(html, /<form/, key);
    assert.doesNotMatch(html, /appearance.css|appearance.js/, key);
  }
});
test("unavailable publication store and corrupt settings retain built-in authentication", async () => {
  const previous = layout.publicProject;
  try {
    layout.publicProject = async () => {
      throw new Error("offline");
    };
    assert.equal((await pages.presentation("auth/login", {})).systemPage.enabled, false);
    layout.publicProject = async () => ({ systemPages: { login: { enabled: true, accent: "invalid" } } });
    assert.equal((await pages.presentation("auth/login", {})).systemPage.enabled, false);
    assert.deepEqual(await pages.presentation("users/content", { protected: true }), { protected: true });
  } finally {
    layout.publicProject = previous;
  }
});
test("Admin scoped dictionary includes the new Studio labels", () => {
  const keys = require("../../services/frontendI18n").select(["/js/admin.js"]);
  assert.ok(keys.includes("system_studio.tab"));
  assert.ok(keys.includes("system_studio.login"));
  assert.ok(keys.includes("system_studio.content"));
  assert.ok(keys.includes("system_studio.errors_help"));
});

test("full Auth templates preserve native forms, scope code and escape closing tags", async () => {
  const draft = layout.defaults();
  const item = draft.systemPages.login;
  Object.assign(item, {
    enabled: true,
    mode: "full",
    html: '<main id="custom-layout"><h1>{{siteName}}</h1>{{authForm}}</main>',
    css: "#custom-layout { padding: 20px; }",
    js: 'window.deepProof = "</script>";'
  });
  const normalized = layout.normalize(draft);
  await pages.validateCode(normalized.systemPages);
  const data = view.commonData({ lang: "en", t: k => k, cspNonce: "fixture-nonce" }, { systemPagePreview: normalized });
  const html = await view.renderPage("auth/login", data);
  assert.match(html, /id="custom-layout"/);
  assert.match(html, /id="kt_sign_in_form"/);
  assert.equal((html.match(/id="kt_sign_in_form"/g) || []).length, 1);
  assert.match(html, /data-system-page-css/);
  assert.match(html, /data-system-page-script nonce="fixture-nonce"/);
  assert.match(html, /deepProof/);
  assert.doesNotMatch(html, /deepProof = "<\/script>"/);
  assert.equal(pages.codeChanged(normalized.systemPages, pages.defaults()), true);
  const disabled = structuredClone(normalized.systemPages);
  disabled.login.enabled = false;
  assert.equal(pages.codeChanged(normalized.systemPages, disabled), true);
  assert.throws(() => pages.normalize({ login: { ...item, html: "<main>No form</main>" } }, layout.cleanHtml));
  assert.throws(() => pages.normalize({ login: { ...item, html: "{{authForm}}{{authContent}}" } }, layout.cleanHtml));
  await assert.rejects(pages.validateCode({ login: { ...item, js: "const =" } }));
  const maintenance = { ...pages.defaults().maintenance, mode: "full", html: "<main>Custom maintenance</main>" };
  assert.equal(pages.normalize({ maintenance }, layout.cleanHtml).maintenance.html, maintenance.html);
});
test("maintenance keeps HTTP 503, retry header and translated responsive template", async t => {
  const previous = globalThis.configs;
  globalThis.configs = { maintenance: true, maintenance_retry_after: 180 };
  const app = require("express")();
  app.use(require("../../middleware/securityHeaders"));
  app.use(require("../../middleware/i18n"));
  app.use(require("../../middleware/response"));
  app.use(require("../../middleware/maintenance"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  t.after(async () => {
    globalThis.configs = previous;
    await new Promise(resolve => server.close(resolve));
  });
  const response = await fetch("http://127.0.0.1:" + server.address().port + "/", {
    headers: { accept: "text/html", "accept-language": "en" }
  });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "180");
  const html = await response.text();
  assert.match(html, /maintenance-scene/);
  assert.match(html, /data-maintenance-retry/);
  assert.match(html, /back soon/);
  assert.match(html, /noindex,nofollow/);
});
