const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const createApp = require("../../app");

test("PWA metadata and icons are public, configured and available before auth/setup guards", async t => {
  const previous = globalThis.configs;
  globalThis.configs = Object.freeze({
    setup_completed: false,
    maintenance: true,
    app_name: "Example Portal",
    site_description: "Example description",
    pwa_icon_version: 99,
    smtp_password: "must-not-be-exposed"
  });
  t.after(() => {
    globalThis.configs = previous;
  });
  const server = createApp().listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const res = await fetch(base + "/manifest.webmanifest", { redirect: "manual" });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /application\/manifest\+json/);
  const manifest = await res.json();
  assert.equal(manifest.name, "Example Portal");
  assert.equal(manifest.description, "Example description");
  assert.equal(manifest.id, "/");
  assert.equal(manifest.start_url, "/app");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  assert.doesNotMatch(JSON.stringify(manifest), /smtp|must-not-be-exposed/);
  for (const size of [192, 512]) {
    const icon = manifest.icons.find(item => item.sizes === size + "x" + size);
    assert.ok(icon);
    assert.match(icon.src, new RegExp("\\?v=99$"));
    const response = await fetch(base + icon.src);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /image\/png/);
    const png = Buffer.from(await response.arrayBuffer());
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
  const apple = await fetch(base + "/pwa/apple-touch-icon.png?v=99");
  assert.equal(apple.status, 200);
  assert.match(apple.headers.get("content-type"), /image\/png/);

  const sw = await fetch(base + "/sw.js", { redirect: "manual" });
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get("content-type"), /javascript/);
  assert.equal(sw.headers.get("cache-control"), "no-cache");
  const offline = await fetch(base + "/pwa/offline.html");
  assert.equal(offline.status, 200);
  assert.match(await offline.text(), /location.reload/);

  globalThis.configs = Object.freeze({ setup_completed: true });
  for (const route of ["/", "/auth/login", "/auth/register", "/auth/forgot-password"]) {
    const page = await fetch(base + route, { redirect: "manual" });
    assert.equal(page.status, 200, route);
    const html = await page.text();
    assert.match(html, /rel="manifest" href="\/manifest.webmanifest\?v=1"/, route);
    assert.match(html, /src="\/js\/pwa.js" defer/, route);
  }
});

test("configured PWA icon routes serve persisted site-upload icons", async t => {
  const previous = globalThis.configs;
  const root = path.resolve(__dirname, "../..");
  const uploads = path.join(root, "public", "uploads", "site");
  const files = {
    pwa_icon_192: "test-pwa-192.png",
    pwa_icon_512: "test-pwa-512.png",
    pwa_apple_icon: "test-pwa-apple.png"
  };
  fs.mkdirSync(uploads, { recursive: true });
  fs.copyFileSync(path.join(root, "public", "pwa", "icon-192.png"), path.join(uploads, files.pwa_icon_192));
  fs.copyFileSync(path.join(root, "public", "pwa", "icon-512.png"), path.join(uploads, files.pwa_icon_512));
  fs.copyFileSync(path.join(root, "public", "pwa", "icon-192.png"), path.join(uploads, files.pwa_apple_icon));
  globalThis.configs = Object.freeze({
    setup_completed: false,
    app_name: "Configured PWA",
    pwa_icon_version: 123,
    ...Object.fromEntries(Object.entries(files).map(([key, value]) => [key, "/uploads/site/" + value]))
  });
  t.after(() => {
    globalThis.configs = previous;
    for (const value of Object.values(files)) fs.rmSync(path.join(uploads, value), { force: true });
  });

  const server = createApp().listen(0, "127.0.0.1");
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + server.address().port;

  const manifest = await (await fetch(base + "/manifest.webmanifest")).json();
  assert.match(manifest.icons[0].src, /\?v=123$/);
  for (const route of ["/pwa/icon-192.png", "/pwa/icon-512.png", "/pwa/apple-touch-icon.png"]) {
    const response = await fetch(base + route);
    assert.equal(response.status, 200, route);
    assert.equal(response.headers.get("cache-control"), "no-cache", route);
    assert.match(response.headers.get("content-type"), /image\/png/, route);
  }
});
