"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const navigation = require("../../admin-assets/js/admin-navigation");
const discovery = require("../../services/searchDiscovery");
const search = require("../../services/globalSearch");
const siteLayout = require("../../services/siteLayout");

const t = key =>
  ({
    "nav.home": "Trang chủ",
    "nav.profile": "Hồ sơ",
    "pages.security": "Bảo mật",
    "pages.notifications": "Thông báo",
    "pages.activity": "Hoạt động",
    "admin.health": "Sức khỏe hệ thống",
    "admin.users": "Người dùng"
  })[key] || key;

test("new admin views, existing page links and account tabs are discovered without a search-specific registry", () => {
  discovery.invalidate();
  const catalog = discovery.catalog();
  assert.ok(catalog.admin.modules.includes("health"));
  assert.ok(catalog.admin.modules.includes("osint"));
  assert.ok(catalog.links.some(item => item.href === "/profile?tab=security"));
  const items = search.coreItems({ role: "admin" }, t);
  assert.ok(items.some(item => item.href === "/admin?tab=health" && item.title === "Sức khỏe hệ thống"));
  assert.ok(items.some(item => item.href === "/profile?tab=security" && item.title === "Bảo mật"));
  assert.ok(!items.some(item => item.href === "/settings"));
});

test("admin search mirrors view permission grants, including moderator boundaries", () => {
  const moderator = { role: "moderator", permissions: { admin: ["users.read"] } };
  const items = search.coreItems(moderator, t);
  assert.ok(items.some(item => item.href === "/admin?tab=users"));
  assert.ok(!items.some(item => item.href === "/admin?tab=logs"));
  assert.ok(!items.some(item => item.href === "/admin?tab=ssh"));
  assert.ok(!search.coreItems({ role: "user" }, t).some(item => item.href.startsWith("/admin")));
});

test("search includes every visible Admin menu destination at its canonical URL", () => {
  const urls = search.coreItems({ role: "admin" }, t).map(item => item.href);
  for (const item of navigation.available(() => true, "admin")) {
    assert.ok(urls.includes(navigation.url(item)), item.id);
    if (item.core) assert.ok(!urls.includes("/admin?tab=" + item.id), item.id);
  }

  const jobs = search.coreItems({ role: "moderator", permissions: { admin: ["jobs.read"] } }, t);
  assert.ok(jobs.some(item => item.href === "/admin?tab=tasks"));
  const system = search.coreItems({ role: "moderator", permissions: { admin: ["system.read"] } }, t);
  assert.ok(!system.some(item => item.id === "admin-assistant" || item.id === "admin-ssh"));
});

test("automatic navigation index excludes API, unsafe redirects and authentication URLs", () => {
  for (const href of [
    "//another-host",
    "/api/admin/users",
    "/auth/login",
    "/login",
    "/profile\\evil",
    "/path\nattack"
  ]) {
    assert.equal(discovery.validHref(href), false, href);
  }
  assert.equal(discovery.validHref("/admin?tab=health"), true);
  assert.equal(discovery.validHref("/profile?tab=security"), true);
});

test("published custom pages follow current database state and visibility without manual index updates", async () => {
  const original = siteLayout.publicProject;
  siteLayout.publicProject = async () => ({
    pages: [
      { slug: "about-us", title: "Giới thiệu", enabled: true, visibility: "public" },
      { slug: "members", title: "Thành viên", enabled: true, visibility: "authenticated" },
      { slug: "hidden", title: "Ẩn", enabled: false, visibility: "public" },
      { slug: "private", title: "Nội bộ", enabled: true, visibility: "admin" },
      { slug: "../danger", title: "Sai URL", enabled: true, visibility: "public" }
    ]
  });
  try {
    const guest = await discovery.customPages(null, t);
    const member = await discovery.customPages({ role: "user" }, t);
    assert.deepEqual(
      guest.map(item => item.href),
      ["/p/about-us"]
    );
    assert.deepEqual(
      member.map(item => item.href),
      ["/p/about-us", "/p/members"]
    );
  } finally {
    siteLayout.publicProject = original;
  }
});
