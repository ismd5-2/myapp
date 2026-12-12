const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ejs = require("ejs");
const Addon = require("../../models/Addon");
const loadDictionary = require("../../locales");
const search = require("../../services/globalSearch");
const siteLayout = require("../../services/siteLayout");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const t = key =>
  ({
    "nav.home": "Trang chủ",
    "nav.profile": "Hồ sơ",
    "nav.admin": "Quản trị",
    "pages.security": "Bảo mật",
    "pages.notifications": "Thông báo",
    "pages.activity": "Hoạt động",
    "addons.catalog": "Tiện ích",
    "addons.manage": "Quản lý tiện ích",
    "admin.analytics": "Thống kê",
    "admin.users": "Người dùng",
    "admin.site_settings": "Cài đặt website",
    "admin.languages": "Ngôn ngữ",
    "admin.configs": "Cấu hình",
    "admin.tasks": "Trung tâm tác vụ",
    "search.admin_updates": "Cập nhật hệ thống",
    "admin.health": "Sức khỏe hệ thống",
    "admin.logs": "Nhật ký hệ thống",
    "admin.ssh": "SSH Terminal",
    "admin.backups": "Bản sao lưu",
    "admin.cron": "Cron",
    "admin.audit": "Nhật ký quản trị",
    "admin.emails": "Email đã gửi",
    "admin.notifications": "Thông báo",
    "admin.addons": "Tiện ích",
    "admin.layout": "Giao diện",
    "search.group_navigation": "Điều hướng",
    "search.group_account": "Tài khoản",
    "search.group_utility": "Tiện ích",
    "search.group_admin": "Quản trị",
    "search.group_addon": "Tiện ích đã cài"
  })[key] || key;

test("global search normalization is case/diacritic insensitive", () => {
  assert.equal(search.normalize("  SỨC khỏe HỆ THỐNG  "), "suc khoe he thong");
  assert.equal(search.normalize("Đổi mật khẩu"), "doi mat khau");
  assert.ok(
    search.score({ title: "Sức khỏe hệ thống", description: "", keywords: "", href: "/admin?tab=health" }, "suc khoe") >
      0
  );
});

test("core search destinations are role-scoped", () => {
  const userItems = search.coreItems({ role: "user" }, t);
  const moderatorItems = search.coreItems({ role: "moderator" }, t);
  const adminItems = search.coreItems({ role: "admin" }, t);

  assert.ok(userItems.some(item => item.href === "/profile?tab=security"));
  assert.ok(userItems.some(item => item.href === "/profile?tab=notifications"));
  assert.equal(
    userItems.some(item => item.href.startsWith("/admin")),
    false
  );
  assert.equal(
    moderatorItems.some(item => item.href.startsWith("/admin")),
    false
  );
  assert.ok(adminItems.some(item => item.href === "/admin?tab=health"));
  assert.ok(adminItems.some(item => item.href === "/admin?tab=updates"));
});

test("header search finds the localized Cloudflare manager only with the Cloudflare grant", async context => {
  context.mock.method(siteLayout, "publicProject", async () => ({ pages: [] }));
  context.mock.method(Addon, "find", () => ({ select: () => ({ lean: async () => [] }) }));
  const href = "/admin?tab=core&coreTab=cloudflare";

  for (const lang of ["vi", "en"]) {
    const dictionary = loadDictionary(lang);
    const translate = key => key.split(".").reduce((node, part) => node?.[part], dictionary) || key;
    for (const user of [{ role: "admin" }, { role: "moderator", permissions: { admin: ["cloudflare.read"] } }]) {
      const results = await search.search(user, translate, "Cloudflare");
      assert.equal(results[0]?.href, href);
      assert.equal(results[0]?.title, dictionary.cloudflare_manager.title);
    }
    for (const user of [{ role: "user" }, { role: "moderator", permissions: { admin: ["system.read"] } }]) {
      const results = await search.search(user, translate, "Cloudflare");
      assert.ok(!results.some(item => item.href === href));
    }
  }
});

test("addon search index includes only enabled utilities allowed for the current role", async () => {
  const originalFind = Addon.find;
  const docs = [
    {
      _id: "public-tool",
      enabled: true,
      access: null,
      manifest: { name: "Public Tool", description: "Allowed", access: "user" },
      presentation: {}
    },
    {
      _id: "moderator-tool",
      enabled: true,
      access: null,
      manifest: { name: "Moderator Tool", description: "Restricted", access: "moderator" },
      presentation: {}
    },
    {
      _id: "admin-tool",
      enabled: true,
      access: "admin",
      manifest: { name: "Admin Tool", description: "Restricted", access: "user" },
      presentation: {}
    }
  ];

  Addon.find = () => ({
    select() {
      return this;
    },
    async lean() {
      return docs;
    }
  });

  try {
    const userItems = await search.addonItems({ role: "user" }, t);
    const moderatorItems = await search.addonItems({ role: "moderator" }, t);
    const adminItems = await search.addonItems({ role: "admin" }, t);

    assert.deepEqual(
      userItems.map(item => item.id),
      ["addon-public-tool"]
    );
    assert.deepEqual(
      moderatorItems.map(item => item.id),
      ["addon-public-tool", "addon-moderator-tool"]
    );
    assert.deepEqual(
      adminItems.map(item => item.id),
      ["addon-public-tool", "addon-moderator-tool", "addon-admin-tool"]
    );
  } finally {
    Addon.find = originalFind;
  }
});

test("search router is centrally registered, authenticated and rate limited", () => {
  const index = read("routers/index.js");
  const router = read("routers/search.js");
  assert.match(index, /const searchRoutes = require\("\.\/search"\)/);
  assert.match(index, /app\.use\("\/api\/search", searchRoutes\)/);
  assert.match(router, /middleware\.auth/);
  assert.match(router, /scope: "global-search"/);
  assert.match(router, /Cache-Control/);
});

test("search service does not query private user, log, email or notification collections", () => {
  const source = read("services/globalSearch.js");
  assert.doesNotMatch(source, /models\/User|models\/EmailLog|models\/SystemLog|models\/Notification/);
  assert.match(source, /Addon\.find\(\{ enabled: true \}\)/);
  assert.match(source, /addonManager\.allowed\(doc, user\)/);
});

test("Metronic header quick search is safe, keyboard accessible and has no polling loop", async () => {
  const toolbar = read("views/themes/default/header/user-toolbar.ejs");
  const container = read("views/themes/default/container.ejs");
  const client = read("public/js/global-search.js");
  const partial = read("views/themes/default/header/search.ejs");

  assert.match(toolbar, /include\('search'\)/);
  assert.match(container, /\/js\/global-search\.js/);
  assert.match(partial, /ki-duotone ki-magnifier/);
  assert.match(partial, /form-control form-control-solid/);
  assert.match(partial, /badge badge-light/);
  assert.match(client, /event\.key\.toLowerCase\(\) === "k"/);
  assert.match(client, /event\.key === "\/"/);
  assert.match(client, /bootstrap\.Dropdown\.getOrCreateInstance/);
  assert.doesNotMatch(client, /new window\.KTSearch/);
  assert.match(client, /AbortController/);
  assert.match(client, /textContent = String\(item\.title/);
  assert.doesNotMatch(client, /innerHTML/);
  assert.doesNotMatch(client, /setInterval/);

  const html = await ejs.renderFile(path.join(root, "views/themes/default/header/search.ejs"), {
    t: key => key
  });
  assert.match(html, /data-global-search/);
  assert.match(html, /data-global-search-input/);
  assert.match(html, /role="listbox"/);
});
