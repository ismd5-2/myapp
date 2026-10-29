const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Internet tools Part 4 addon packages are installable examples", async () => {
  for (const id of ["hash-generator", "uuid-generator", "password-generator", "jwt-decoder"]) {
    assert.equal(example.has(id), true);
    const parsed = await pkg.inspect(await example(id));
    assert.equal(parsed.manifest.id, id);
    assert.equal(parsed.manifest.version, "1.2.0");
    assert.deepEqual(parsed.manifest.permissions, []);
    assert.ok(parsed.files.has(parsed.manifest.display.assets[0]));
  }
});

test("Security client utility bundle parses and keeps sensitive operations local", () => {
  const ui = read("examples/addons/_shared/assets/security-client-tools.js");
  assert.doesNotThrow(() => new Function(ui));

  assert.match(ui, /crypto\.subtle\.digest/);
  assert.match(ui, /function md5\(/);
  assert.match(ui, /"SHA-1"/);
  assert.match(ui, /"SHA-256"/);
  assert.match(ui, /"SHA-512"/);
  assert.match(ui, /crypto\.randomUUID\(\)/);
  assert.match(ui, /crypto\.getRandomValues/);
  assert.match(ui, /nanoId/);
  assert.match(ui, /decodeBase64Url/);
  assert.match(ui, /Signature not verified|Chưa xác minh chữ ký/);
  assert.equal(
    JSON.parse(read("examples/addons/hash-generator/addon.json")).limits.find(item => item.key === "hashFileBytes")
      .default,
    20971520
  );
  assert.match(ui, /App\.actionMenu/);
  assert.match(ui, /App\.actionNotice/);
  assert.doesNotMatch(ui, /App\.request/);
  assert.doesNotMatch(ui, /fetch\(/);
});

test("Part 4 loaders all use the shared client security bundle", () => {
  for (const id of ["hash-generator", "uuid-generator", "password-generator", "jwt-decoder"]) {
    const loader = read("examples/addons/" + id + "/ui.js");
    assert.match(loader, /SecurityClientTools/);
    assert.match(loader, /\/assets\/assets\/security-client-tools\.js/);
  }
});
