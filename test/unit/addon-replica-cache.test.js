const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const pkg = require("../../services/addons/package");
const replicas = require("../../services/addons/replicas");

test("replica hydration stages atomically on the package filesystem and still rejects corruption", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "addon-shared-root-"));
  const cache = await fs.mkdtemp("/dev/shm/addon-local-cache-");
  const previous = process.env.ADDON_ROOT;
  process.env.ADDON_ROOT = root;
  try {
    assert.notEqual((await fs.stat(root)).dev, (await fs.stat(cache)).dev, "exercise two real filesystems");
    const archive = await require("../../services/addons/example")("process-probe");
    const parsed = await pkg.inspect(archive);
    const directory = path.join(cache, parsed.manifest.id, parsed.digest);
    t.mock.method(require("../../services/addons/manager"), "directory", () => directory);
    t.mock.method(require("../../models/AddonPackage"), "findById", () => ({ lean: async () => ({ archive }) }));
    t.mock.method(require("../../models/AddonPackage"), "updateOne", async () => ({ matchedCount: 1 }));
    const doc = {
      _id: parsed.manifest.id,
      manifest: parsed.manifest,
      digest: parsed.digest,
      trust: { source: "official", contentDigest: parsed.contentDigest, allowNative: true }
    };
    assert.equal(await replicas.ensure(doc, { force: true }), directory);
    assert.deepEqual(await fs.readFile(path.join(directory, "native.js")), parsed.files.get("native.js"));
    await assert.rejects(fs.stat(path.join(root, "staging")), { code: "ENOENT" });
    assert.deepEqual(await fs.readdir(path.dirname(directory)), [parsed.digest]);
    await fs.writeFile(path.join(directory, "native.js"), "tampered");
    await assert.rejects(replicas.ensure(doc, { force: true }), e => e.i18nKey === "addons.package_mismatch");
  } finally {
    replicas.clear();
    if (previous === undefined) delete process.env.ADDON_ROOT;
    else process.env.ADDON_ROOT = previous;
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(cache, { recursive: true, force: true });
  }
});
