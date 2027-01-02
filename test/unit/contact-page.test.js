"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const layout = require("../../services/siteLayout");
const appearance = require("../../services/appearance");
const preview = require("../../services/studioPreview");

test("Contact defaults use the assets shipped beside the view in private staging", () => {
  const read = extension => fs.readFileSync("views/themes/default/contact/page." + extension, "utf8");
  const draft = layout.defaults().contact;
  const template = read("html");
  for (const lang of ["vi", "en"]) {
    const labels = require("../../locales/" + lang + ".json").contact_page;
    const html = template.replace(/\[\[(\w+)\]\]/g, (_, key) => {
      assert.equal(typeof labels[key], "string", lang + "." + key);
      return labels[key];
    });
    assert.equal(draft[lang], html);
  }
  for (const extension of ["css", "js"]) assert.equal(draft[extension], read(extension));
});

test("Contact works on existing sites, localizes support links and uses only the public email", () => {
  const old = layout.defaults();
  delete old.contact;
  const project = layout.normalize(old);
  assert.equal(project.contact.enabled, false);
  const guest = appearance.contact({}, { lang: "vi", contactEmail: "help+site@example.invalid" });
  assert.match(guest.html, />Liên hệ<\/h1>/);
  assert.match(guest.html, /href="mailto:help%2Bsite@example.invalid"/);
  assert.match(guest.html, /href="\/support\/access\?mode=new"/);
  assert.match(guest.html, /href="\/support\/access\?mode=existing"/);
  const member = appearance.contact(project, { user: {}, lang: "en" });
  assert.match(member.html, />Contact us<\/h1>/);
  assert.match(member.html, /href="\/support\/tickets\/new"/);
  assert.match(member.html, /href="\/support\/tickets"/);
  assert.doesNotMatch(member.html, /mailto:|\[\[|\{\{/);
  assert.match(member.html, /data-email=""/);
});

test("Contact changes, including activation alone, always require code access and enter the review and merge", () => {
  const context = { window: {}, structuredClone };
  for (const file of ["layout-studio-pro", "studio-conflicts"])
    vm.runInNewContext(fs.readFileSync("admin-assets/js/" + file + ".js", "utf8"), context);
  const base = layout.normalize(layout.defaults());
  const legacy = { ...base };
  delete legacy.contact;
  assert.equal(appearance.codeChanged(base, legacy), false);
  for (const field of ["enabled", "vi", "en", "css", "js"]) {
    const next = structuredClone(base);
    next.contact[field] = field === "enabled" ? true : "new";
    assert.equal(appearance.codeChanged(next, base), true);
    assert.equal(appearance.codeChanged(base, next), true);
    const changes = context.window.LayoutStudioProfessional.compareDrafts(base, next);
    assert.equal(changes.length, 1);
    assert.equal(changes[0].path, "contact." + field);
    const merge = context.window.StudioConflicts;
    assert.deepEqual(merge.combine(base, merge.plan(base, next, base), {}).contact, next.contact);
  }
});

test("Contact validates structure, bytes, server tags and CSS/JS before publishing", async () => {
  const draft = layout.defaults();
  for (const invalid of [
    null,
    [],
    { enabled: true },
    { ...draft.contact, en: 3 },
    { ...draft.contact, vi: "<%=title%>" },
    { ...draft.contact, x: 1 }
  ])
    assert.throws(() => layout.normalize({ ...draft, contact: invalid }), { statusCode: 400 });
  assert.throws(() => layout.normalize({ ...draft, contact: { ...draft.contact, vi: "á".repeat(8388609) } }), {
    statusCode: 413
  });
  draft.contact.enabled = true;
  await layout.checkedPublication(draft);
  for (const [key, value] of [
    ["js", "const = )"],
    ["css", "a {"]
  ]) {
    await assert.rejects(layout.checkedPublication({ ...draft, contact: { ...draft.contact, [key]: value } }), {
      statusCode: 400
    });
  }
});

test("Contact preview isolates scripts, uses a simulated identity and respects disabled and empty translations", async () => {
  const draft = layout.normalize(layout.defaults());
  const options = { draft, slot: "contact", lang: "en", viewer: "member", theme: "dark" };
  Object.assign(draft.contact, {
    enabled: true,
    vi: " ",
    en: '<h1 onclick="custom()">{{userName}}</h1><script>custom()</script>',
    css: 'p::after{content:"</style>"}',
    js: 'window.probe="</script>"'
  });
  const safe = await preview.render(options);
  assert.match(safe, /data-bs-theme="dark"/);
  assert.match(safe, /data-contact-page/);
  assert.doesNotMatch(safe, /<script\b|onclick=|window.probe|csrf-token/i);
  const scripted = await preview.render({ ...options, scripts: true });
  assert.match(scripted, /data-contact-script/);
  assert.match(scripted, /window.probe=/);
  assert.doesNotMatch(scripted, /csrf-token|<script src=/);
  const active = appearance.contact(draft, { lang: "en", user: { name: "<test>" } });
  assert.match(active.html, /&lt;test&gt;/);
  assert.doesNotMatch(active.css + active.js, /<\/(?:script|style)/i);
  assert.match(appearance.contact(draft, { lang: "vi" }).html, /Liên hệ/);
  draft.contact.enabled = false;
  assert.doesNotMatch(await preview.render({ ...options, scripts: true }), /window.probe|custom\(\)/);
});

test("Contact Studio translations ship with its scoped editor assets", () => {
  const keys = require("../../services/frontendI18n").select([
    "/api/admin/assets/js/layout-editor.js",
    "/api/admin/assets/js/studio-source.js"
  ]);
  for (const key of [
    "legal.public_contact",
    "contact_page.studio_open",
    "contact_page.studio_help",
    "contact_page.studio_readonly",
    "contact_page.studio_tokens",
    "contact_page.studio_warning"
  ])
    assert.ok(keys.includes(key), key);
});
