"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const app = require("../../services/mobileApp");

const CERT = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, "0").toUpperCase()).join(":");

test("mobile TWA normalizer accepts real certificate format and locks the native package", () => {
  assert.deepEqual(app.normalize({ fingerprints: [CERT.toLowerCase(), CERT] }), {
    packageName: "pro.quangit.app",
    fingerprints: [CERT],
    applyMode: "on-launch",
    checkMode: "on-launch"
  });
  assert.throws(() => app.normalize({ fingerprints: ["AA:BB"] }));
  assert.throws(() => app.normalize({ fingerprints: [CERT], packageName: "com.attacker.app" }));
  assert.throws(() => app.normalize({ fingerprints: [CERT], applyMode: "background" }));
  assert.throws(() => app.normalize({ fingerprints: Array(6).fill(CERT) }));
});

test("public assetlinks keeps all URL bindings and isolates the approved credential signer", async () => {
  const old = globalThis.configs;
  const original = process.env.PASSKEY_NATIVE_ENABLED;
  process.env.PASSKEY_NATIVE_ENABLED = "false";
  const web = express();
  // Router imports the optional S3 driver; isolate this test from cloud SDK installation.
  for (const name of ["../../services/storage", "../../services/storageS3"]) {
    const id = require.resolve(name);
    require.cache[id] = { id, filename: id, loaded: true, exports: {} };
  }
  web.use(require("../../routers/pwa"));
  const server = await new Promise(resolve => {
    const http = web.listen(0, "127.0.0.1", () => resolve(http));
  });
  try {
    const base = "http://127.0.0.1:" + server.address().port;
    globalThis.configs = {};
    const empty = await fetch(base + "/.well-known/assetlinks.json");
    assert.equal(empty.status, 200);
    assert.match(empty.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await empty.json(), [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "com.ismd5.app",
          sha256_cert_fingerprints: [
            require("../../android/native/debug-certificate.json").sha256,
            require("../../android/native/review-certificate.json").sha256,
            require("../../android/native/review-certificate.json").nativeSha256
          ]
        }
      }
    ]);

    globalThis.configs = { mobile_android_twa: { fingerprints: [CERT] } };
    const link = await fetch(base + "/.well-known/assetlinks.json");
    assert.equal(link.status, 200);
    const links = await link.json();
    assert.equal(links.length, 2);
    assert.equal(links[1].target.package_name, "com.ismd5.app");
    assert.deepEqual(links[1].target.sha256_cert_fingerprints, [
      require("../../android/native/debug-certificate.json").sha256,
      require("../../android/native/review-certificate.json").sha256,
      require("../../android/native/review-certificate.json").nativeSha256
    ]);
    assert.deepEqual(links.slice(0, 1), [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "pro.quangit.app",
          sha256_cert_fingerprints: [CERT]
        }
      }
    ]);
    process.env.PASSKEY_NATIVE_ENABLED = "true";
    const enabled = await (await fetch(base + "/.well-known/assetlinks.json")).json();
    assert.deepEqual(enabled.slice(0, 2), links);
    assert.deepEqual(enabled[2], {
      relation: ["delegate_permission/common.get_login_creds"],
      target: {
        namespace: "android_app",
        package_name: "com.ismd5.app",
        sha256_cert_fingerprints: [require("../../android/native/review-certificate.json").nativeSha256]
      }
    });
    const release = await fetch(base + "/api/mobile/version");
    assert.match(release.headers.get("cache-control"), /no-store/);
    const data = await release.json();
    assert.equal(data.status, true);
    assert.equal(data.data.applyMode, "on-launch");
    assert.equal(data.data.webContent, "network-first");
    assert.equal(JSON.stringify(data).includes(CERT), false);
  } finally {
    if (original === undefined) delete process.env.PASSKEY_NATIVE_ENABLED;
    else process.env.PASSKEY_NATIVE_ENABLED = original;
    globalThis.configs = old;
    await new Promise(resolve => server.close(resolve));
  }
});

test("Android TWA packaging and Admin mobile view use consistent package and i18n", () => {
  const root = path.join(__dirname, "../..");
  const twa = JSON.parse(fs.readFileSync(path.join(root, "android/twa/twa-manifest.json"), "utf8"));
  assert.equal(twa.packageId, app.PACKAGE_NAME);
  assert.equal(twa.startUrl, "/app");
  assert.equal(twa.host, "quangit.pro");
  const admin = fs.readFileSync(path.join(root, "admin-assets/js/admin.js"), "utf8");
  const view = fs.readFileSync(path.join(root, "admin-assets/js/admin/mobile-app.js"), "utf8");
  assert.match(admin, /mobileApp: "settings.read"/);
  assert.match(admin, /"\/api\/admin\/assets\/js\/admin\/mobile-app.js"/);
  assert.match(view, /window.AdminModuleRegistry.define\("mobileApp"/);
  assert.doesNotMatch(view, /\.innerHTML\s*=/);
  for (const lang of ["vi", "en"]) {
    const messages = JSON.parse(fs.readFileSync(path.join(root, "locales", lang + ".json"), "utf8")).mobile_app;
    assert.ok(messages.title && messages.rollback_text && messages.fingerprint_help);
  }
});

test("Native credentials accept only the explicitly enabled build and preserve web origin", () => {
  const service = require("../../services/nativePasskeyOrigin");
  const cert = require("../../android/native/review-certificate.json");
  const originalUrl = process.env.APP_URL;
  const old = process.env.PASSKEY_NATIVE_ENABLED;
  const review = process.env.PASSKEY_NATIVE_REVIEW_ENABLED;
  try {
    delete process.env.PASSKEY_NATIVE_REVIEW_ENABLED;
    delete process.env.PASSKEY_NATIVE_ENABLED;
    const properties = fs.readFileSync(path.join(__dirname, "../../android/native/gradle.properties"), "utf8");
    const host = properties.match(/^defaultSiteHost=(.+)$/m)[1];
    assert.equal(cert.nativeOrigin, "https://" + host);
    process.env.APP_URL = cert.nativeOrigin;
    assert.equal(service.available("native"), true);
    process.env.PASSKEY_NATIVE_ENABLED = "false";
    assert.equal(service.available("native"), false);
    delete process.env.PASSKEY_NATIVE_ENABLED;
    process.env.APP_URL = cert.nativeOrigin + ".invalid";
    const web = "https://example.org";
    const native = { get: () => "native" };
    assert.throws(() => service.origin(native, web), /passkey.unavailable/);
    process.env.PASSKEY_NATIVE_ENABLED = "true";
    assert.deepEqual(service.fingerprints(), [cert.nativeSha256]);
    assert.equal(
      service.origin(native, web),
      "android:apk-key-hash:" + Buffer.from(cert.nativeSha256.replaceAll(":", ""), "hex").toString("base64url")
    );
    assert.equal(service.origin({}, web), web);
    for (const client of ["review", "unknown", cert.nativeSha256]) {
      assert.throws(() => service.origin({ get: () => client }, web), /passkey.unavailable/);
    }
    assert.throws(() => service.origin(native, "http://example.org"), /passkey.unavailable/);
  } finally {
    if (originalUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = originalUrl;
    if (old === undefined) delete process.env.PASSKEY_NATIVE_ENABLED;
    else process.env.PASSKEY_NATIVE_ENABLED = old;
    if (review === undefined) delete process.env.PASSKEY_NATIVE_REVIEW_ENABLED;
    else process.env.PASSKEY_NATIVE_REVIEW_ENABLED = review;
  }
});
