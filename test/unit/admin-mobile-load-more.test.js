"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Admin remote lists use one shared 80% infiniteTable pagination with proper cleanup", () => {
  const source = read("admin-assets/js/admin/analytics.js");
  assert.match(source, /visitorInfinite = App\.ui\.dataTable\(/);
  assert.match(source, /tableId: "admin.analytics-visitors",\s*target: visitorBody,\s*mode: "page"/);
  assert.match(source, /fetchPage: \(\{ page, limit, query, signal \}\)/);
  assert.match(source, /visitorInfinite\?\.reload\(\{ search:/);
  assert.match(source, /visitorInfinite\?\.destroy\(\)/);
  assert.doesNotMatch(source, /const moreHost =/);
  assert.doesNotMatch(source, /button\(\s*words\.more,/);
  const users = read("admin-assets/js/admin/users.js");
  assert.match(users, /App\.ui\.dataTable\(/);
  assert.match(users, /tableId: "admin.users"/);
  const system = read("admin-assets/js/admin/system.js") + read("admin-assets/js/admin/system-cron.js");
  assert.match(system, /cronInfinite = App\.ui\.dataTable\(/);
  assert.match(system, /emailInfinite = App\.ui\.dataTable\(/);
  assert.match(system, /cronInfinite\?\.destroy\(\)/);
  assert.match(system, /emailInfinite\?\.destroy\(\)/);
  assert.match(read("public/js/ui-components.js"), /threshold: 0\.8,/);
  const helper = read("public/js/table-scroll.js");
  assert.match(helper, /const check = async \(force = false\) => \{/);
  assert.match(helper, /if \(destroyed \|\| loading \|\| \(failed && !force\)\) return/);
  assert.match(
    helper,
    /if \(!hasMore\(\) \|\| \(!force && tableScrollProgress\(table, scrollRoot\) < threshold\)\) return/
  );
  assert.match(helper, /\(scrollRoot \|\| window\)\.removeEventListener\("scroll", onScroll\)/);
});

test("All KPI icons on Analytics and Users resolve to bundled Metronic KeenIcons", () => {
  const icons = {
    analytics: ["ki-people", "ki-user", "ki-category", "ki-eye", "ki-time"],
    users: ["ki-people", "ki-wifi", "ki-shield-tick", "ki-lock", "ki-magnifier"]
  };
  const css = read("public/plugins/global/plugins.bundle.css");
  for (const [file, names] of Object.entries(icons)) {
    const js = read("admin-assets/js/admin/" + file + ".js");
    assert.match(js, /"ki-solid " \+ iconName/);
    for (const icon of names) {
      assert.ok(js.includes(icon), file + ": missing reference " + icon);
      assert.ok(css.includes("." + icon + ".ki-solid:before"), file + ": missing glyph " + icon);
    }
  }
});

test("Footer language dropdown opens up and keeps clear of mobile navigation", async () => {
  const html = await ejs.renderFile(path.join(root, "views/themes/default/footer/language.ejs"), {
    t: key => key,
    lang: "vi",
    languages: [
      { code: "vi", name: "Tiếng Việt" },
      { code: "en", name: "English" }
    ],
    currentPath: "/admin"
  });
  assert.match(html, /class="dropup mobile-language-dropdown"/);
  assert.match(html, /dropdown-menu dropdown-menu-end/);
  assert.match(html, /change-language\?lang=/);
  const css = read("public/css/mobile-shell.css");
  assert.match(css, /#kt_app_main:has\(> \.app-footer\)\s*\{\s*padding-bottom: 0 !important;/);
  assert.match(
    css,
    /#kt_app_main > \.app-footer\s*\{\s*padding-bottom: calc\(var\(--mobile-bottom-nav-height\) \+ 8px\)/
  );
  const drawer = read("admin-assets/css/admin-navigation.css");
  assert.match(drawer, /\.admin-group-menu\.offcanvas[\s\S]*bottom: var\(--mobile-bottom-nav-height/);
});

test("Mobile App verification warning wraps and retains style after saving fingerprints", () => {
  const js = read("admin-assets/js/admin/mobile-app.js");
  const css = read("public/css/mobile-shell.css");
  assert.equal((js.match(/mobile-app-verification-badge/g) || []).length, 2);
  assert.match(
    css,
    /\.mobile-app-verification-badge\s*\{[^}]*white-space: normal !important;[^}]*overflow-wrap: anywhere;/s
  );
});
