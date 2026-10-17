"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8");

test("native SEO draft uses server revision and a fixed allowlisted save endpoint", () => {
  const api = read("android/native/core/src/main/kotlin/com/ismd5/core/NativeApi.kt");
  const start = api.indexOf("@Synchronized fun saveSeoDraft(");
  const end = api.indexOf("data class NativeStatus(", start);
  assert.ok(start > -1 && end > start);
  const code = api.slice(start, end);
  assert.match(code, /request\("\/api\/admin\/seo"\)/);
  assert.match(code, /request\("\/api\/admin\/seo\/save", buildJsonObject/);
  assert.match(code, /java\.util\.UUID\.randomUUID\(\)/);
  assert.match(code, /SeoDraftSummary\.from\(current\) != expected/);
  assert.match(code, /"title", JsonPrimitive\(title\)/);
  assert.match(code, /"description", JsonPrimitive\(description\)/);
  assert.doesNotMatch(code, /\/publish|\/restore|previewReceipt|recentAuth|\.delete\(/);
});

test("server SEO policy uses seo.write and protects publishing separately", () => {
  const grants = require("../../services/permissionEngine");
  assert.equal(grants.forRequest({ originalUrl: "/api/admin/seo", method: "GET" }), "seo.read");
  assert.equal(grants.forRequest({ originalUrl: "/api/admin/seo/save", method: "POST" }), "seo.write");
  const router = read("routers/seoAdmin.js");
  assert.match(router, /router\.post\("\/save"/);
  assert.match(router, /router\.post\("\/publish", recentAuth/);
  const backend = read("services/seoManagement.js");
  assert.match(backend, /doc\.revision !== input\.revision/);
  assert.match(backend, /doc\.receipts\.find\(x => x\.key === input\.requestId\)/);
});

test("SEO native UI gates writes, uses draft only and preserves vi/en", () => {
  const vm = read("android/native/app/src/main/java/com/ismd5/app/MainActivity.kt");
  const ui = read("android/native/app/src/main/java/com/ismd5/app/AdminDashboard.kt");
  assert.match(vm, /!verified\.admin\.can\("seo\.write"\)/);
  assert.match(vm, /current\.adminContent\?\.seoDraft|state\.adminContent\?\.seoDraft/);
  assert.match(ui, /section == AdminSection\.SEO && access\.can\("seo\.write"\)/);
  assert.match(ui, /SeoDraftEditor\(seoDraft, busy, saveSeoDraft\)/);
  assert.match(ui, /R\.string\.admin_seo_draft_notice/);
  for (const suffix of ["values", "values-vi"]) {
    const resource = read("android/native/app/src/main/res/" + suffix + "/strings.xml");
    for (const key of [
      "admin_seo_draft_notice",
      "admin_seo_save_draft",
      "admin_seo_conflict",
      "admin_seo_saved",
      "admin_seo_revision",
      "metric_published_revision"
    ])
      assert.ok(resource.includes('name="' + key + '"'), suffix + " " + key);
  }
  assert.match(read("android/native/app/build.gradle"), /applicationId 'com\.ismd5\.app'/);
  assert.match(read("android/native/app/build.gradle"), /versionCode (?:8|9|[1-9][0-9]+)/);
});
