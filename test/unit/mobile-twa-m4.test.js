"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const preflight = require("../../scripts/mobile-twa-check");

const root = path.resolve(__dirname, "../..");
test("TWA M4 source checks hold package, launch and offline policy constant", () => {
  const twa = preflight.checkSource();
  assert.equal(twa.packageId, "pro.quangit.app");
  assert.equal(twa.startUrl, "/app");
  assert.equal(twa.minSdkVersion, 24); // androidbrowserhelper 2.7.4 minimum API level
  assert.equal(twa.appVersionCode, 1);
  assert.equal(twa.fullScopeUrl, "https://quangit.pro/");
});

test("TWA URLs share one validated build hostname, preserving the signed package", () => {
  const custom = preflight.checkSource("MySite.example.org");
  assert.equal(custom.packageId, preflight.checkSource().packageId);
  for (const key of ["webManifestUrl", "fullScopeUrl", "iconUrl", "maskableIconUrl"])
    assert.equal(new URL(custom[key]).origin, "https://mysite.example.org");
  for (const bad of ["https://evil.example", "user@site.example", "host:443", "site.example/path", "not a host"])
    assert.throws(() => preflight.checkSource(bad));
});

test("Android TWA workflow is manual and separates QA debug from release signing", () => {
  const workflow = fs.readFileSync(path.join(root, ".github/workflows/android-twa.yml"), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^\s+(?:push|pull_request|schedule):/m);
  assert.match(workflow, /android-actions\/setup-android@v4/);
  assert.match(workflow, /packages: "platform-tools"/);
  assert.doesNotMatch(workflow, /setup-android@v3/);
  assert.match(workflow, /qa_debug/);
  assert.match(workflow, /release_signed/);
  assert.match(workflow, /node scripts\/mobile-twa-check\.js --live/);
  assert.match(workflow, /gradlew --no-daemon assembleDebug/);
  assert.match(workflow, /@bubblewrap\/cli@1\.27\.0/);
  assert.match(workflow, /ANDROID_TWA_KEYSTORE_BASE64/);
  assert.match(workflow, /ANDROID_TWA_KEYSTORE_PASSWORD/);
  assert.match(workflow, /ANDROID_TWA_KEY_PASSWORD/);
  assert.match(workflow, /upload-artifact@v4/);
  assert.doesNotMatch(workflow, /play publish/);
});

test("M4 service worker cache bypass snippet is scoped to /sw.js only", () => {
  const nginx = fs.readFileSync(path.join(root, "ops/mobile/nginx-sw.conf"), "utf8");
  assert.match(nginx, /location = \/sw\.js/);
  assert.match(nginx, /proxy_cache off/);
  assert.match(nginx, /no-cache, no-store, must-revalidate/);
  assert.doesNotMatch(nginx, /location = \/api/);
});
