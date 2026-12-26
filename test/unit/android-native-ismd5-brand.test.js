"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const walk = dir =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });

test("native package identifier is exactly com.ismd5.app without development suffix", () => {
  const gradle = read("android/native/app/build.gradle");
  const cert = JSON.parse(read("android/native/debug-certificate.json"));
  const manifest = read("android/native/app/src/main/AndroidManifest.xml");
  assert.match(gradle, /applicationId 'com\.ismd5\.app'/);
  assert.match(gradle, /namespace 'com\.ismd5\.app'/);
  assert.doesNotMatch(gradle, /applicationIdSuffix/);
  assert.equal(cert.packageName, "com.ismd5.app");
  assert.match(manifest, /@string\/app_name/);
  assert.match(read("routers/pwa.js"), /package_name: nativeCertificate\.packageName/);
});

test("no legacy visual brand is baked into Android runtime sources or locale strings", () => {
  const files = walk(path.join(root, "android/native/app/src/main"))
    .concat(walk(path.join(root, "android/native/core/src/main")))
    .filter(file => /\.(kt|xml)$/.test(file));
  assert.ok(files.length >= 10);
  for (const file of files) {
    const relative = path.relative(root, file);
    assert.doesNotMatch(fs.readFileSync(file, "utf8"), /quangit/i, relative);
  }
  const vm = read("android/native/app/src/main/java/com/ismd5/app/MainActivity.kt");
  assert.match(vm, /siteName: String = ""/);
  assert.match(vm, /siteName = status\.siteName/);
  assert.doesNotMatch(vm, /TaskDescription\(ui\.siteName\)|NativeUpdatesHost\(ui\.siteName/);
  for (const locale of ["values", "values-vi"]) {
    const xml = read("android/native/app/src/main/res/" + locale + "/strings.xml");
    assert.match(xml, /<string name="app_name">ISMD5<\/string>/);
    assert.doesNotMatch(xml, /quangit|morphe/i);
  }
});

test("the web locale uses the already-supported runtime appName placeholder", () => {
  for (const lang of ["vi", "en"]) {
    const locale = read("locales/" + lang + ".json");
    assert.doesNotMatch(locale, /quangit(?!-release\/)/i);
    assert.match(locale, /{{appName}}/);
  }
  const { translate } = require("../../services/i18n");
  const original = globalThis.configs;
  try {
    for (const appName of ["Test Alpha", "Test Beta"]) {
      globalThis.configs = { ...original, app_name: appName };
      for (const lang of ["vi", "en"]) assert.ok(translate(lang, "mobile.home_title").includes(appName));
    }
  } finally {
    if (original === undefined) delete globalThis.configs;
    else globalThis.configs = original;
  }
  assert.match(read("public/js/i18n.js"), /appName: \(typeof config/);
});

test("only authorized native admins can change the server managed site name", () => {
  const api = read("android/native/core/src/main/kotlin/com/ismd5/core/NativeApi.kt");
  const vm = read("android/native/app/src/main/java/com/ismd5/app/MainActivity.kt");
  const ui = read("android/native/app/src/main/java/com/ismd5/app/AdminDashboard.kt");
  assert.match(api, /request\("\/api\/admin\/site-settings", buildJsonObject/);
  assert.match(api, /method = "PUT"/);
  assert.match(vm, /session\.admin\.can\("settings\.write"\)/);
  assert.match(ui, /access\.can\("settings\.write"\)/);
  assert.match(ui, /AlertDialog\(/);
  assert.doesNotMatch(api, /ignoreTls|hostnameVerifier\s*\{/i);
});
