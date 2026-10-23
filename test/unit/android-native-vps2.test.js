const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const script = path.resolve(__dirname, "../../scripts/android-native-vps2.sh");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-builder-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  const sdk = path.join(root, "sdk");
  fs.mkdirSync(bin);
  for (const folder of ["platforms/android-36", "build-tools/35.0.0", "platform-tools"]) {
    fs.mkdirSync(path.join(sdk, folder), { recursive: true });
  }
  fs.writeFileSync(path.join(sdk, "platforms/android-36/android.jar"), "fixture");
  function executable(file, text) {
    fs.writeFileSync(file, "#!/bin/sh\n" + text + "\n", { mode: 0o755 });
  }
  executable(path.join(bin, "java"), "echo 'openjdk version \"17.0.1\"' >&2");
  executable(path.join(bin, "javac"), "exit 0");
  executable(
    path.join(bin, "keytool"),
    'case " $* " in *" -list "*) echo PrivateKeyEntry;; *) printf wrong-certificate;; esac'
  );
  const gradle = path.join(bin, "gradle");
  const marker = path.join(root, "build-started");
  executable(gradle, 'if [ "$1" = --version ]; then echo "Gradle 8.13"; else touch "$NATIVE_TEST_MARKER"; exit 99; fi');
  for (const file of ["build-tools/35.0.0/apksigner", "build-tools/35.0.0/aapt", "platform-tools/adb"]) {
    executable(path.join(sdk, file), "exit 0");
  }
  const key = path.join(root, "missing.keystore");
  const env = {
    ...process.env,
    PATH: bin + path.delimiter + process.env.PATH,
    ANDROID_HOME: sdk,
    NATIVE_GRADLE_BIN: gradle,
    NATIVE_WORK_ROOT: path.join(root, "work"),
    NATIVE_KEYSTORE_FILE: key,
    NATIVE_KEYSTORE_PASSWORD: "fixture-password-never-print",
    NATIVE_TEST_MARKER: marker
  };
  return { root, key, marker, run: (...args) => spawnSync("bash", [script, ...args], { env, encoding: "utf8" }) };
}

test("missing A3 key stops before Gradle build and does not create a replacement", t => {
  const f = fixture(t);
  const result = f.run("build", "a3");
  assert.equal(result.status, 2);
  assert.match(result.stdout, /TOOLCHAIN_READY/);
  assert.match(result.stderr, /Signing key unavailable for profile=a3/);
  assert.equal(fs.existsSync(f.key), false);
  assert.equal(fs.existsSync(f.marker), false);
  assert.equal(fs.existsSync(path.join(f.root, "work")), false);
  assert.doesNotMatch(result.stdout + result.stderr, /fixture-password-never-print/);
});

test("wrong signing certificate is rejected before build and leaves key bytes intact", t => {
  const f = fixture(t);
  fs.writeFileSync(f.key, "fixture-existing-key", { mode: 0o600 });
  const result = f.run("build", "review");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Signing certificate mismatch/);
  assert.equal(fs.readFileSync(f.key, "utf8"), "fixture-existing-key");
  assert.equal(fs.existsSync(f.marker), false);
  assert.doesNotMatch(result.stdout + result.stderr, /fixture-password-never-print/);
});

test("an unknown signing profile cannot fall through to a debug build", t => {
  const f = fixture(t);
  const result = f.run("build", "twa");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown signing profile/);
  assert.equal(fs.existsSync(f.marker), false);
});
