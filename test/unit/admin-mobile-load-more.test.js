"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Admin remote lists use one shared 80% infiniteTable pagination with proper cleanup", () => {
  const source = read("public/js/admin/analytics.js");
  assert.match(source, /visitorInfinite = App\.ui\.remoteTable\(/);
  assert.match(source, /target: visitorBody,\s*mode: "page",\s*limit: 25/);
  assert.match(source, /fetchPage: \(\{ page, limit, query, signal \}\)/);
  assert.match(source, /visitorInfinite\?\.reload\(\{ search:/);
  assert.match(source, /visitorInfinite\?\.destroy\(\)/);
  assert.doesNotMatch(source, /const moreHost =/);
  assert.doesNotMatch(source, /button\(\s*words\.more,/);
  assert.match(read("public/js/admin/users.js"), /App\.ui\.remoteTable\(/);
  const system = read("public/js/admin/system.js");
  assert.match(system, /cronInfinite = App\.ui\.remoteTable\(/);
  assert.match(system, /emailInfinite = App\.ui\.remoteTable\(/);
  assert.match(system, /cronInfinite\?\.destroy\(\)/);
  assert.match(system, /emailInfinite\?\.destroy\(\)/);
  assert.match(read("public/js/ui-components.js"), /threshold: 0\.8,/);
  const helper = read("public/js/scripts.js");
  assert.match(helper, /const check = async \(force = false\) => \{/);
  assert.match(helper, /if \(destroyed \|\| loading \|\| \(failed && !force\)\) return/);
  assert.match(
    helper,
    /if \(!hasMore\(\) \|\| \(!force && tableScrollProgress\(table, scrollRoot\) < threshold\)\) return/
  );
  assert.match(helper, /\(scrollRoot \|\| window\)\.removeEventListener\("scroll", onScroll\)/);
});

test("All KPI icons on Analytics and Users resolve to bundled Metronic Font Awesome", () => {
  const icons = {
    analytics: ["fa-users", "fa-user-group", "fa-layer-group", "fa-eye", "fa-clock"],
    users: ["fa-users", "fa-wifi", "fa-shield-halved", "fa-lock", "fa-magnifying-glass"]
  };
  const css = read("public/plugins/global/plugins.bundle.css");
  for (const [file, names] of Object.entries(icons)) {
    const js = read("public/js/admin/" + file + ".js");
    assert.match(js, /"fa-solid " \+ iconName/);
    for (const icon of names) {
      assert.ok(js.includes(icon), file + ": missing reference " + icon);
      assert.ok(css.includes("." + icon + ":before"), file + ": missing glyph " + icon);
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
  assert.match(css, /#kt_app_footer\s*\{\s*padding-bottom: calc\(var\(--mobile-bottom-nav-height\) \+ 16px\)/);
});

test("Mobile App verification warning wraps and retains style after saving fingerprints", () => {
  const js = read("public/js/admin/mobile-app.js");
  const css = read("public/css/mobile-shell.css");
  assert.equal((js.match(/mobile-app-verification-badge/g) || []).length, 2);
  assert.match(
    css,
    /\.mobile-app-verification-badge\s*\{[^}]*white-space: normal !important;[^}]*overflow-wrap: anywhere;/s
  );
});
