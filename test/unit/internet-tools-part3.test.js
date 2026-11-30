const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Internet tools Part 3 addon packages are installable examples", async () => {
  for (const id of ["redirect-tester", "url-codec", "json-tools", "base64-tools"]) {
    assert.equal(example.has(id), true);
    const parsed = await pkg.inspect(await example(id));
    assert.equal(parsed.manifest.id, id);
    assert.equal(parsed.manifest.version, id === "redirect-tester" ? "1.2.1" : "1.2.0");
    assert.deepEqual(parsed.manifest.permissions, []);
    assert.ok(parsed.files.has(parsed.manifest.display.assets[0]));
  }
});

test("Redirect tester is routed through the SSRF-safe HTTP inspector", () => {
  const router = read("examples/addons/_shared/routers/internetTools.js");
  const ui = read("examples/addons/_shared/assets/internet-tools.js");

  assert.match(router, /"redirect-tester"/);
  assert.match(router, /tools\.httpInspect\(body\.url, \{ maxRedirects: 10, maxBytes: 2048 \}\)/);
  assert.match(ui, /"redirect-tester"/);
  assert.match(ui, /renderRedirects/);
  assert.match(ui, /Redirect chain|Chuỗi chuyển hướng/);
});

test("Client Internet tools parse and keep processing in the browser", () => {
  const ui = read("examples/addons/_shared/assets/client-internet-tools.js");
  assert.doesNotThrow(() => new Function(ui));

  assert.match(ui, /encodeURIComponent/);
  assert.match(ui, /decodeURIComponent/);
  assert.match(ui, /new URL\(/);
  assert.match(ui, /JSON\.parse/);
  assert.match(ui, /JSON\.stringify/);
  assert.match(ui, /sortObject/);
  assert.match(ui, /TextEncoder/);
  assert.match(ui, /TextDecoder/);
  assert.match(ui, /btoa/);
  assert.match(ui, /atob/);
  assert.equal(
    JSON.parse(read("examples/addons/base64-tools/addon.json")).limits.find(item => item.key === "clientFileBytes")
      .default,
    10485760
  );
  assert.match(ui, /App\.actionMenu/);
  assert.match(ui, /App\.actionNotice/);
});

test("Part 3 client addon loaders use the shared client bundle", () => {
  for (const id of ["url-codec", "json-tools", "base64-tools"]) {
    const loader = read("examples/addons/" + id + "/ui.js");
    assert.match(loader, /ClientInternetTools/);
    assert.match(loader, /\/assets\/assets\/client-internet-tools\.js/);
  }
});
