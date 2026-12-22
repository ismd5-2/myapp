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
    t.mock.method(pkg, "archiveDirectory", () => assert.fail("verification must not rebuild the ZIP"));
    const inspections = t.mock.method(pkg, "inspect");
    assert.equal(await replicas.ensure(doc, { force: true }), directory);
    assert.equal(await replicas.ensure(doc, { force: true }), directory);
    assert.equal(inspections.mock.callCount(), 1, "unchanged ZIP is decoded only once");
    const archiveFile = path.join(directory, ".archive.zip");
    await fs.writeFile(archiveFile, Buffer.alloc(archive.length));
    await assert.rejects(replicas.ensure(doc, { force: true }), e => e.i18nKey === "addons.invalid_package");
    assert.equal(inspections.mock.callCount(), 2);
    await fs.writeFile(archiveFile, archive);
    replicas.clear();
    await replicas.ensure(doc, { force: true });
    assert.equal(inspections.mock.callCount(), 3);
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

test("replicas match every validated byte, including nested names, empty files and exact lengths", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "replica-bytes-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const files = new Map([
    ["entry.js", Buffer.from("abcd")],
    ["nested/empty.txt", Buffer.alloc(0)],
    ["nested/asset.css", Buffer.alloc(1024 * 1024, 65)]
  ]);
  await fs.mkdir(path.join(root, "nested"));
  for (const [name, content] of files) await fs.writeFile(path.join(root, name), content);
  const verify = () => pkg.verifyDirectory(root, files);
  const invalid = () => assert.rejects(verify(), error => error.i18nKey === "addons.package_mismatch");
  await verify();
  const main = path.join(root, "entry.js");
  for (const data of ["abce", "abc", "abcde", ""]) {
    await fs.writeFile(main, data);
    await invalid();
  }
  await fs.rm(main);
  await invalid();
  await fs.writeFile(main, files.get("entry.js"));
  for (const name of ["Entry.js", "new.js", "nested/.archive.zip"]) {
    const extra = path.join(root, name);
    await fs.writeFile(extra, "abcd");
    await invalid();
    await fs.rm(extra);
  }
  await fs.writeFile(path.join(root, ".archive.zip"), "abcd");
  await verify();
  await fs.rm(main);
  await fs.symlink(".archive.zip", main);
  await invalid();
  await fs.rm(main);
  await fs.writeFile(main, files.get("entry.js"));
  await fs.symlink("nested", path.join(root, "other"));
  await invalid();
  assert.equal(files.size, 3);
});
