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
  assert.match(script, /quangit:announcement:size/);
  assert.match(script, /event.source !== frame.contentWindow/);
  assert.match(script, /quangit:announcement:theme/);
  assert.match(script, /observer.disconnect\(\)/);
  assert.match(script, /--announcement-bg/);
  assert.match(css, /\[data-site-announcement\] \.announcement-frame/);
});

test("mobile theme switching is always reachable from the user dropdown", () => {
  const menu = read("views/themes/default/header/user-toolbar.ejs");
  const theme = read("views/themes/default/header/theme-mode.ejs");
  const script = read("public/js/scripts.js");
  assert.match(menu, /d-lg-none/);
  assert.match(menu, /data-theme-mobile-option/);
  assert.match(menu, /data-kt-value="<%=mode%>"/);
  assert.match(theme, /data-kt-menu-trigger="click"/);
  assert.match(script, /aria-pressed/);
  assert.match(script, /document.documentElement.setAttribute\("data-bs-theme", effective\)/);
});
