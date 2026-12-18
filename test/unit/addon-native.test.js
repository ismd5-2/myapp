const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");

test("cold core startup does not import addon implementation files or register their models", () => {
  const result = JSON.parse(
    execFileSync(
      process.execPath,
      [
        "-e",
        `require('./app')(); require('./services');
    console.log(JSON.stringify({models:require('mongoose').modelNames(),files:Object.keys(require.cache).filter(p=>p.endsWith('.js')&&(p.includes('/examples/addons/')||p.includes('/addon-data/packages/')))}));`
      ],
      { cwd: path.resolve(__dirname, "../.."), encoding: "utf8" }
    )
  );
  assert.deepEqual(result.files, []);
  for (const name of [
    "AddonQrCode",
    "AddonQrScan",
    "AddonQrFile",
    "ManagedFile",
    "InternetMonitor",
    "Menu",
    "Order",
    "Account",
    "Transaction",
    "Transfer",
    "Job",
    "Provider"
  ])
    assert.ok(!result.models.some(value => value === name || value.endsWith(":" + name)), name);
});
test("official addon ZIPs include their native code and declared browser assets", async () => {
  for (const item of await example.list()) {
    const parsed = await pkg.inspect(await example(item.id));
    for (const file of parsed.manifest.display?.assets || []) assert.ok(parsed.files.has(file), item.id + ": " + file);
    if (parsed.manifest.native) assert.ok(parsed.files.has(parsed.manifest.native.entry));
    assert.ok(!parsed.files.has("bundle.json"));
    if (item.id === "qr-studio") assert.ok(parsed.files.has("models/AddonQrCode.js"));
    if (item.id === "uptime-monitor") assert.ok(parsed.files.has("models/InternetMonitor.js"));
  }
});
test("developer toolbox manifest allows bounded lazy assets without weakening ZIP limits", async () => {
  const toolbox = await example.manifest("developer-toolbox");
  const parsed = pkg.manifest(toolbox);
  assert.equal(parsed.display.assets.length, 35);
  assert.deepEqual(parsed.display.styles, ["assets/workbench.css"]);
  const atLimit = [...parsed.display.assets, ...Array.from({ length: 5 }, (_, i) => `assets/tool-${i}.js`)];
  assert.equal(
    pkg.manifest({ ...toolbox, display: { ...toolbox.display, assets: atLimit } }).display.assets.length,
    40
  );
  assert.throws(() =>
    pkg.manifest({
      ...toolbox,
      display: { ...toolbox.display, assets: [...atLimit, "assets/tool-over-limit.js"] }
    })
  );
  const peer = await example.manifest("personal-notes");
  assert.throws(() =>
    pkg.manifest({ ...peer, display: { assets: Array.from({ length: 21 }, (_, i) => `assets/tool-${i}.js`) } })
  );
  const zip = await example("developer-toolbox");
  const inspected = await pkg.inspect(zip);
  assert.ok(zip.length <= pkg.MAX_ZIP);
  assert.ok([...inspected.files.values()].every(bytes => bytes.length <= 1024 * 1024));
  assert.equal(inspected.manifest.display.assets.length, 35);
  assert.deepEqual(inspected.manifest.display.styles, ["assets/workbench.css"]);
  assert.ok(inspected.files.has("assets/workbench.css"));
});

test("native declarations cannot mount core URLs, use traversing paths or publish undeclared files", async () => {
  const parsed = await pkg.inspect(await example("qr-studio"));
  const definition = parsed.manifest;
  for (const changes of [
    { native: { ...definition.native, entry: "../host.js" } },
    { native: { ...definition.native, routes: [{ prefix: "/api/admin", export: "api", public: false }] } },
    { native: { ...definition.native, routes: [{ prefix: "/api/addons/other-addon", export: "api", public: false }] } },
    { native: { ...definition.native, routes: [{ prefix: "/share/qr/", export: "api", public: true }] } },
    ...["/addons", "/addons/manage", "/addons/catalog", "/addons/restaurant/table", "/addons/restaurant/"].map(
      prefix => ({
        native: { ...definition.native, homepage: undefined, routes: [{ prefix, export: "api", public: true }] }
      })
    ),
    { native: { ...definition.native, homepage: "api" } },
    { native: { ...definition.native, homepage: "undeclared" } },
    { display: { assets: ["../secret.js"] } },
    { display: { assets: [], publicAssets: ["host.js"] } },
    { display: { template: "../../page.ejs" } }
  ])
    assert.throws(() => pkg.manifest({ ...definition, ...changes }));
});
test("public addon aliases are bounded and cannot replace authenticated addon landing pages", async () => {
  const definition = (await pkg.inspect(await example("food-order"))).manifest;
  assert.ok(definition.native.routes.some(r => r.prefix === "/addons/restaurant" && r.public));
  assert.throws(() =>
    pkg.manifest({
      ...definition,
      native: { ...definition.native, routes: [{ prefix: "/addons/restaurant", export: "api", public: false }] }
    })
  );
});

test("native revision treats omitted empty Mongo defaults and hydrated metadata alike without hiding real changes", () => {
  const Addon = require("../../models/Addon"),
    native = require("../../services/addons/native");
  const row = {
    _id: "website-crawler",
    manifest: { id: "website-crawler" },
    digest: "a".repeat(64),
    trust: { source: "official", allowNative: true }
  };
  const document = new Addon(row);
  assert.deepEqual(document.settings, {});
  assert.equal(native.revision(document), native.revision(row));
  assert.equal(native.revision({ ...row, settings: {} }), native.revision(row));
  assert.notEqual(native.revision({ ...row, settings: { mode: "new" } }), native.revision(row));
  assert.notEqual(native.revision({ ...row, trust: { ...row.trust, allowNative: false } }), native.revision(row));
  assert.notEqual(native.revision({ ...row, digest: "b".repeat(64) }), native.revision(row));
});
