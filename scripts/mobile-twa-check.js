"use strict";
/**
 * M4 Android release preflight. Read-only checks, no Android SDK required.
 * node scripts/mobile-twa-check.js [--live] [--require-trust]
 */
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const ROOT = path.resolve(__dirname, "..");
const TWA = path.join(ROOT, "android/twa/twa-manifest.json");
const DNS_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
function manifest(hostname) {
  const twa = JSON.parse(fs.readFileSync(TWA, "utf8"));
  const host = (hostname || twa.host).toLowerCase();
  assert.ok(host.length <= 253 && DNS_HOST.test(host), "Invalid ISMD5_SITE_HOST");
  if (host !== twa.host) {
    for (const key of ["fullScopeUrl", "webManifestUrl", "iconUrl", "maskableIconUrl"]) {
      const url = new URL(twa[key]);
      assert.equal(url.origin, "https://" + twa.host);
      url.hostname = host;
      twa[key] = url.href;
    }
    twa.host = host;
  }
  return twa;
}
const FINGERPRINT = /^(?:[A-F\d]{2}:){31}[A-F\d]{2}$/;

function checkSource(hostname = process.env.ISMD5_SITE_HOST) {
  const twa = manifest(hostname);
  const HOST = "https://" + twa.host;
  assert.equal(twa.packageId, "pro.quangit.app");
  assert.equal(twa.startUrl, "/app");
  assert.equal(twa.fullScopeUrl, HOST + "/");
  assert.equal(twa.webManifestUrl, HOST + "/manifest.webmanifest");
  assert.equal(twa.signingKey.alias, "android");
  assert.ok(
    Number.isInteger(twa.minSdkVersion) && twa.minSdkVersion >= 24,
    "Android Browser Helper 2.7.4 requires minSdkVersion >= 24"
  );
  assert.ok(twa.appVersionCode > 0 && Number.isSafeInteger(twa.appVersionCode));
  assert.ok(/^\d+\.\d+\.\d+$/.test(twa.appVersion));
  for (const key of ["iconUrl", "maskableIconUrl"]) assert.ok(twa[key].startsWith(HOST + "/pwa/"), key);
  const worker = fs.readFileSync(path.join(ROOT, "public/sw.js"), "utf8");
  assert.match(worker, /request.mode !== "navigate"/);
  assert.match(worker, /return await fetch\(request\)/);
  const manifestRoute = fs.readFileSync(path.join(ROOT, "routers/pwa.js"), "utf8");
  assert.match(manifestRoute, /start_url: "\/app"/);
  assert.match(manifestRoute, /"no-store"/);
  const pwa = fs.readFileSync(path.join(ROOT, "public/js/pwa.js"), "utf8");
  assert.match(pwa, /updateViaCache: "none"/);
  assert.match(pwa, /registration.update\(\)/);
  return twa;
}

async function get(url) {
  const response = await fetch(url, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(12000) });
  return response;
}

async function checkLive({ requireTrust = false } = {}) {
  const HOST = "https://" + checkSource().host;
  const manifestResponse = await get(HOST + "/manifest.webmanifest");
  assert.equal(manifestResponse.status, 200, "manifest status");
  assert.match(manifestResponse.headers.get("content-type") || "", /manifest|json/);
  const manifest = await manifestResponse.json();
  assert.equal(manifest.start_url, "/app");
  assert.equal(manifest.scope, "/");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.some(icon => icon.sizes === "512x512"));
  const iconResponse = await get(HOST + "/pwa/icon-512.png");
  assert.equal(iconResponse.status, 200, "512 icon status");
  assert.match(iconResponse.headers.get("content-type") || "", /image\/png/);
  const icon = new Uint8Array(await iconResponse.arrayBuffer());
  assert.deepEqual([...icon.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);

  const sw = await get(HOST + "/sw.js");
  assert.equal(sw.status, 200, "service worker");
  assert.match(sw.headers.get("cache-control") || "", /no-cache|no-store/);
  const version = await get(HOST + "/api/mobile/version");
  assert.equal(version.status, 200, "version API");
  assert.match(version.headers.get("cache-control") || "", /no-store/);
  const data = (await version.json()).data;
  assert.equal(data.webContent, "network-first");
  assert.equal(data.applyMode, "on-launch");
  assert.equal(data.checkMode, "on-launch");

  const launch = await get(HOST + "/app");
  assert.ok([200, 302].includes(launch.status), "launch availability");
  if (launch.status === 302) assert.match(launch.headers.get("location") || "", /^\/auth\/login/);

  const links = await get(HOST + "/.well-known/assetlinks.json");
  assert.equal(links.status, 200);
  assert.match(links.headers.get("cache-control") || "", /no-store/);
  const trust = await links.json();
  assert.ok(Array.isArray(trust));
  if (requireTrust) assert.ok(trust.length, "App signing SHA-256 not configured in Admin Mobile App");
  for (const item of trust) {
    assert.equal(item.target?.package_name, "pro.quangit.app");
    assert.ok(item.target?.sha256_cert_fingerprints?.every(x => FINGERPRINT.test(x)));
  }
  return { trusted: trust.length > 0, release: data.currentRelease };
}

async function run(args = process.argv.slice(2)) {
  const allowed = ["--live", "--require-trust", "--prepare-build"];
  assert.ok(
    args.every(a => allowed.includes(a)),
    "Unknown option"
  );
  assert.ok(!args.includes("--require-trust") || args.includes("--live"), "--require-trust requires --live");
  const twa = checkSource();
  let live;
  if (args.includes("--live")) live = await checkLive({ requireTrust: args.includes("--require-trust") });
  if (args.includes("--prepare-build") && process.env.ISMD5_SITE_HOST)
    fs.writeFileSync(TWA, JSON.stringify(twa, null, 2) + "\n");
  console.log(
    JSON.stringify({
      status: "PASS",
      packageId: twa.packageId,
      startUrl: twa.startUrl,
      appVersionCode: twa.appVersionCode,
      live: live || "not checked",
      note:
        !live || live.trusted
          ? "Static/mobile release policy validated"
          : "Digital Asset Links is not bound: signed TWA will show browser UI until SHA-256 is configured"
    })
  );
}
if (require.main === module)
  run().catch(err => {
    console.error("M4 preflight failed:", err.message);
    process.exitCode = 1;
  });
module.exports = { checkSource, checkLive, run };
