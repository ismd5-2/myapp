"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const root = path.resolve(__dirname, "../..");
const content = f => fs.readFileSync(path.join(root, f), "utf8");

test("M3.2 mobile explorer has accessible search, categories, filters and favorite/recent sections", async () => {
  const html = await ejs.renderFile(path.join(root, "views/themes/default/addons/manage.ejs"), {
    lang: "vi",
    t: key => key
  });
  for (const key of [
    "data-mobile-addon-explorer",
    "data-mobile-addon-search",
    "data-mobile-addon-category",
    "data-mobile-addon-results",
    "data-mobile-addon-count",
    "data-mobile-addon-pinned-section",
    "data-mobile-addon-recent-section",
    "data-addon-manage-list"
  ])
    assert.ok(html.includes(key), key);
  for (const scope of ["all", "enabled", "pinned"]) assert.ok(html.includes('data-mobile-addon-scope="' + scope + '"'));
  for (const category of ["productivity", "developer", "research", "media", "other"])
    assert.ok(html.includes('value="' + category + '"'));
  assert.match(html, /d-none d-lg-block/);
  assert.match(html, /d-lg-none/);
  assert.match(html, /aria-live="polite"/);
});

test("per-user pin preference is persisted, permission checked, and recent opens do not include enable actions", () => {
  const model = require("../../models/UserAddon");
  assert.equal(model.schema.path("pinned").defaultValue, false);
  assert.ok(model.schema.indexes().some(([keys]) => keys.user === 1 && keys.addon === 1));
  const router = content("routers/addons.js");
  assert.match(content("services/addons/catalog.js"), /\.select\("addon enabled lastOpenedAt pinned"\)/);
  assert.match(content("services/addons/catalog.js"), /pinned: preferenceByAddon\.get\(doc\._id\)\?\.pinned === true/);
  const start = router.indexOf('api.post("/:id/pinned"');
  const end = router.indexOf('api.get("/:id/ui.js"', start);
  assert.ok(start > 0 && end > start);
  const endpoint = router.slice(start, end);
  assert.match(endpoint, /req\.body\?\.pinned/);
  assert.match(endpoint, /manager\.allowed\(doc, req\.user\)/);
  assert.match(endpoint, /commerceAccess/);
  assert.match(endpoint, /user: req\.user\._id/);
  assert.match(endpoint, /preference\?\.enabled !== true/);
  assert.match(endpoint, /res\.apiSuccess/);
  assert.doesNotMatch(
    router.slice(router.indexOf('api.post("/:id/enabled"'), start),
    /update\.lastOpenedAt = new Date/
  );
  assert.match(router, /lastOpenedAt: new Date\(\)/);
});

test("mobile addon UI supports safe rendering and i18n for both locales without extra polling", () => {
  const source = content("public/js/addon-manage.js");
  assert.match(source, /data-mobile-addon-search/);
  assert.match(source, /data-mobile-addon-category/);
  assert.match(source, /data-mobile-addon-scope/);
  assert.match(source, /lastOpenedAt/);
  assert.match(source, /\/api\/addons\/.*\/pinned/);
  assert.match(source, /App\.request/);
  assert.doesNotMatch(source, /\.innerHTML\s*=/);
  assert.doesNotMatch(source, /setInterval\s*\(/);
  const vi = JSON.parse(content("locales/vi.json")).mobile_addons;
  const en = JSON.parse(content("locales/en.json")).mobile_addons;
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort());
  for (const key of Object.keys(vi)) assert.ok(vi[key] && en[key], key);
  const dashboard = content("public/js/mobile-dashboard.js");
  assert.match(dashboard, /item\.pinned === true/);
  assert.match(dashboard, /fa-thumbtack/);
});
