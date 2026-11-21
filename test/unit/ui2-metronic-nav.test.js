"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const source = file => fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8");

test("UI2 Admin top-level uses semantic Metronic Nav Pills, not action buttons", () => {
  const html = source("views/themes/default/users/content.ejs");
  const css = source("admin-assets/css/admin-navigation.css");
  assert.match(html, /nav nav-pills admin-primary-nav/);
  assert.match(html, /role="tablist"/);
  assert.match(html, /<a href="\/admin\?tab=<%=tab%>" class="nav-link/);
  assert.match(css, /\.admin-primary-nav \{[\s\S]*?overflow-x: auto/);
  assert.match(css, /\.admin-primary-nav \{\s*flex-direction: column/);
  assert.match(html, /aria-controls="admin-main-panel"/);
  assert.match(html, /role="tabpanel"/);
  assert.doesNotMatch(html, /class="btn btn-sm text-nowrap flex-shrink-0/);
});

test("UI2 Admin child tabs retain permissions/deep-link and roving tabindex", () => {
  const js = source("admin-assets/js/admin.js") + source("admin-assets/js/admin-navigation.js");
  assert.match(js, /group\.tabs\.filter\([\s\S]*?canView\(id\)/);
  assert.match(js, /"nav-link text-nowrap flex-shrink-0"/);
  assert.match(js, /item\.setAttribute\("aria-controls", "admin-main-panel"\)/);
  assert.match(js, /item\.tabIndex = id === current \? 0 : -1/);
  assert.match(js, /classList\.toggle\("active", selected\)/);
  for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]) assert.ok(js.includes(key));
  assert.match(
    js,
    /Promise\.resolve\(item\.dataset\.adminTab \|\| item\.tagName !== "A" \? show\(id\) : App\.navigate\(item\.href\)\)/
  );
  assert.doesNotMatch(js, /"btn btn-sm text-nowrap flex-shrink-0 "/);
});

test("UI2 SEO tabs use role tab/tab-panel with accessible selection and arrows", () => {
  const js = source("admin-assets/js/admin/seo.js");
  assert.match(js, /nav\.setAttribute\("role", "tablist"\)/);
  assert.match(js, /b\.setAttribute\("role", "tab"\)/);
  assert.match(js, /host\.setAttribute\("role", "tabpanel"\)/);
  assert.match(js, /v\.button\.classList\.toggle\("active", selected\)/);
  assert.match(js, /event\.key === "Home"/);
  assert.doesNotMatch(js, /b = button\(t\(id\), \(\) => activate\(id\), "btn btn-sm/);
});

test("UI2 mobile scrolling leaves controls clear of fixed navigation footer", () => {
  const css = source("public/css/mobile-shell.css");
  assert.match(css, /--mobile-bottom-nav-height: calc\(66px \+ env\(safe-area-inset-bottom, 0px\)\)/);
  assert.match(css, /scroll-padding-bottom: calc\(var\(--mobile-bottom-nav-height\) \+ 30px\)/);
  assert.match(css, /\[data-admin-root\] input/);
  assert.match(css, /scroll-margin-bottom: calc\(var\(--mobile-bottom-nav-height\) \+ 30px\)/);
});

test("UI2 toast body passes through clicks; dismiss button remains actionable", () => {
  const css = source("public/css/ui-feedback.css");
  assert.match(css, /\.app-toast \{[\s\S]*?pointer-events: none;/);
  assert.match(css, /\.app-toast-close \{[\s\S]*?pointer-events: auto;/);
});
