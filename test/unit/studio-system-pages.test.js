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
