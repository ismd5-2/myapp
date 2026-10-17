"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = filename => fs.readFileSync(path.join(__dirname, "../..", filename), "utf8");

test("native user discovery uses bounded server-side search with access gating", () => {
  const contract = read("android/native/core/src/main/kotlin/com/ismd5/core/AdminContract.kt");
  const api = read("android/native/core/src/main/kotlin/com/ismd5/core/NativeApi.kt");
  const vm = read("android/native/app/src/main/java/com/ismd5/app/MainActivity.kt");
  assert.match(contract, /USERS\(AdminGroup\.HOME, "users\.read", "\/api\/admin\/users", true\)/);
  assert.match(contract, /val users: List<AdminUser> = emptyList\(\)/);
  assert.match(contract, /Regex\("\^\[a-fA-F0-9\]\{24\}\$"\)/);
  assert.match(api, /search\.length <= 100 && search\.none\(Char::isISOControl\)/);
  assert.match(api, /addQueryParameter\("q", search\.trim\(\)\)/);
  assert.match(api, /addQueryParameter\("page", page\.toString\(\)\)/);
  assert.match(api, /addQueryParameter\("limit", "20"\)/);
  assert.match(vm, /!verified\.admin\.can\("users\.read"\)/);
  assert.match(vm, /current\.adminContent\?\.users\?\.firstOrNull \{ it\.id == id \}/);
  assert.match(vm, /userQuery = query, adminPage = 1, adminContent = null/);
});

test("native user activity is GET-only and restricts network paths to ObjectIDs", () => {
  const api = read("android/native/core/src/main/kotlin/com/ismd5/core/NativeApi.kt");
  const first = api.indexOf("fun adminUserActivity(id: String)");
  const last = api.indexOf("fun bootstrap(language:", first);
  const part = api.slice(first, last);
  assert.ok(first > 0 && last > first);
  assert.match(part, /Regex\("\^\[a-fA-F0-9\]\{24\}\$"\)\.matches\(id\)/);
  assert.match(part, /request\("\/api\/admin\/users\/" \+ id \+ "\/activity", method = "GET"\)/);
  assert.doesNotMatch(part, /revoke-sessions|account-control|\/password|\/2fa|method = "POST"/);
  const policy = require("../../services/permissionEngine");
  assert.equal(policy.forRequest({ originalUrl: "/api/admin/users", method: "GET" }), "users.read");
  assert.equal(
    policy.forRequest({ originalUrl: "/api/admin/users/507f1f77bcf86cd799439011/activity", method: "GET" }),
    "users.read"
  );
});

test("user UI uses typed details without raw json and without dangerous actions", () => {
  const ui = read("android/native/app/src/main/java/com/ismd5/app/AdminDashboard.kt");
  const contract = read("android/native/core/src/main/kotlin/com/ismd5/core/AdminContract.kt");
  assert.match(ui, /UsersPanel\(data\.users, userQuery, selectedUser, userActivity, userActivityError/);
  assert.match(ui, /OutlinedButton\(onClick = \{ select\(user\.id\) \}/);
  assert.match(ui, /if \(section !in setOf\(AdminSection\.USERS, AdminSection\.AUDIT\)\) data\.rows\.forEach/);
  assert.match(contract, /data class AdminUserActivity\(/);
  assert.match(contract, /twoFactorActive: Boolean, val twoFactorEnrolled: Boolean/);
  assert.doesNotMatch(ui, /apiKey|secret|sessionToken|passwordReset/);
  for (const locale of ["values", "values-vi"]) {
    const xml = read("android/native/app/src/main/res/" + locale + "/strings.xml");
    for (const label of [
      "admin_user_search",
      "admin_user_details",
      "admin_user_back",
      "admin_user_login_ip",
      "admin_user_activity_error",
      "admin_user_2fa",
      "admin_user_enrolled"
    ])
      assert.ok(xml.includes('name="' + label + '"'), label + " " + locale);
  }
  const gradle = read("android/native/app/build.gradle");
  assert.match(gradle, /applicationId 'com\.ismd5\.app'/);
  assert.match(gradle, /versionCode (?:10|1[1-9]|[2-9][0-9]+)/);
  assert.match(gradle, /versionName '0\.4\.[4-9]+-A3'/);
});
