"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8");

test("native visitor announcements are explicitly permission gated, no template editor", () => {
  const ui = read("android/native/app/src/main/java/com/ismd5/app/AdminDashboard.kt");
  const vm = read("android/native/app/src/main/java/com/ismd5/app/MainActivity.kt");
  assert.match(ui, /AnnouncementEditor\(announcement, busy, updateAnnouncement\)/);
  assert.match(ui, /if \(current\.format != "text"\)/);
  assert.match(ui, /admin_announcement_template_readonly/);
  assert.match(ui, /access\.can\("settings\.write"\)/);
  assert.match(vm, /!verified\.admin\.can\("settings\.write"\)/);
  assert.match(vm, /before\.format != "text"/);
  assert.match(vm, /catch \(_: SiteSettingsConflict\)/);
});

test("only changed announcement keys are written to the server-protected API", () => {
  const api = read("android/native/core/src/main/kotlin/com/ismd5/core/NativeApi.kt");
  const begin = api.indexOf("@Synchronized fun updateAnnouncement(");
  const end = api.indexOf("data class NativeStatus(", begin);
  assert.ok(begin > 0 && end > begin);
  const flow = api.slice(begin, end);
  assert.match(flow, /SiteAnnouncement\.from\(request\("\/api\/admin\/site-settings"\)\)/);
  assert.match(flow, /if \(latest != before\) throw SiteSettingsConflict\(\)/);
  assert.match(flow, /method = "PUT"/);
  for (const key of ["announcementEnabled", "announcementTitle", "announcementContent"])
    assert.match(flow, new RegExp('put\\("' + key + '"'));
  for (const restricted of ["maintenance", "announcementFormat", "announcementReshow", "loginMethods", "password"])
    assert.doesNotMatch(flow, new RegExp('put\\("' + restricted + '"'));
  assert.doesNotMatch(flow, /\/api\/admin\/seo|\.delete\(/);
  const grants = require("../../services/permissionEngine");
  assert.equal(grants.forRequest({ originalUrl: "/api/admin/site-settings", method: "GET" }), "settings.read");
  assert.equal(grants.forRequest({ originalUrl: "/api/admin/site-settings", method: "PUT" }), "settings.write");
});

test("typed site projection omits template content and is backward compatible", () => {
  const contract = read("android/native/core/src/main/kotlin/com/ismd5/core/AdminContract.kt");
  assert.match(contract, /if \(format == "template"\) return SiteAnnouncement\(enabled, "", "", format, version\)/);
  assert.match(
    contract,
    /val announcement = if \(section == AdminSection\.SITE\) SiteAnnouncement\.from\(data\) else null/
  );
  assert.match(contract, /val announcement: SiteAnnouncement\? = null/);
  assert.match(contract, /it != '\\n' && it != '\\r' && it != '\\t'/);
});

test("announcement labels exist in both locales; native package remains stable", () => {
  const ids = [
    "admin_announcement_heading",
    "admin_announcement_on",
    "admin_announcement_off",
    "admin_announcement_title",
    "admin_announcement_content",
    "admin_announcement_notice",
    "admin_announcement_save",
    "admin_announcement_confirm",
    "admin_announcement_confirm_help",
    "admin_announcement_template_readonly",
    "admin_announcement_saved",
    "admin_announcement_conflict"
  ];
  for (const locale of ["values", "values-vi"]) {
    const xml = read("android/native/app/src/main/res/" + locale + "/strings.xml");
    for (const id of ids) assert.ok(xml.includes('name="' + id + '"'), locale + " " + id);
  }
  const gradle = read("android/native/app/build.gradle");
  assert.match(gradle, /applicationId 'com\.ismd5\.app'/);
  assert.match(gradle, /versionCode (?:9|[1-9][0-9]+)/);
  assert.match(gradle, /versionName '\d+\.\d+\.\d+-Morphe'/);
});
