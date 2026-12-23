const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("sample addon catalog installs directly while manual ZIP upload remains available", () => {
  const router = read("routers/addons.js");
  const managerUi = read("admin-assets/js/addon-manager.js");
  const catalogUi = read("public/js/addon-examples.js");
  const page = read("views/themes/default/addons/examples.ejs");

  new vm.Script(catalogUi);
  assert.match(router, /post\("\/examples\/:id\/install"/);
  assert.match(router, /source: "library"/);
  assert.match(router, /view\.page\("addons\/examples"/);
  assert.match(page, /data-addon-examples/);
  assert.match(catalogUi, /"\/examples\/" \+ encodeURIComponent\(item\.id\) \+ "\/install"/);
  assert.match(catalogUi, /Cài đặt/);
  assert.match(catalogUi, /Cập nhật/);
  assert.match(catalogUi, /Tải ZIP/);
  assert.match(router, /example\.publicHas\(req\.params\.id\)/);
  assert.match(managerUi, /file\.type = "file"/);
  assert.match(managerUi, /file\.accept = "\.zip,application\/zip"/);
  assert.match(managerUi, /examples\.href = "\/addons\/examples"/);
});

test("bundled add-ons keep their package identities, component owners and declared assets", async () => {
  const example = require("../../services/addons/example");
  const groups = require("../../services/addons/groups");
  const pkg = require("../../services/addons/package");
  const folders = fs.readdirSync(path.join(root, "examples/addons"), { withFileTypes: true });
  const ids = folders.filter(entry => entry.isDirectory() && entry.name !== "_shared").map(entry => entry.name);
  const catalog = await example.list();
  const expected = [...catalog.map(item => item.id), ...example.legacyComponents, "process-probe"];
  assert.deepEqual(ids.sort(), expected.sort());

  for (const id of ids) {
    const { manifest, files } = await pkg.inspect(await example(id));
    assert.equal(manifest.id, id);
    const members = [...files.keys()]
      .filter(name => /^components\/[^/]+\/addon\.json$/.test(name))
      .map(name => name.split("/")[1]);
    assert.deepEqual(members.sort(), [...(groups.get(id)?.members || [])].sort(), id);
    for (const member of members) {
      assert.equal(groups.forAddon(member)?.id, id, member);
      const nested = files.get("components/" + member + "/addon.json");
      assert.equal(JSON.parse(nested.toString("utf8")).id, member);
    }
    if (id === "developer-toolbox") {
      const assets = path.join(example.directory(id), "assets");
      for (const name of fs.readdirSync(assets)) {
        const resource = "assets/" + name;
        assert.ok(manifest.display.assets.includes(resource), resource);
        assert.ok(files.get(resource)?.equals(fs.readFileSync(path.join(assets, name))), resource);
      }
    }
  }
});

test("workspace styles ship privately in all 14 refreshed packages without affecting other bundles", async () => {
  const example = require("../../services/addons/example");
  const pkg = require("../../services/addons/package");
  const scopes = new Set([
    "ai-voice-studio",
    "osint",
    "personal-notes",
    "url-shortener",
    "telegram-bot",
    "banking",
    "domain-network",
    "website-monitor",
    "media-studio",
    "api-tools",
    "website-inspector",
    "website-crawler",
    "quick-share",
    "internet-toolbox"
  ]);
  const asset = "assets/tool-space.css";
  const style = fs.readFileSync(path.join(root, "examples/addons/_shared", asset));
  for (const { id } of await example.list()) {
    const definition = await example.manifest(id);
    assert.equal(definition.display?.styles?.includes(asset) || false, scopes.has(id), id);
    if (!scopes.has(id)) continue;
    const parsed = await pkg.inspect(await example(id));
    assert.equal(parsed.files.get(asset)?.equals(style), true, id);
    assert.ok(!parsed.manifest.display.publicAssets.includes(asset), id);
    assert.ok(parsed.manifest.display.assets.includes(asset), id);
    scopes.delete(id);
  }
  assert.equal(scopes.size, 0);
});
