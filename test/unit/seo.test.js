const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const seo = require("../../routers/seo");

test("crawler metadata exposes only public homepage and honors configured origin, not request Host", async () => {
  const old = globalThis.configs,
    oldUrl = process.env.APP_URL;
  globalThis.configs = {
    setup_completed: true,
    site_url: "https://example.com/ignored?x=1",
    google_search_console_verification: "google0123456789abcdef.html"
  };
  process.env.APP_URL = "https://fallback.example";
  const app = express();
  app.use(seo);
  app.get("/", (req, res) => res.send("<html><head><title>Home</title></head><body>Public profile</body></html>"));
  app.use((req, res) => res.status(404).send("Missing"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const robots = await fetch(base + "/robots.txt", { headers: { Host: "attacker.example" } });
    assert.equal(robots.status, 200);
    assert.match(await robots.text(), /^User-agent: \*\nAllow: \/\nSitemap: https:\/\/example.com\/sitemap.xml\n$/);
    const map = await fetch(base + "/sitemap.xml");
    assert.equal(map.status, 200);
    assert.match(map.headers.get("content-type"), /application\/xml/);
    const xml = await map.text();
    assert.match(xml, /<loc>https:\/\/example.com\/<\/loc>/);
    assert.equal((xml.match(/<loc>/g) || []).length, 1);
    for (const path of [
      "/admin",
      "/api/admin/users",
      "/auth/login",
      "/profile",
      "/wallet",
      "/shop",
      "/affiliate",
      "/r/test",
      "/setup"
    ]) {
      const r = await fetch(base + path);
      assert.equal(r.headers.get("x-robots-tag"), "noindex, nofollow");
    }
    const home = await fetch(base + "/?utm_source=google");
    assert.equal(home.headers.get("x-robots-tag"), null);
    assert.equal(home.headers.get("link"), '<https://example.com/>; rel="canonical"');
    const file = await fetch(base + "/google0123456789abcdef.html");
    assert.equal(file.status, 200);
    assert.equal(await file.text(), "google-site-verification: google0123456789abcdef.html");
    assert.equal((await fetch(base + "/google1111111111111111.html")).status, 404);
    globalThis.configs = { setup_completed: true, site_url: "https://user:secret@bad.example" };
    assert.equal(seo.origin(), "https://fallback.example");
    globalThis.configs = { setup_completed: false };
    assert.equal((await fetch(base + "/sitemap.xml")).status, 503);
    process.env.APP_URL = "invalid";
    globalThis.configs = { setup_completed: true };
    assert.equal((await fetch(base + "/sitemap.xml")).status, 503);
    assert.equal(await (await fetch(base + "/robots.txt")).text(), "User-agent: *\nAllow: /\n");
  } finally {
    await new Promise(r => server.close(r));
    globalThis.configs = old;
    if (oldUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = oldUrl;
  }
});
