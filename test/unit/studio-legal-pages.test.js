"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const appearance = require("../../services/appearance");
const layout = require("../../services/siteLayout");
const read = name => fs.readFileSync(name, "utf8");

test("information page content defaults to safe bilingual empty overrides", () => {
  assert.deepEqual(appearance.normalizeLegalPages(), {
    about: { vi: "", en: "" },
    terms: { vi: "", en: "" },
    privacy: { vi: "", en: "" }
  });
  const project = layout.normalize(layout.defaults());
  assert.deepEqual(project.legalPages, appearance.normalizeLegalPages());
});

test("CKEditor HTML is sanitized on draft save for every page and language", () => {
  const next = appearance.normalizeLegalPages({
    terms: {
      vi: '<h2>Điều khoản</h2><p><a href="javascript:alert(1)" onclick="evil()">Đọc</a></p><script>evil()</script>',
      en: "<p>Terms <strong>published</strong></p>"
    },
    about: { vi: '<img src="/media/logo.png" alt="logo" onerror="evil()">' }
  });
  assert.match(next.terms.vi, /<h2>Điều khoản<\/h2>/);
  assert.match(next.terms.en, /<strong>published<\/strong>/);
  assert.doesNotMatch(next.terms.vi, /script|onclick|javascript:/i);
  assert.doesNotMatch(next.about.vi, /onerror/i);
  assert.match(next.about.vi, /alt="logo"/);
  assert.equal(next.privacy.en, "");
});

test("legal fields reject unexpected structure and server template instructions", () => {
  for (const value of [
    { other: { vi: "<p>bad</p>" } },
    { terms: { zh: "<p>bad</p>" } },
    { privacy: { en: 123 } },
    { about: [] },
    { about: { vi: "<%=process.env.SECRET%>" } }
  ]) {
    assert.throws(
      () => appearance.normalizeLegalPages(value),
      error => error.statusCode === 400
    );
  }
});

test("safe legal changes do not require executable layout.code access", () => {
  const before = layout.normalize(layout.defaults());
  const after = layout.normalize({
    ...before,
    legalPages: { ...before.legalPages, about: { vi: "<h2>QuangIT</h2>", en: "<p>About</p>" } }
  });
  assert.equal(appearance.codeChanged(after, before), false);
  assert.equal(after.legalPages.about.vi, "<h2>QuangIT</h2>");
});

test("Studio exposes CKEditor, safe draft preview, and user-visible translations", () => {
  const frontend = require("../../services/frontendI18n");
  const keys = frontend.select(["/api/admin/assets/js/layout-editor.js"]);
  for (const key of [
    "legal.about",
    "legal.terms",
    "legal.privacy",
    "legal.studio_tab",
    "legal.editor_language",
    "legal.preview_draft"
  ])
    assert.ok(keys.includes(key), key);
  assert.match(read("admin-assets/js/studio-legal-pages.js"), /createRichEditor/);
  assert.match(read("routers/siteLayout.js"), /legal:\(about\|terms\|privacy\)/);
  assert.match(read("routers/pages.js"), /"\/about"/);
});
