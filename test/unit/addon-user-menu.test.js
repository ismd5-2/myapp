const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("user addon catalog uses utility wording and compact Metronic actions", () => {
  const catalog = read("public/js/addon-catalog.js");
  const view = read("views/themes/default/addons/catalog.ejs");

  assert.match(catalog, /Mở tiện ích/);
  assert.doesNotMatch(catalog, /Mở addon/);
  assert.match(catalog, /btn btn-sm btn-primary/);
  assert.match(view, /\/addons\/manage/);
});

test("User menu exposes a Utilities parent with management and dynamic shortcuts", () => {
  const toolbar = read("views/themes/default/header/user-toolbar.ejs");
  const menu = read("public/js/addon-menu.js");
  const container = read("views/themes/default/container.ejs");

  assert.match(toolbar, /data-user-addons-submenu/);
  assert.match(toolbar, /addons\.all/);
  assert.match(toolbar, /addons\.manage/);
  assert.match(menu, /item\.userEnabled === true/);
  assert.match(menu, /dataAddonShortcut|addonShortcut/);
  assert.match(menu, /addons:changed/);
  assert.match(container, /\/js\/addon-menu\.js/);
});

test("user addon preferences are separate from system-wide addon state", () => {
  const model = read("models/UserAddon.js");
  const router = read("routers/addons.js");
  const manager = read("services/addons/manager.js");
  const manage = read("public/js/addon-manage.js");

  assert.match(model, /userAddonSchema\.index\(\{ user: 1, addon: 1 \}, \{ unique: true \}\)/);
  const catalog = read("services/addons/catalog.js");
  assert.match(catalog, /userEnabled/);
  assert.match(catalog, /manager\.allowed\(doc, req\.user\)/);
  assert.match(catalog, /commerceAccess\.filter/);
  assert.match(catalog, /user: req\.user\._id/);
  assert.match(router, /api\.post\("\/:id\/enabled"/);
  assert.match(router, /lastOpenedAt/);
  assert.match(manager, /UserAddon\.deleteMany/);
  assert.match(manage, /form-check form-switch form-check-custom form-check-solid/);
});

test("utility management uses Metronic theme variables instead of light-only list-group rows", () => {
  const view = require("ejs").render(
    read("views/themes/default/addons/manage.ejs"),
    { lang: "vi", t: key => key },
    {
      filename: path.join(root, "views/themes/default/addons/manage.ejs")
    }
  );
  const manage = read("public/js/addon-manage.js");
  assert.match(view, /card card-flush bg-body/);
  assert.match(manage, /bg-body border-bottom border-gray-300/);
  assert.match(manage, /text-gray-600/);
  assert.doesNotMatch(manage, /list-group-item/);
});

test("utility submenu fetches once across AJAX navigation and refreshes after changes", async () => {
  const vm = require("node:vm");
  const listeners = {};
  let calls = 0;
  let resolve;
  const host = { isConnected: true, querySelectorAll: () => [], append: () => {} };
  const document = { readyState: "complete", querySelector: () => host };
  const window = {
    addEventListener: (name, fn) => {
      listeners[name] = fn;
    }
  };
  const App = {
    request: () => {
      calls++;
      return new Promise(r => {
        resolve = r;
      });
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, "public/js/addon-menu.js"), "utf8"), { document, window, App });
  const directoryRead = App.addonCatalog();
  listeners["app:page-loaded"]();
  assert.equal(calls, 1, "the directory and menu must share the pending request");
  resolve({ data: [] });
  assert.deepEqual(await directoryRead, { data: [] });
  await new Promise(r => setImmediate(r));
  listeners["app:page-loaded"]();
  assert.equal(calls, 1, "navigation must reuse populated menu");
  listeners["addons:changed"]();
  assert.equal(calls, 2, "addon changes must refresh menu");
  resolve({ data: [] });
  await new Promise(r => setImmediate(r));
});
