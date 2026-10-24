"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = f => fs.readFileSync(path.resolve(__dirname, "../..", f), "utf8");

test("user name/status controls are granted by users.write and exclude privileged/self targets", () => {
  const vm = read("android/native/app/src/main/java/com/ismd5/app/MainActivity.kt");
  const ui = read("android/native/app/src/main/java/com/ismd5/app/AdminDashboard.kt");
  const api = read("android/native/core/src/main/kotlin/com/ismd5/core/NativeApi.kt");
  assert.match(vm, /!verified\.admin\.can\("users\.write"\)/);
  assert.match(vm, /before\.id == verified\.userId/);
  assert.match(vm, /before\.role != "user"/);
  assert.match(vm, /current\.adminContent\?\.users\?\.none \{ it == before \} != false/);
  assert.match(ui, /selected\.id != actorId/);
  assert.match(ui, /selected\.role == "user" && selected\.active/);
  assert.match(ui, /confirmUser = true/);
  assert.match(ui, /admin_user_confirm_help/);
  assert.match(api, /expected\.role == "user" && expected\.active/);
});

test("user update sends only PATCH of changed fields after preflight and validates identity", () => {
  const api = read("android/native/core/src/main/kotlin/com/ismd5/core/NativeApi.kt");
  const start = api.indexOf("fun updateAdminUser(expected:");
  const end = api.indexOf("fun adminUserActivity(id:", start);
  const section = api.slice(start, end);
  assert.ok(start > 0 && end > start);
  assert.match(section, /adminContent\(AdminSection\.USERS, page, search\)\.users/);
  assert.match(section, /latest != expected/);
  assert.match(section, /put\("name", name\)/);
  assert.match(section, /put\("status", status\)/);
  assert.match(section, /method = "PATCH"/);
  assert.match(section, /result\.id != expected\.id/);
  assert.doesNotMatch(section, /put\("active"|put\("role"|put\("permissions"|revoke-sessions|forcePasswordChange/);
  assert.match(api, /require\(method in setOf\("POST", "PUT", "PATCH"\)\)/);
  const policy = require("../../services/permissionEngine");
  assert.equal(
    policy.forRequest({
      originalUrl: "/api/admin/users/507f1f77bcf86cd799439011",
      method: "PATCH"
    }),
    "users.write"
  );
});

test("edit controls and notices are localized in English and Vietnamese; package stable", () => {
  const ids = [
    "admin_user_edit_heading",
    "admin_user_edit_name",
    "admin_user_edit_status",
    "admin_user_status_active",
    "admin_user_status_disabled",
    "admin_user_save",
    "admin_user_edit_notice",
    "admin_user_confirm",
    "admin_user_confirm_help",
    "admin_user_updated",
    "admin_user_conflict"
  ];
  for (const language of ["values", "values-vi"]) {
    const strings = read("android/native/app/src/main/res/" + language + "/strings.xml");
    for (const id of ids) assert.ok(strings.includes('name="' + id + '"'), language + ":" + id);
  }
  const app = read("android/native/app/build.gradle");
  assert.match(app, /applicationId 'com\.ismd5\.app'/);
  assert.ok(Number(app.match(/versionCode\s+(\d+)/)?.[1]) >= 13);
  assert.match(app, /versionName '\d+\.\d+\.\d+-Morphe'/);
});
