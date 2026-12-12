const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { ZipFile } = require("yazl");
const pkg = require("../../services/addons/package");
const runtime = require("../../services/addons/runtime");
const manifest = {
  ...require("../../examples/addons/personal-notes/addon.json"),
  native: undefined,
  display: undefined
};
async function zip(files) {
  const file = new ZipFile();
  for (const [name, value] of Object.entries(files)) file.addBuffer(Buffer.from(value), name);
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    file.outputStream.on("data", chunk => chunks.push(chunk));
    file.outputStream.on("error", reject);
    file.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  file.end();
  return result;
}
test("example ZIP can be inspected without executing uploaded code", async () => {
  const parsed = await pkg.inspect(await require("../../services/addons/example")());
  assert.equal(parsed.manifest.id, "personal-notes");
  assert.ok(parsed.files.has("routers/public.js"));
  assert.match(parsed.digest, /^[a-f0-9]{64}$/);
  const archive = await zip({
    "addon.json": JSON.stringify(manifest),
    "server.js": "throw new Error('must not execute')",
    "ui.js": ""
  });
  assert.equal((await pkg.inspect(archive)).manifest.version, manifest.version);
  const shortener = await pkg.inspect(await require("../../services/addons/example")("url-shortener"));
  assert.equal(shortener.manifest.id, "url-shortener");
  assert.equal(shortener.manifest.version, "1.3.0");
  const qrStudio = await pkg.inspect(await require("../../services/addons/example")("qr-studio"));
  assert.equal(qrStudio.manifest.id, "qr-studio");
  assert.equal(qrStudio.manifest.version, "1.6.1");
  assert.ok(qrStudio.files.has("models/AddonQrCode.js"));
});
test("manifest rejects incompatible versions, undeclared capabilities and reserved keys", () => {
  for (const changes of [
    { id: "../bad" },
    { core: ">=99.0.0" },
    { apiVersion: 2 },
    { entry: "../server.js" },
    { permissions: ["database:all"] },
    { permissions: ["storage:large"] },
    { settings: [{ key: "constructor", type: "string", label: "Bad", default: "" }] }
  ])
    assert.throws(() => pkg.manifest({ ...manifest, ...changes }));
  assert.throws(() => pkg.settings(manifest, { extra: true }));
  assert.throws(() => pkg.settings(manifest, { heading: {} }));
  assert.deepEqual(pkg.settings(manifest), { heading: "Ghi chú của tôi" });
  assert.ok(pkg.manifest(manifest).permissions.includes("storage:large"));
});
test("addon manifests accept isolated locale bundles with parity and fallback", async () => {
  const localized = {
    ...manifest,
    i18n: {
      default: "vi",
      fallback: "en",
      locales: { vi: "locales/vi.json", en: "locales/en.json" }
    }
  };
  const archive = await zip({
    "addon.json": JSON.stringify(localized),
    "server.js": "exports.handle = async req => ({ label: req.i18n['screen.title'] });",
    "ui.js": "",
    "locales/vi.json": JSON.stringify({ screen: { title: "Tiêu đề", hello: "Xin chào {{name}}" } }),
    "locales/en.json": JSON.stringify({ screen: { title: "Title", hello: "Hello {{name}}" } })
  });
  const parsed = await pkg.inspect(archive);
  assert.equal(parsed.manifest.i18n.default, "vi");
  assert.deepEqual(Object.keys(parsed.manifest.i18n.locales), ["vi", "en"]);

  await assert.rejects(
    pkg.inspect(
      await zip({
        "addon.json": JSON.stringify(localized),
        "server.js": "",
        "ui.js": "",
        "locales/vi.json": JSON.stringify({ screen: { title: "Tiêu đề" } }),
        "locales/en.json": JSON.stringify({ screen: { title: "Title", extra: "Extra" } })
      })
    )
  );
  assert.throws(() =>
    pkg.manifest({
      ...manifest,
      i18n: { default: "vi", fallback: "en", locales: { vi: "../vi.json", en: "locales/en.json" } }
    })
  );
});
test("ZIP rejects case collisions, oversized contents, invalid bytes and missing entrypoints", async () => {
  await assert.rejects(pkg.inspect(Buffer.from("not a ZIP")));
  await assert.rejects(
    pkg.inspect(await zip({ "addon.json": JSON.stringify(manifest), "server.js": "", "ui.js": "", "UI.js": "" }))
  );
  await assert.rejects(pkg.inspect(await zip({ "addon.json": JSON.stringify(manifest), "server.js": "" })));
  await assert.rejects(
    pkg.inspect(
      await zip({ "addon.json": JSON.stringify(manifest), "server.js": " ".repeat(1024 * 1024 + 1), "ui.js": "" })
    )
  );
  assert.throws(() => pkg.decode("not base64!"));
  for (const name of ["../outside.js", "/absolute.js", "a\\b.js", "a/../b.js", "node_modules/x.js", "a//b.js"])
    assert.equal(pkg.filePath(name), false);
});
test("host capability checks bind storage/notifications to approved permissions", async () => {
  const user = { id: "test-user", role: "user" };
  await assert.rejects(
    runtime.hostCall({ id: "test-addon", permissions: [] }, user, "set", ["note", "x"]),
    /permission/
  );
  await assert.rejects(
    runtime.hostCall({ id: "test-addon", permissions: ["storage:shared"] }, user, "sharedSet", ["note", "x"]),
    /permission/
  );
  await assert.rejects(
    runtime.hostCall({ id: "test-addon", permissions: [] }, user, "notify", ["title", "body"]),
    /permission/
  );
  await assert.rejects(
    runtime.hostCall({ id: "test-addon", permissions: [] }, user, "publicShareSet", ["custom-link", "note-id", {}]),
    /permission/
  );
});
test("worker validates exports, returns JSON and terminates hung addons", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "addon-runtime-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, "server.js"), "exports.handle = async req => ({ action: req.body.action });");
  assert.deepEqual(await runtime.run(dir, manifest, { body: { action: "test" } }), { action: "test" });
  await fs.writeFile(path.join(dir, "server.js"), "module.exports = {};");
  await assert.rejects(runtime.run(dir, manifest, {}, true), /export handle/);
  await fs.writeFile(path.join(dir, "server.js"), "while(true){}");
  await assert.rejects(runtime.run(dir, manifest, {}, true), error => error.statusCode === 504);
});
module.exports = { zip };
