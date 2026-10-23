const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../../ops/build-center/server.js"), "utf8");
const contract = source.slice(source.indexOf("const OTA_APPS"), source.indexOf("function hotUpdateResponse"));
function fixture(rows) {
  const context = {
    catalog: () => rows,
    DOMAIN: "https://test.quangit.pro",
    ARTIFACTS: "/isolated/artifacts",
    path,
    baseHeaders: () => {},
    send: (res, status, message) => {
      res.status = status;
      res.body = message;
    },
    sendFile: (_req, res, file) => {
      res.status = 200;
      res.file = file;
    }
  };
  vm.createContext(context);
  vm.runInContext(contract, context);
  const request = (url, method = "GET") => {
    const res = {
      setHeader() {},
      writeHead(status) {
        this.status = status;
      },
      end(body) {
        this.body = body;
      }
    };
    res.handled = context.updateResponse({ method }, res, url);
    return res;
  };
  return request;
}
function row(name, code, packageName = "com.ismd5.app", source = "build") {
  return {
    name,
    code,
    package: packageName,
    source,
    group: "apk",
    version: "0.5.0-Morphe",
    sha256: "a".repeat(64),
    bytes: 123456
  };
}

test("native update feed selects only its allowlisted package and build artifacts", () => {
  const request = fixture([
    row("ismd5-native-0.5.0-morphe-debug.apk", 12),
    row("ismd5-native-0.5.1-morphe-debug.apk", 13),
    row("ismd5-native-9.9.9-morphe-debug.apk", 999, "com.ismd5.app", "upload"),
    row("unrelated.apk", 999),
    row("notifyvn-9.9.9-debug.apk", 999, "com.ismd5.notifyvn"),
    row("ismd5-android-agent-9.9.9-debug.apk", 999, "com.ismd5.agent")
  ]);
  const response = request("/api/updates/native/latest.json");
  assert.equal(response.status, 200);
  const release = JSON.parse(response.body);
  assert.equal(release.packageName, "com.ismd5.app");
  assert.equal(release.versionCode, 13);
  assert.equal(release.apkUrl, "https://test.quangit.pro/api/updates/native/ismd5-native-0.5.1-morphe-debug.apk");
  assert.equal(release.sha256, "a".repeat(64));
  assert.equal(release.sizeBytes, 123456);
  assert.equal(request("/api/updates/native/latest.json", "HEAD").body, "");
});

test("native APK transport cannot expose uploads, foreign packages or arbitrary paths", () => {
  const file = "ismd5-native-0.5.0-morphe-debug.apk";
  const request = fixture([row(file, 12)]);
  const valid = request("/api/updates/native/" + file);
  assert.equal(valid.file, "/isolated/artifacts/" + file);
  assert.equal(request("/api/updates/native/secret.apk").status, 404);
  assert.equal(request("/api/updates/native/../secret.apk").handled, false);
  assert.equal(request("/api/updates/native/latest.json", "POST").handled, false);
  assert.equal(fixture([row(file, 12, "com.ismd5.agent")])("/api/updates/native/" + file).status, 404);
  assert.equal(fixture([row(file, 12, "com.ismd5.app", "upload")])("/api/updates/native/" + file).status, 404);
});

test("existing NotifyVN and Agent feeds keep their separate package and filename rules", () => {
  const request = fixture([
    row("notifyvn-0.1.13-debug.apk", 14, "com.ismd5.notifyvn"),
    row("ismd5-android-agent-0.6.9-debug.apk", 16, "com.ismd5.agent"),
    row("ismd5-android-agent-0.6.10-morphe-preview.apk", 17, "com.ismd5.agent")
  ]);
  assert.equal(JSON.parse(request("/api/updates/notifyvn/latest.json").body).packageName, "com.ismd5.notifyvn");
  assert.equal(JSON.parse(request("/api/updates/android-agent/latest.json").body).versionCode, 16);
});
