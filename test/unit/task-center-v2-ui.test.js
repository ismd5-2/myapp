"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const assets = require("../../services/adminBrowserAssets");
const permissions = require("../../services/permissionEngine");
const frontendI18n = require("../../services/frontendI18n");
const ui = fs.readFileSync("admin-assets/js/task-center-v2.js", "utf8");
const headerUI = fs.readFileSync("admin-assets/js/task-center-header.js", "utf8");
const systemTasks = fs.readFileSync("admin-assets/js/system-tasks.js", "utf8");
const systemModule = fs.readFileSync("admin-assets/js/admin/system.js", "utf8");
const adminContent = fs.readFileSync("views/themes/default/users/content.ejs", "utf8");
const adminAccess = fs.readFileSync("admin-assets/js/admin-access.js", "utf8");
const adminRouter = fs.readFileSync("routers/admin.js", "utf8");

test("Task Center v2 assets load through the permission-checked Dashboard registry", () => {
  assert.deepEqual(assets.lookup("js/task-center-v2.js").grants, ["system.read", "tasks.read"]);
  assert.deepEqual(assets.lookup("js/task-center-header.js").grants, ["system.read", "tasks.read"]);
  assert.deepEqual(assets.lookup("js/task-center-live.js").grants, ["system.read", "tasks.read"]);
  assert.deepEqual(assets.lookup("css/task-center-header.css").grants, ["system.read", "tasks.read"]);
  assert.doesNotMatch(adminContent, /api\/admin\/assets\/css\/task-center-header\.css/);
  const verificationIndex = adminAccess.indexOf("window.verifyAdminEntry(root)");
  const stylesheetIndex = adminAccess.indexOf("void loadTaskCenterStylesheet(root).catch(() => {})");
  const adminScriptIndex = adminAccess.indexOf('const entry = "/api/admin/assets/js/admin.js"');
  assert.ok(verificationIndex >= 0 && verificationIndex < stylesheetIndex && stylesheetIndex < adminScriptIndex);
  assert.doesNotMatch(adminAccess.slice(stylesheetIndex, adminScriptIndex), /await loadTaskCenterStylesheet/);
  assert.match(adminAccess, /grants\.some\(grant => \["\*", "system\.read", "tasks\.read"\]\.includes\(grant\)\)/);
  assert.match(systemModule, /js\/system-tasks\.js[\s\S]*?js\/task-center-v2\.js/);
  assert.match(systemModule, /canReadV2: hasGrant\("system\.read"\) \|\| hasGrant\("tasks\.read"\)/);
  assert.match(systemTasks, /window\.renderUnifiedTaskCenterV2/);
  assert.match(systemTasks, /options\.canReadLegacy[\s\S]*?renderLegacySystemTasks/);
});

test("global header and inspector share one permission-scoped realtime watch", () => {
  const admin = fs.readFileSync("admin-assets/js/admin.js", "utf8");
  assert.match(admin, /task-center-live\.js[\s\S]*?task-center-header\.js/);
  assert.match(admin, /mountTaskCenterHeader/);
  const initialViewIndex = admin.indexOf('const initialView = show(initial || "layout", false);');
  const deferredTaskCenterIndex = admin.indexOf(".then(loadTaskCenterHeader)", initialViewIndex);
  assert.ok(initialViewIndex >= 0 && deferredTaskCenterIndex > initialViewIndex);
  assert.match(
    admin.slice(initialViewIndex),
    /void Promise\.resolve\(initialView\)[\s\S]*?\.then\(loadTaskCenterHeader\)/
  );
  assert.match(headerUI, /includeList = isOpen/);
  assert.match(headerUI, /if \(!active\(\) \|\| document\.hidden\) return;/);
  assert.match(headerUI, /if \(!active\(\) \|\| !isOpen \|\| document\.hidden\) return;/);
  assert.match(headerUI, /if \(isOpen\) scheduleRefresh\(\);/);
  assert.match(headerUI, /if \(isOpen\) void refresh\(\);/);
  assert.doesNotMatch(headerUI.slice(headerUI.indexOf("liveRelease = window.TaskCenterLive")), /void refresh\(\)/);
  assert.match(headerUI, /\("system\.read"\) && !hasGrant\("tasks\.read"\)/);
  assert.match(headerUI, /limit: "5"/);
  assert.match(headerUI, /TaskCenterLive\?\.acquire/);
  assert.match(ui, /TaskCenterLive\?\.acquire/);
  assert.match(systemModule, /canSettings: hasGrant\("system\.write"\) \|\| hasGrant\("tasks\.settings"\)/);
  assert.match(ui, /options\.canSettings/);
  assert.match(ui, /button\.dataset\.taskCenterInsight = name/);
  assert.match(ui, /settings: "\/api\/admin\/system\/tasks\/settings"/);
  assert.match(ui, /settingsForm\.dataset\.taskCenterSettings = "1"/);
  assert.match(ui, /notifications\/preview/);
  assert.match(ui, /sample\?\.previewOnly !== true/);
  assert.match(ui, /method: "PUT", body: payload/);
  assert.match(ui, /retentionChoices/);
  assert.match(ui, /settings_notification_note/);
  assert.match(ui, /settings_policy_note/);
  assert.match(ui, /payload\.notificationsEnabled = deliveryToggle\.checked/);
  assert.doesNotMatch(headerUI, /socket\.emit\(["']task-center:watch/);
  assert.doesNotMatch(ui, /socket\.emit\(["']task-center:watch/);
  assert.doesNotMatch(headerUI, /innerHTML\s*=/);
});

test("granular Task Center routes delegate authorization to scoped handlers", () => {
  for (const method of ["GET", "POST", "PUT", "DELETE"]) {
    assert.equal(
      permissions.forRequest({ originalUrl: "/api/admin/system/tasks/list?limit=20", method }),
      null,
      method
    );
  }
  assert.equal(
    permissions.forRequest({ originalUrl: "/api/admin/system/tasks/notifications/preview", method: "GET" }),
    null
  );
  assert.equal(
    permissions.forRequest({
      originalUrl: "/api/admin/system/tasks/0123456789abcdef01234567/diagnostics.zip",
      method: "GET"
    }),
    null
  );
  assert.equal(permissions.forRequest({ originalUrl: "/api/admin/system/health", method: "GET" }), "system.read");
});

test("Task Center settings and preview routes share the dedicated settings grant", () => {
  const previewStart = adminRouter.indexOf('router.get("/system/tasks/notifications/preview"');
  const settingsRead = adminRouter.indexOf('router.get("/system/tasks/settings"');
  const settingsWrite = adminRouter.indexOf('router.put("/system/tasks/settings"');
  const nextRoute = adminRouter.indexOf('router.post("/system/tasks/bulk-actions"', settingsWrite);
  const access = fs.readFileSync("services/tasks/access.js", "utf8");
  assert.ok(
    previewStart >= 0 && settingsRead > previewStart && settingsWrite > settingsRead && nextRoute > settingsWrite
  );
  assert.match(adminRouter.slice(previewStart, settingsRead), /canSettings\(req\.user\)/);
  assert.match(adminRouter.slice(previewStart, settingsRead), /tasks\.notifications\.preview\(\)/);
  assert.match(adminRouter.slice(settingsRead, settingsWrite), /canSettings\(req\.user\)/);
  assert.match(adminRouter.slice(settingsWrite, nextRoute), /canSettings\(req\.user\)/);
  assert.match(access, /permissions\.can\(user, "tasks\.settings"\) \|\| permissions\.can\(user, "system\.write"\)/);
});

test("legacy task deletion keeps archive protections at the handler boundary", () => {
  const start = adminRouter.indexOf('router.delete("/system/tasks/:id"');
  const end = adminRouter.indexOf("\n});", start);
  assert.ok(start >= 0 && end > start);
  const handler = adminRouter.slice(start, end);
  assert.match(handler, /permissions\.can\(req\.user, "system\.write"\)/);
  assert.match(handler, /permissions\.can\(req\.user, "trash\.write"\)/);
  assert.doesNotMatch(handler, /permissionEngine\.can\(req\.user, "system\.read"\)/);
});

test("Task Center v2 keeps list and actions bounded and renders untrusted values as text", () => {
  assert.match(ui, /App\.ui\.remoteTable\(\{/);
  assert.match(ui, /mode: "cursor"/);
  assert.match(ui, /limit: 20/);
  assert.match(ui, /search\.maxLength = 80/);
  assert.match(ui, /selected\.size >= 50/);
  assert.match(ui, /body: \{ action: "archive", ids \}/);
  assert.doesNotMatch(ui, /innerHTML\s*=/);
  assert.match(ui, /TaskCenterLive\?\.acquire/);
  assert.match(ui, /onChanged/);
  assert.match(ui, /detailSectionGeneration/);
  assert.match(ui, /activeOnly=false/);
  assert.match(ui, /lock_waiters_unavailable/);
  assert.match(ui, /lock_state_/);
  assert.match(ui, /diagnostics\.zip/);
  assert.match(ui, /aria-labelledby/);
  assert.match(ui, /aria-pressed/);
  assert.match(ui, /aria-controls/);
  assert.match(ui, /close\.focus\(\{ preventScroll: true \}\)/);
  assert.match(ui, /credentials: "same-origin"/);
  assert.match(ui, /application\/zip/);
  assert.match(ui, /URL\.revokeObjectURL\(url\)/);
  assert.match(ui, /eventItems = eventItems\.concat/);
  for (const action of ["retry", "cancel", "resume", "restore", "rollback", "purge", "deploy", "unlock"])
    assert.doesNotMatch(ui, new RegExp('action: ["\\x27]' + action + '["\\x27]'));
});

test("all Task Center v2 UI messages are included by the scoped frontend catalog", () => {
  const selected = new Set(
    frontendI18n.select(["/api/admin/assets/js/admin.js", "/api/admin/assets/js/admin/system.js"])
  );
  for (const lang of ["en", "vi"]) {
    const dictionary = JSON.parse(fs.readFileSync("locales/" + lang + ".json", "utf8"));
    const group = dictionary.frontend.task_center_v2;
    assert.ok(group.title);
    assert.ok(group.status_rolled_back);
    assert.ok(group.category_infrastructure);
    assert.ok(group.step_status_pending);
    for (const key of Object.keys(group)) assert.ok(selected.has("frontend.task_center_v2." + key), key);
  }
});
