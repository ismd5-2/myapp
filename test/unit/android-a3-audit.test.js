"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8");

test("native audit uses only audit.read with bounded cursor navigation", () => {
  const api = read("android/native/core/src/main/kotlin/com/ismd5/core/NativeApi.kt");
  const vm = read("android/native/app/src/main/java/com/ismd5/app/MainActivity.kt");
  const contract = read("android/native/core/src/main/kotlin/com/ismd5/core/AdminContract.kt");
  const start = api.indexOf("fun adminAudit(cursor:");
  const end = api.indexOf("fun bootstrap(language:", start);
  const flow = api.slice(start, end);
  assert.ok(start > 0 && end > start);
  assert.match(flow, /require\(cursor\.isEmpty\(\) \|\| Regex/);
  assert.match(flow, /require\(action\.length <= 120/);
  assert.match(flow, /require\(resource\.length <= 80/);
  assert.match(flow, /"limit" to "20"/);
  assert.match(flow, /"cursor" to cursor/);
  assert.match(flow, /"action" to action\.trim\(\)/);
  assert.match(flow, /"resource" to resource\.trim\(\)/);
  assert.match(flow, /"\/api\/admin\/audit"/);
  assert.match(flow, /method = "GET"/);
  assert.doesNotMatch(flow, /method = "POST"|method = "PATCH"|method = "DELETE"/);
  assert.match(vm, /!verified\.admin\.can\("audit\.read"\)/);
  assert.match(vm, /auditCursors\.take\(next\) \+ cursor/);
  assert.match(vm, /cursor in current\.auditCursors/);
  assert.match(vm, /current\.adminContent\?\.audit\?\.entries\?\.firstOrNull/);
  assert.match(contract, /AUDIT\(AdminGroup\.HOME, "audit\.read", "\/api\/admin\/audit"\)/);
  const grants = require("../../services/permissionEngine");
  assert.equal(grants.forRequest({ originalUrl: "/api/admin/audit", method: "GET" }), "audit.read");
  assert.equal(
    grants.forRequest({ originalUrl: "/api/admin/audit/507f1f77bcf86cd799439011", method: "GET" }),
    "audit.read"
  );
});

test("audit typed DTO omits raw metadata and high-risk audit fields", () => {
  const c = read("android/native/core/src/main/kotlin/com/ismd5/core/AdminContract.kt");
  const start = c.indexOf("data class AdminAuditEvent(");
  const end = c.indexOf("data class AdminContent(", start);
  const dto = c.slice(start, end);
  assert.ok(start > 0 && end > start);
  assert.match(dto, /data class AdminAuditPage/);
  assert.match(dto, /val requestId: String/);
  assert.match(dto, /Regex\("\^\[a-fA-F0-9\]\{24\}\$"\)/);
  for (const banned of ["val before:", "val after:", "val metadata:", "val ip:", "val userAgent:", "val secret:"])
    assert.ok(!dto.includes(banned), "Leaking audit field: " + banned);
  const ui = read("android/native/app/src/main/java/com/ismd5/app/AdminDashboard.kt");
  assert.match(ui, /AuditPanel\(data\.audit, auditAction, auditResource, auditIndex/);
  assert.match(ui, /page\.nextCursor != null/);
  assert.match(ui, /if \(section !in setOf\(AdminSection\.USERS, AdminSection\.AUDIT\)\)/);
});

test("audit is localized and native app identity is preserved", () => {
  const keys = [
    "admin_audit_heading",
    "admin_audit_action_filter",
    "admin_audit_resource_filter",
    "admin_audit_apply",
    "admin_audit_details",
    "admin_audit_back",
    "admin_audit_detail_failed",
    "admin_audit_resource",
    "admin_audit_target",
    "admin_audit_time",
    "admin_audit_actor",
    "admin_audit_request"
  ];
  for (const locale of ["values", "values-vi"]) {
    const xml = read("android/native/app/src/main/res/" + locale + "/strings.xml");
    for (const key of keys) assert.ok(xml.includes('name="' + key + '"'), locale + " " + key);
  }
  const gradle = read("android/native/app/build.gradle");
  assert.match(gradle, /applicationId 'com\.ismd5\.app'/);
  assert.match(gradle, /versionCode 12/);
  assert.match(gradle, /versionName '0\.4\.6-A3'/);
});
