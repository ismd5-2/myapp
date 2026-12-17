const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("announcement iframe uses responsive height and live Metronic palette without relaxing sandbox", () => {
  const modal = read("views/themes/default/modals/site-announcement.ejs");
  const script = read("public/js/scripts.js");
  const css = read("public/css/custom.css");
  assert.match(modal, /sandbox="allow-scripts"/);
  assert.doesNotMatch(modal, /height="380"/);
  assert.match(modal, /announcement-frame/);
  assert.match(script, /app:announcement:size/);
  assert.match(script, /event.source !== frame.contentWindow/);
  assert.match(script, /app:announcement:theme/);
  assert.match(script, /observer.disconnect\(\)/);
  assert.match(script, /--announcement-bg/);
  assert.match(css, /\[data-site-announcement\] \.announcement-frame/);
});

test("mobile and desktop share the three theme options in the user toolbar", () => {
  const menu = read("views/themes/default/header/user-toolbar.ejs");
  const theme = read("views/themes/default/header/theme-mode.ejs");
  const script = read("public/js/scripts.js");
  assert.match(menu, /include\('theme-mode'\)/);
  assert.doesNotMatch(theme, /\bd-none\b|\bd-(?:sm|md|lg|xl|xxl)-none\b/);
  assert.match(theme, /data-kt-menu-trigger="click"[^>]*aria-label=/);
  assert.match(theme, /data-kt-element="theme-mode-menu"/);
  for (const mode of ["light", "dark", "system"]) {
    assert.ok(theme.includes(`data-kt-element="mode" data-kt-value="${mode}"`));
  }
  assert.match(theme, /i18n\.t\("theme_system"\)/);
  assert.match(script, /aria-pressed/);
  assert.match(script, /document.documentElement.setAttribute\("data-bs-theme", effective\)/);
});
