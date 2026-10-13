"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { configure } = require("../../scripts/mobile-bubblewrap-config");

test("Bubblewrap CI config is seeded non-interactively with installed SDK and JDK", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "bubblewrap-ci-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const java = path.join(root, "jdk");
  const sdk = path.join(root, "sdk");
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(java, "bin"), { recursive: true });
  fs.mkdirSync(path.join(sdk, "platform-tools"), { recursive: true });
  fs.writeFileSync(path.join(java, "bin/java"), "");

  const out = configure({ HOME: home, JAVA_HOME: java, ANDROID_HOME: sdk });
  assert.equal(out, path.join(home, ".bubblewrap/config.json"));
  assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")), { jdkPath: java, androidSdkPath: sdk });
  assert.equal(fs.statSync(out).mode & 0o777, 0o600);
  assert.equal(configure({ HOME: home, JAVA_HOME: java, ANDROID_HOME: sdk }), out);
});

test("Missing JDK, Android SDK, or runner home fails before Bubblewrap can prompt", () => {
  assert.throws(() => configure({}), /required/);
  assert.throws(
    () => configure({ HOME: "/tmp", JAVA_HOME: "/nonexistent", ANDROID_HOME: "/nonexistent" }),
    /JDK executable/
  );
});

test("Android workflow no longer calls interactive Bubblewrap updateConfig", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../.github/workflows/android-twa.yml"), "utf8");
  assert.match(src, /node scripts\/mobile-bubblewrap-config\.js/);
  assert.doesNotMatch(src, /\$BW" updateConfig/);
  assert.match(src, /CI=1 "\$BW" update --skipVersionUpgrade/);
  assert.match(src, /android-actions\/setup-android@v4/);
});
