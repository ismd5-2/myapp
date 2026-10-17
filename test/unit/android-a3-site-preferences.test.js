"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("native website editor exposes only bounded appearance fields, never maintenance or financial settings", () => {
  const core = read("android/native/core/src/main/kotlin/com/ismd5/core/NativeApi.kt");
  const start = core.indexOf("@Synchronized fun updateSitePreferences");
  const end = core.indexOf("data class NativeStatus", start);
  assert.ok(start > 0 && end > start);
  const update = core.slice(start, end);
  for (const field of ["appName", "description", "theme", "pageLoader", "language"])
    assert.match(update, new RegExp('changed\\["' + field + '"\\]'));
  for (const dangerous of [
    "maintenance",
    "singleLoginSession",
    "requireEmailVerification",
    "announcementContent",
    "smtpPassword"
  ])
    assert.doesNotMatch(update, new RegExp('changed\\["' + dangerous + '"\\]'));
  assert.match(update, /val latest = SitePreferences\.from\(request\("\/api\/admin\/site-settings"\)\)/);
  assert.match(update, /if \(latest != before\) throw SiteSettingsConflict\(\)/);
  assert.match(update, /method = "PUT"/);
  assert.match(update, /if \(saved != after\) throw ProtocolFailure\(\)/);
});

test("website editor is gated by settings.write and current session", () => {
  const main = read("android/native/app/src/main/java/com/ismd5/app/MainActivity.kt");
  const ui = read("android/native/app/src/main/java/com/ismd5/app/AdminDashboard.kt");
  assert.match(main, /!verified\.admin\.can\("settings\.write"\) \|\| current\.busy/);
  assert.match(main, /current\.adminContent\?\.sitePreferences \?: return/);
  assert.match(ui, /section == AdminSection\.SITE && access\.can\("settings\.write"\)/);
  assert.match(ui, /SiteSettingsEditor\(sitePreferences, busy, updateSitePreferences\)/);
  assert.match(ui, /AlertDialog\(/);
  assert.match(ui, /it.length <= 500/);
  assert.match(ui, /listOf\("metronic"/);
});

test("website editor locale keys exist in vi/en and preserve package", () => {
  const ids = [
    "admin_site_preferences",
    "admin_site_description",
    "admin_site_saved",
    "admin_theme_auto",
    "admin_theme_light",
    "admin_theme_dark",
    "admin_loader_default",
    "admin_loader_skeleton",
    "admin_language_vi",
    "admin_language_en",
    "admin_save_preferences",
    "admin_confirm_preferences",
    "admin_confirm_preferences_help"
  ];
  for (const lang of ["values", "values-vi"]) {
    const xml = read("android/native/app/src/main/res/" + lang + "/strings.xml");
    for (const key of ids) assert.ok(xml.includes('name="' + key + '"'), lang + ":" + key);
  }
  assert.match(read("android/native/app/build.gradle"), /applicationId 'com\.ismd5\.app'/);
  assert.match(read("android/native/app/build.gradle"), /versionCode (?:[7-9]|[1-9][0-9]+)/);
});
