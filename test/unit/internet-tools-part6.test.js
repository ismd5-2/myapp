const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

const ids = ["markdown-editor", "text-tools", "image-tools", "favicon-generator"];

test("Internet tools Part 6 are client-only self-contained addon packages", async () => {
  for (const id of ids) {
    assert.equal(example.has(id), true);
    const parsed = await pkg.inspect(await example(id));
    assert.equal(parsed.manifest.id, id);
    assert.equal(parsed.manifest.version, "1.1.0");
    assert.equal(require("semver").satisfies(require("../../package.json").version, parsed.manifest.core), true);
    assert.deepEqual(parsed.manifest.permissions, []);
    assert.equal(parsed.manifest.native, undefined);
    assert.ok(parsed.files.has("assets/content-media-tools.js"));
  }
});

test("Part 6 shared browser bundle parses and does not upload user content", () => {
  const ui = read("examples/addons/_shared/assets/content-media-tools.js");
  assert.doesNotThrow(() => new Function(ui));
  assert.doesNotMatch(ui, /App\.request/);
  assert.doesNotMatch(ui, /fetch\(/);
  assert.match(ui, /App\.toast/);
  assert.match(ui, /App\.actionMenu/);
  assert.match(ui, /btn btn-sm btn-primary/);
});

test("Markdown Editor renders through DOM nodes instead of injecting user HTML", () => {
  const ui = read("examples/addons/_shared/assets/content-media-tools.js");
  assert.match(ui, /function renderMarkdown/);
  assert.match(ui, /appendInline/);
  assert.match(ui, /document\.createTextNode/);
  assert.match(ui, /noopener noreferrer/);
  assert.doesNotMatch(ui, /target\.innerHTML\s*=/);
  assert.match(ui, /preview\.innerHTML/);
  assert.match(ui, /document\.md/);
});

test("Text Tools includes counts and bounded direct transforms", () => {
  const ui = read("examples/addons/_shared/assets/content-media-tools.js");
  assert.match(ui, /Characters without spaces|Ký tự không khoảng trắng/);
  assert.match(ui, /Remove duplicate lines|Xóa dòng trùng/);
  assert.match(ui, /Sort A → Z/);
  assert.match(ui, /Find & replace|Tìm & thay thế/);
  assert.match(ui, /TextEncoder/);
});

test("Image Tools processes supported images locally with canvas", () => {
  const ui = read("examples/addons/_shared/assets/content-media-tools.js");
  assert.equal(
    JSON.parse(read("examples/addons/image-tools/addon.json")).limits.find(item => item.key === "clientImageBytes")
      .default,
    20971520
  );
  assert.match(ui, /image\/png,image\/jpeg,image\/webp/);
  assert.match(ui, /drawImage/);
  assert.match(ui, /canvas\.toBlob/);
  assert.match(ui, /8192/);
  assert.match(ui, /Crop X/);
  assert.match(ui, /Rotate|Xoay/);
});

test("Favicon Generator creates ICO, PNG variants, manifest and a ZIP package in-browser", () => {
  const ui = read("examples/addons/_shared/assets/content-media-tools.js");
  assert.match(ui, /FAVICON_SIZES = \[16, 32, 180, 192, 512\]/);
  assert.match(ui, /function createIco/);
  assert.match(ui, /function zipStore/);
  assert.match(ui, /0x04034b50/);
  assert.match(ui, /0x02014b50/);
  assert.match(ui, /0x06054b50/);
  assert.match(ui, /site\.webmanifest/);
  assert.match(ui, /favicon\.ico/);
  assert.match(ui, /apple-touch-icon\.png/);
});

test("Part 6 loaders use revisioned addon assets", () => {
  for (const id of ids) {
    const loader = read("examples/addons/" + id + "/ui.js");
    assert.match(loader, /AddonBundleRevisions/);
    assert.match(loader, new RegExp("/api/addons/" + id + "/assets/assets/content-media-tools\\.js"));
  }
});
