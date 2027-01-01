const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("permission engine keeps legacy grants and adds core platform grants", () => {
  const permissions = require("../../services/permissionEngine");
  const legacy = { role: "moderator", permissions: { admin: ["users.write"], roles: [] } };
  assert.equal(permissions.can(legacy, "users.read"), true);
  assert.equal(permissions.can(legacy, "users.write"), true);
  assert.equal(permissions.can(legacy, "system.write"), false);
  assert.equal(permissions.can({ role: "admin" }, "incidents.write"), true);
  for (const grant of [
    "permissions.read",
    "permissions.write",
    "jobs.read",
    "jobs.write",
    "migrations.read",
    "migrations.write",
    "features.read",
    "features.write",
    "incidents.read",
    "incidents.write"
  ])
    assert.ok(permissions.grants().includes(grant), grant);
});

test("user model stores custom permission role keys without changing built-in role enum", () => {
  const source = read("models/User.js");
  assert.match(source, /role:\s*\{[\s\S]*enum:\s*\["admin", "moderator", "user"\]/);
  assert.match(source, /permissions:\s*\{[\s\S]*roles:\s*\{ type: \[String\], default: \[\] \}/);
});

test("core event and persistent job queue expose retryable background foundations", () => {
  const events = read("services/eventBus.js");
  const jobs = read("services/jobQueue.js");
  const model = read("models/CoreJob.js");
  assert.match(events, /async function emit\(/);
  assert.match(events, /CoreEvent\.create/);
  assert.match(events, /jobDeliveries:/);
  assert.match(read("services/eventDeliveries.js"), /enqueueDurable/);
  assert.match(jobs, /findOneAndUpdate/);
  assert.match(jobs, /const status = cancelled \? "cancelled" : terminal \? "failed" : "retry"/);
  assert.match(jobs, /2 \*\* Math\.max/);
  assert.match(jobs, /worker_lease_expired/);
  assert.match(model, /"queued", "running", "retry", "completed", "failed", "cancelled"/);
});

test("migration manager discovers ordered checksummed migrations and startup applies them before services", () => {
  const migrations = require("../../services/migrations");
  const items = migrations.discover();
  assert.ok(items.some(item => item.id === "20261005_001_core_platform_foundations"));
  assert.ok(items.every(item => /^[a-f0-9]{64}$/.test(item.checksum)));
  const server = read("server.js");
  assert.ok(server.indexOf("services.migrations.init") < server.indexOf("services.config.load"));
  assert.match(read("migrations/20261005_001_core_platform_foundations.js"), /permissions\.roles/);
});

test("feature flags use deterministic rollout and role/user targeting", () => {
  const source = read("services/featureFlags.js");
  assert.match(source, /createHash\("sha256"\)/);
  assert.match(source, /flag\.rollout >= 100/);
  assert.match(source, /flag\.users/);
  assert.match(source, /flag\.roles/);
  assert.match(source, /mongoose\.Types\.ObjectId\.isValid/);
});

test("feature flag review substitutes the actual values in both browser languages", () => {
  const i18n = fs.readFileSync(path.join(root, "public/js/i18n.js"), "utf8");
  const cases = {
    flag_review: { key: "beta-dashboard" },
    flag_review_rollout: { before: "15%", after: "45%" },
    flag_review_roles: { before: "operator", after: "admin" },
    flag_review_users: { before: 2, after: 4 }
  };
  for (const lang of ["vi", "en"]) {
    const labels = require("../../locales/" + lang + ".json").admin_roadmap;
    const messages = Object.fromEntries(Object.keys(cases).map(key => ["admin_roadmap." + key, labels[key]]));
    const window = { __appI18nBootstrap: { lang, messages } };
    vm.runInNewContext(i18n, { window, document: { title: "ISMD5", documentElement: { lang } } });
    for (const [key, vars] of Object.entries(cases)) {
      const label = window.App.t("admin_roadmap." + key, vars);
      assert.doesNotMatch(label, /[{}]/);
      for (const value of Object.values(vars)) assert.ok(label.includes(String(value)));
    }
  }
});

test("incident center groups logger errors by stable fingerprint instead of duplicating alerts", () => {
  const incidents = require("../../services/incidents");
  const a = incidents.fingerprint({
    message: "request.failed",
    path: "/api/demo",
    method: "GET",
    statusCode: 500,
    error: { name: "Error", message: "boom" }
  });
  const b = incidents.fingerprint({
    message: "request.failed",
    path: "/api/demo",
    method: "GET",
    statusCode: 500,
    error: { name: "Error", message: "boom" }
  });
  const c = incidents.fingerprint({
    message: "request.failed",
    path: "/api/other",
    method: "GET",
    statusCode: 500,
    error: { name: "Error", message: "boom" }
  });
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(read("services/logger.js"), /require\("\.\/incidents"\)[\s\S]*\.capture/);
  assert.match(read("services/incidents.js"), /\$inc: \{ count: 1 \}/);
});

test("core administration API is centralized and audited", () => {
  const index = read("routers/index.js");
  const router = read("routers/coreAdmin.js");
  assert.match(index, /app\.use\("\/api\/admin\/core", require\("\.\/coreAdmin"\)\)/);
  for (const route of [
    "/permissions",
    "/jobs",
    "/events",
    "/modules",
    "/cache",
    "/storage",
    "/retention",
    "/migrations",
    "/features",
    "/incidents"
  ])
    assert.ok(router.includes(route), route);
  assert.match(router, /services\.audit\.record/);
});

test("Metronic core platform UI exposes managed core tabs with DataTables", async () => {
  const ui =
    read("admin-assets/js/core-platform.js") +
    read("admin-assets/js/core-platform-storage.js") +
    read("admin-assets/js/core-platform-incidents.js");
  new vm.Script(ui);
  for (const id of ["permissions", "modules", "cache", "storage", "migrations", "features", "incidents"])
    assert.ok(ui.includes(`["${id}"`), id);
  assert.ok(read("admin-assets/js/admin.js").includes('["retention"'));
  assert.match(ui, /App\.actionMenu/);
  assert.match(ui, /App\.ui\.dataTable/);
  assert.match(ui, /App\.ui\.snapshotTable/);
  assert.match(ui, /btn btn-sm btn-primary/);
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  const adminView = await require("ejs").renderFile(path.join(root, "views/themes/default/users/content.ejs"), {
    lang: "vi",
    t: key => key
  });
  assert.match(admin, /core: async/);
  assert.match(ui, /window\.AdminNavigation\.overview/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "locales/vi.json"), "utf8")).admin.core, "Hệ thống nâng cao");
  for (const id of ["analytics", "users", "commerce", "site", "system", "core", "addons"])
    assert.match(adminView, new RegExp('data-admin-tab="' + id + '"'));
  for (const id of ["wallets", "deposits", "affiliate"])
    assert.doesNotMatch(adminView, new RegExp('data-admin-tab="' + id + '"'));
  assert.match(admin, /\["audit", App\.t\("frontend.admin.audit_logs"\)/);
  assert.match(admin, /\["emails", App\.t\("admin.emails"\)/);
  assert.match(admin, /\["notifications", App\.t\("frontend.website.user_notifications_tab"\)/);
  assert.match(admin, /\["layout", App\.t\("admin.layout"\)/);
  assert.doesNotMatch(adminView, /\/js\/core-platform\.js/);
  assert.match(admin, /loadScripts\(\["\/api\/admin\/assets\/js\/core-platform\.js", \.\.\.dependencies\]\)/);
});

test("Task Center system event timeline correlates requests, actors and resources with deep links", () => {
  const model = read("models/CoreEvent.js");
  const events = read("services/eventBus.js");
  const context = read("middleware/requestContext.js");
  const ui = read("admin-assets/js/task-center-operations.js");
  const migration = read("migrations/20261006_001_event_timeline.js");

  for (const field of ["requestId", "correlationId", "actor", "resource"]) assert.ok(model.includes(field), field);
  assert.match(context, /requestScope/);
  assert.match(events, /requestScope/);
  assert.match(events, /resourceType/);
  assert.match(events, /retention\.days\("coreEvents"\)/);
  assert.match(ui, /frontend\.core_platform\.event_timeline/);
  assert.match(ui, /requestId/);
  assert.match(ui, /correlationId/);
  assert.match(ui, /resourceType/);
  assert.match(ui, /tab=audit&requestId=/);
  assert.match(ui, /coreTab=incidents&focus=/);
  assert.match(ui, /tab=tasks&task=/);
  assert.match(migration, /resource\.type_1_resource\.id_1_createdAt_-1/);
});

test("addon host receives core platform services through the shared capability surface", () => {
  const source = read("services/addons/native.js");
  for (const service of ["permissions", "events", "features", "incidents"])
    assert.match(
      source,
      new RegExp(
        service +
          ': require\\("\\.\\.\\/' +
          {
            permissions: "permissionEngine",
            events: "eventBus",
            features: "featureFlags",
            incidents: "incidents"
          }[service] +
          '"\\)'
      )
    );
  assert.match(source, /permissions\.has\("jobs:enqueue"\)/);
  assert.match(source, /require\("\.\/jobs"\)\(doc\._id, limits\)/);
  assert.match(read("services/addons/jobs.js"), /queue\.enqueue/);
  assert.match(source, /permissions\.has\("cron:manage"\)/);
  assert.match(source, /cronTimers\.size >= limits\.cronEntries/);
});
