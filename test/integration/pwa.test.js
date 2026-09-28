const test = require("node:test");
const assert = require("node:assert/strict");
const createApp = require("../../app");

test("PWA metadata and icons are public, configured and available before auth/setup guards", async t => {
  const previous = globalThis.configs;
  globalThis.configs = Object.freeze({
    setup_completed: false,
    maintenance: true,
    app_name: "Example Portal",
    site_description: "Example description",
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
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  assert.doesNotMatch(JSON.stringify(manifest), /smtp|must-not-be-exposed/);
  for (const size of [192, 512]) {
    const icon = manifest.icons.find(item => item.sizes === size + "x" + size);
    assert.ok(icon);
    const response = await fetch(base + icon.src);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /image\/png/);
    const png = Buffer.from(await response.arrayBuffer());
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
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
    assert.match(html, /rel="manifest" href="\/manifest.webmanifest"/, route);
    assert.match(html, /src="\/js\/pwa.js" defer/, route);
  }
});
