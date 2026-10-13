"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const releaseScript = fs.readFileSync(path.join(root, "scripts/android-twa-release-sign.sh"), "utf8");

test("release workflow calls Gradle-native signing, not Bubblewrap build", () => {
  const workflow = fs.readFileSync(path.join(root, ".github/workflows/android-twa.yml"), "utf8");
  assert.match(workflow, /bash scripts\/android-twa-release-sign\.sh/);
  assert.doesNotMatch(workflow, /bubblewrap" build/);
  assert.match(workflow, /TWA_KEYSTORE_BASE64/);
  assert.match(releaseScript, /assembleRelease bundleRelease/);
  assert.match(releaseScript, /--ks-pass env:BUBBLEWRAP_KEYSTORE_PASSWORD/);
  assert.match(releaseScript, /--key-pass env:BUBBLEWRAP_KEY_PASSWORD/);
  assert.match(releaseScript, /-storepass:env BUBBLEWRAP_KEYSTORE_PASSWORD/);
  assert.match(releaseScript, /-keypass:env BUBBLEWRAP_KEY_PASSWORD/);
  assert.match(releaseScript, /zipalign.*APK_UNSIGNED/);
  assert.match(releaseScript, /apksigner.*verify/);
  assert.match(releaseScript, /jarsigner.*-verify/);
});

test("release signing script validates inputs, builds both artifacts and signs without exposing secrets", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "twa-sign-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const project = path.join(dir, "android/twa");
  const sdk = path.join(dir, "sdk/build-tools/36.0.0");
  const jdk = path.join(dir, "jdk/bin");
  const runner = path.join(dir, "runner");
  for (const folder of [project, sdk, jdk, runner]) fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(runner, "android.keystore"), "mock-keystore");
  const commands = path.join(dir, "commands");
  const sh = (target, contents) => {
    fs.writeFileSync(target, "#!/bin/sh\nset -eu\n" + contents + "\n", { mode: 0o755 });
  };
  sh(
    path.join(project, "gradlew"),
    [
      'echo "gradlew:$*" >> "$TEST_COMMAND_LOG"',
      'test "$*" = "--no-daemon assembleRelease bundleRelease"',
      "mkdir -p app/build/outputs/apk/release app/build/outputs/bundle/release",
      "printf apk > app/build/outputs/apk/release/app-release-unsigned.apk",
      "printf aab > app/build/outputs/bundle/release/app-release.aab"
    ].join("\n")
  );
  sh(
    path.join(sdk, "zipalign"),
    ['echo "zipalign:$*" >> "$TEST_COMMAND_LOG"', 'test "$1" = "-f"', 'cp "$4" "$5"'].join("\n")
  );
  sh(
    path.join(sdk, "apksigner"),
    [
      'echo "apksigner:$*" >> "$TEST_COMMAND_LOG"',
      'if [ "$1" = sign ]; then',
      '  test "$6" = "--ks-pass"',
      '  test "$7" = "env:BUBBLEWRAP_KEYSTORE_PASSWORD"',
      '  test "$8" = "--key-pass"',
      '  test "$9" = "env:BUBBLEWRAP_KEY_PASSWORD"',
      '  shift 9; test "$1" = "--out"; cp "$3" "$2"',
      "fi"
    ].join("\n")
  );
  sh(
    path.join(jdk, "keytool"),
    [
      'echo "keytool:$*" >> "$TEST_COMMAND_LOG"',
      'test "$1" = "-list"',
      'test "$6" = "-storepass:env"',
      'test "$7" = "BUBBLEWRAP_KEYSTORE_PASSWORD"'
    ].join("\n")
  );
  sh(
    path.join(jdk, "jarsigner"),
    [
      'echo "jarsigner:$*" >> "$TEST_COMMAND_LOG"',
      'if [ "$1" = -verify ]; then echo "jar verified."; exit 0; fi',
      'while [ "$1" != -signedjar ]; do shift; done',
      'cp "$3" "$2"'
    ].join("\n")
  );
  const env = {
    ...process.env,
    JAVA_HOME: path.join(dir, "jdk"),
    ANDROID_HOME: path.join(dir, "sdk"),
    RUNNER_TEMP: runner,
    TEST_COMMAND_LOG: commands,
    BUBBLEWRAP_KEYSTORE_PASSWORD: "sensitive-keystore-pass",
    BUBBLEWRAP_KEY_PASSWORD: "sensitive-key-pass"
  };
  const run = spawnSync("bash", [path.join(root, "scripts/android-twa-release-sign.sh")], {
    cwd: dir,
    env,
    encoding: "utf8"
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.ok(fs.statSync(path.join(project, "app-release-signed.apk")).size > 0);
  assert.ok(fs.statSync(path.join(project, "app-release-bundle.aab")).size > 0);
  const output = run.stdout + run.stderr + fs.readFileSync(commands, "utf8");
  assert.match(output, /assembleRelease bundleRelease/);
  assert.match(output, /zipalign/);
  assert.match(output, /jarsigner/);
  assert.match(output, /keytool/);
  assert.match(output, /apksigner/);
  assert.doesNotMatch(output, /sensitive-keystore-pass|sensitive-key-pass/);
});

test("fails before compiling when signing secrets are missing", () => {
  const syntax = spawnSync("bash", ["-n", path.join(root, "scripts/android-twa-release-sign.sh")], {
    encoding: "utf8"
  });
  assert.equal(syntax.status, 0, syntax.stderr);
  const r = spawnSync("bash", [path.join(root, "scripts/android-twa-release-sign.sh")], {
    cwd: root,
    env: {
      HOME: "/tmp",
      JAVA_HOME: "/tmp",
      ANDROID_HOME: "/tmp",
      RUNNER_TEMP: "/tmp",
      BUBBLEWRAP_KEYSTORE_PASSWORD: "",
      BUBBLEWRAP_KEY_PASSWORD: ""
    },
    encoding: "utf8"
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Missing keystore password/);
});
