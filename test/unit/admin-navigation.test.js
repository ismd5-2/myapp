"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  vm = require("node:vm"),
  fs = require("node:fs");
const sandbox = { window: {}, URLSearchParams, location: { search: "?tab=core" } };
vm.runInNewContext(fs.readFileSync("admin-assets/js/admin-navigation.js", "utf8"), sandbox);
const nav = sandbox.window.AdminNavigation;
test("grouped inventory covers every feature once and preserves stable routes", () => {
  assert.equal(nav.entries.length, 57);
  assert.equal(new Set(nav.entries.map(e => e.id)).size, 57);
  for (const [area, count, groups] of [
    ["system", 20, 7],
    ["core", 35, 6],
    ["users", 1, 1],
    ["site", 1, 1]
  ]) {
    const items = nav.entries.filter(e => e.area === area);
    assert.equal(items.length, count);
    assert.equal(new Set(items.map(e => e.group)).size, groups);
  }
  for (const e of nav.entries) {
    const u = new URL(nav.url(e), "https://example.invalid");
    assert.equal(u.searchParams.get(e.core ? "coreTab" : "tab"), e.aliasOf || e.id);
  }
  assert.equal(nav.available(() => true, "admin").filter(e => e.id === "api").length, 0);
  assert.equal(nav.area("apiMonitor"), "core");
  const redis = nav.entries.find(item => item.id === "redisManager");
  assert.equal(redis.group, "maintenance");
  assert.equal(nav.url(redis), "/admin?tab=core&coreTab=redisManager");
  assert.ok(nav.available(grant => grant === "redis.read", "user").includes(redis));
  assert.ok(!nav.available(grant => grant === "cache.read", "user").includes(redis));
  const egress = nav.entries.find(item => item.id === "egress");
  assert.equal(egress.group, "infrastructure");
  assert.equal(nav.url(egress), "/admin?tab=core&coreTab=egress");
  assert.ok(nav.available(() => true, "admin").includes(egress));
  assert.ok(!nav.available(() => true, "user").includes(egress));
  const packages = nav.entries.find(item => item.id === "packages");
  assert.equal(nav.url(packages), "/admin?tab=core&coreTab=packages");
  assert.ok(nav.available(grant => grant === "updates.read", "user").includes(packages));
  const zalo = nav.entries.find(item => item.id === "zalo");
  assert.equal(zalo.group, "integrations");
  assert.equal(nav.url(zalo), "/admin?tab=core&coreTab=zalo");
  assert.ok(nav.available(grant => grant === "zalo.read", "user").includes(zalo));
  assert.ok(!nav.available(grant => grant === "mcp.read", "user").includes(zalo));
  const telegram = nav.entries.find(item => item.id === "telegram");
  assert.equal(telegram.group, "integrations");
  assert.equal(nav.url(telegram), "/admin?tab=core&coreTab=telegram");
  assert.ok(nav.available(grant => grant === "telegram.read", "user").includes(telegram));
  assert.ok(!nav.available(grant => grant === "zalo.read" || grant === "mcp.read", "user").includes(telegram));
  const fcm = nav.entries.find(item => item.id === "fcm");
  assert.equal(fcm.group, "integrations");
  assert.equal(nav.url(fcm), "/admin?tab=core&coreTab=fcm");
  assert.ok(nav.available(grant => grant === "secrets.read", "user").includes(fcm));
  assert.ok(!nav.available(grant => grant === "api.read", "user").includes(fcm));
  const facebook = nav.entries.find(item => item.id === "facebook");
  assert.equal(facebook.group, "integrations");
  assert.equal(nav.url(facebook), "/admin?tab=core&coreTab=facebook");
  assert.ok(nav.available(g => g === "mcp.write", "admin").includes(facebook));
  assert.ok(!nav.available(() => true, "user").includes(facebook));
  const mcp = nav.entries.find(item => item.id === "mcp");
  assert.equal(mcp.group, "integrations");
  assert.equal(nav.url(mcp), "/admin?tab=core&coreTab=mcp");
  assert.ok(nav.available(grant => grant === "mcp.read", "user").includes(mcp));
  assert.ok(!nav.available(grant => grant === "api.read", "user").includes(mcp));
  assert.equal(nav.area("nginx"), "core");
  const cloudflare = nav.entries.find(item => item.id === "cloudflare");
  assert.equal(cloudflare.group, "infrastructure");
  assert.equal(nav.url(cloudflare), "/admin?tab=core&coreTab=cloudflare");
  assert.ok(nav.available(key => key === "cloudflare.read", "user").some(item => item.id === "cloudflare"));
  assert.equal(nav.area("githubCenter"), "core");
  assert.equal(nav.url(nav.entries.find(item => item.id === "githubCenter")), "/admin?tab=core&coreTab=githubCenter");
  assert.equal(
    nav.available(key => key === "layout.code", "user").some(item => item.id === "githubCenter"),
    false
  );
  assert.equal(
    nav.initialRedirect("nginx", key => key === "nginx.read", "user"),
    "/admin?tab=core&coreTab=nginx"
  );
  for (const lang of ["vi", "en"]) {
    const dict = require("../../locales")(lang);
    for (const e of nav.entries) {
      assert.ok(e.label.split(".").reduce((o, k) => o?.[k], dict));
      assert.ok(dict.admin_navigation[e.group]);
    }
  }
});
test("navigation retains delegated grants and full-admin-only SSH/assistant", () => {
  const has = grant => ["permissions.read", "jobs.read", "system.read"].includes(grant);
  const reader = nav.available(has, "user");
  assert.ok(reader.some(e => e.id === "permissions" && e.area === "users"));
  assert.ok(reader.some(e => e.id === "tasks" && e.area === "system"));
  assert.ok(!reader.some(e => e.id === "jobs"));
  assert.ok(!reader.some(e => e.id === "ssh" || e.id === "assistant" || e.id === "docker"));
  assert.ok(nav.available(grant => grant === "tasks.read", "user").some(e => e.id === "tasks"));
  assert.ok(nav.available(() => true, "admin").some(e => e.id === "ssh"));
});

test("every registered System/Core feature has a navigation destination", () => {
  const core = fs.readFileSync("admin-assets/js/core-platform.js", "utf8");
  const admin = fs.readFileSync("admin-assets/js/admin.js", "utf8");
  const box = { App: { t: key => key }, root: { dataset: { adminRole: "admin" }, querySelector: () => true } };
  const registeredCore = vm
    .runInNewContext(core.match(/const tabs = (\[[\s\S]*?\n  \])\.filter/)[1], box)
    .map(item => item[0]);
  const registeredSystem = [...admin.match(/system: \{\s*tabs: \[([\s\S]*?)\n        \]/)[1].matchAll(/\["([\w-]+)"/g)]
    .map(m => m[1])
    .filter(id => id !== "systemGuide");
  assert.deepEqual(
    [...new Set([...registeredCore, ...registeredSystem])].sort(),
    [...nav.entries.map(item => item.id)].sort()
  );
});

test("System configuration links respect individual grants and keep old bookmarks usable", () => {
  const forGrant = grant =>
    nav
      .available(key => key === grant, "user")
      .filter(item => item.area === "system" && item.group === "configuration");
  assert.deepEqual(Array.from(forGrant("settings.read"), nav.url), [
    "/admin?tab=siteTime",
    "/admin?tab=tables",
    "/admin?tab=configs"
  ]);
  assert.deepEqual(Array.from(forGrant("languages.read"), nav.url), ["/admin?tab=languages"]);
  assert.deepEqual(Array.from(forGrant("email.read"), nav.url), ["/admin?tab=smtp"]);
  assert.equal(forGrant("system.read").length, 0);
  const previous = sandbox.location.search;
  try {
    for (const [tab, grant] of [
      ["smtp", "email.read"],
      ["tables", "settings.read"]
    ]) {
      sandbox.location.search = "?tab=site&siteTab=" + tab;
      assert.equal(
        nav.initialRedirect("site", key => key === grant, "user"),
        "/admin?tab=" + tab
      );
      assert.equal(
        nav.initialRedirect("site", key => key === "system.read", "user"),
        null
      );
    }
    sandbox.location.search = "?tab=site&siteTab=login";
    assert.equal(
      nav.initialRedirect("site", () => true, "admin"),
      null
    );
  } finally {
    sandbox.location.search = previous;
  }
});

test("managed configuration keys point to their dedicated screens", () => {
  const { definition } = require("../../services/configRegistry");
  for (const [key, manager] of [
    ["site_time_zone", "siteTime"],
    ["site_date_time_format", "siteTime"],
    ["table_presentation", "tables"],
    ["translation_lara_api_keys", "languages"]
  ]) {
    assert.equal(definition(key).manager, manager);
    assert.equal(nav.area(manager), "system");
  }
  assert.equal(definition("site_logo").manager, "website-settings");
});

test("legacy landing links resolve for delegated-only grants", () => {
  const only = key => grant => grant === key;
  assert.equal(nav.initialRedirect("core", only("permissions.read"), "user"), "/admin?tab=core&coreTab=permissions");
  assert.equal(nav.initialRedirect("users", only("permissions.read"), "user"), "/admin?tab=core&coreTab=permissions");
  assert.equal(nav.initialRedirect("system", only("jobs.read"), "user"), "/admin?tab=tasks");
  assert.equal(nav.initialRedirect("core", only("storage.read"), "user"), null);
  assert.equal(nav.initialRedirect("core", only("security.read"), "user"), null);
  assert.deepEqual(
    Array.from(nav.available(only("security.read"), "user"), item => item.id),
    ["defense"]
  );
});

test("legacy job routes keep the queue filter for users with jobs access", () => {
  const previous = sandbox.location.search;
  sandbox.location.search = "?tab=core&coreTab=jobs&status=failed&archived=true";
  try {
    const url = nav.initialRedirect("core", key => key === "jobs.read", "user");
    const params = new URL(url, "https://example.invalid").searchParams;
    assert.equal(params.get("tab"), "tasks");
    assert.equal(params.get("taskTab"), "queue");
    assert.equal(params.get("status"), "failed");
    assert.equal(params.get("archived"), "true");
    assert.equal(params.has("coreTab"), false);
    assert.equal(
      nav.initialRedirect("core", key => key === "tasks.read", "user"),
      null
    );
  } finally {
    sandbox.location.search = previous;
  }
});

test("Pusher requires a configured admin template and API read access", () => {
  const entry = nav.entries.find(e => e.id === "pusher");
  assert.equal(nav.url(entry), "/admin?tab=core&coreTab=pusher");
  assert.equal(entry.group, "integrations");
  assert.ok(!nav.available(() => true, "admin").includes(entry));
  sandbox.document = { querySelector: selector => selector === "[data-pusher-admin]" };
  try {
    assert.ok(nav.available(key => key === "api.read", "user").includes(entry));
    assert.ok(!nav.available(key => key === "system.read", "user").includes(entry));
  } finally {
    delete sandbox.document;
  }
});
