const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const script = path.resolve(__dirname, "../../scripts/android-native-a4-device-gate.sh");
const cert = require("../../android/native/review-certificate.json").sha256.replaceAll(":", "").toLowerCase();

function fixture(
  t,
  { signer = cert, packageName = "com.ismd5.app", devices = "emulator-5554 device", boot = "1" } = {}
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "native-a4-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sdk = path.join(root, "sdk");
  fs.mkdirSync(path.join(sdk, "build-tools/35.0.0"), { recursive: true });
  fs.mkdirSync(path.join(sdk, "platform-tools"), { recursive: true });
  const calls = path.join(root, "calls");
  function executable(file, body) {
    fs.writeFileSync(file, "#!/bin/sh\n" + body + "\n", { mode: 0o755 });
  }
  executable(path.join(sdk, "build-tools/35.0.0/apksigner"), `echo 'Signer #1 certificate SHA-256 digest: ${signer}'`);
  executable(
    path.join(sdk, "build-tools/35.0.0/aapt"),
    `echo "package: name='${packageName}' versionCode='13' versionName='0.5.1-Morphe'"`
  );
  executable(
    path.join(sdk, "platform-tools/adb"),
    `printf '%s\\n' "$*" >> "$A4_TEST_CALLS"
case "$*" in
  "devices -l") printf '%s\\n' 'List of devices attached' '${devices}';;
  *sys.boot_completed) echo ${boot};;
  *ro.build.version.sdk) echo 35;;
  *ro.product.model) echo Fixture;;
  *ro.product.cpu.abi) echo x86_64;;
  *ro.kernel.qemu) echo 1;;
  *"pm list packages"*) echo package:com.ismd5.app;;
  *"dumpsys package"*) echo 'versionCode=13';;
  *"pm get-app-links"*) echo 'quangit.pro: none';;
  *uninstall*|*install*) echo Success;;
esac`
  );
  const apk = path.join(root, "app.apk");
  const out = path.join(root, "evidence");
  fs.writeFileSync(apk, "fixture APK");
  return {
    out,
    calls: () => (fs.existsSync(calls) ? fs.readFileSync(calls, "utf8") : ""),
    run: (...args) =>
      spawnSync("bash", [script, "--sdk", sdk, "--apk", apk, "--out", out, ...args], {
        encoding: "utf8",
        env: { ...process.env, A4_TEST_CALLS: calls }
      })
  };
}

test("preflight records APK and emulator evidence without installing or claiming verified links", t => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  assert.doesNotMatch(f.calls(), /install|am start|pm clear/);
  const result = JSON.parse(fs.readFileSync(path.join(f.out, "preflight.json"), "utf8"));
  assert.equal(result.device.emulator, true);
  assert.equal(result.mode, "preflight");
  assert.equal(result.certificateSha256, cert);
  assert.match(fs.readFileSync(path.join(f.out, "app-links.txt"), "utf8"), /none/);
});

for (const options of [{ signer: "0".repeat(64) }, { packageName: "com.ismd5.agent" }, { devices: "" }, { boot: "" }]) {
  test("invalid identity or absent authorization blocks fresh install: " + JSON.stringify(options), t => {
    const f = fixture(t, options);
    assert.equal(f.run("--fresh-install").status, 2);
    assert.doesNotMatch(f.calls(), /install|pm clear/);
    assert.equal(fs.existsSync(f.out), false);
  });
}

test("multiple devices require an explicit authorized serial", t => {
  const f = fixture(t, { devices: "emulator-5554 device\nphone device" });
  assert.equal(f.run("--fresh-install").status, 2);
  assert.doesNotMatch(f.calls(), /install/);
});

test("fresh install is explicitly scoped to the native package and a repeat cannot clear data", t => {
  const f = fixture(t);
  assert.equal(f.run("--fresh-install").status, 0);
  assert.match(f.calls(), /-s emulator-5554 uninstall com\.ismd5\.app/);
  assert.match(f.calls(), /-s emulator-5554 install -r/);
  assert.doesNotMatch(f.calls(), /com\.ismd5\.agent|pro\.quangit\.app/);
  const before = f.calls();
  assert.equal(f.run("--fresh-install").status, 2);
  assert.equal(f.calls(), before);
  assert.match(fs.readFileSync(path.join(f.out, "install.txt"), "utf8"), /INSTALL_PASS/);
});
