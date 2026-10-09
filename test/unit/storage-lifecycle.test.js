const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const root = path.join(os.tmpdir(), "r7-unit-" + process.pid);
process.env.STORAGE_ROOT = root;
process.env.TOTP_ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const io = require("../../services/storageMediaIO");
const s3 = require("../../services/storageS3");
const config = require("../../services/config");
const shares = require("../../services/addons/publicShares");
test.after(() => fs.rm(root, { recursive: true, force: true }));
test("encrypted active target round-trips with exact revision and is never public", () => {
  const input = {
    driver: "s3",
    endpoint: "",
    bucket: "media-test",
    region: "us-east-1",
    prefix: "media/",
    accessKey: "test-access",
    secretKey: "test-secret",
    localGeneration: ""
  };
  const packed = s3.pack(input);
  assert.ok(!JSON.stringify(packed).includes("test-secret"));
  assert.deepEqual(s3.unpack(packed), input);
  globalThis.configs = { storage_active_target: packed };
  assert.equal(s3.settings().version, s3.versionFor(packed));
  assert.equal(s3.settings().secretKey, "");
  assert.equal(s3.settings(true).secretKey, input.secretKey);
  assert.equal(config.isSensitiveKey("storage_active_target"), true);
  globalThis.configs = {};
});
test("manifest is independent of scan order and changes when URL, bytes or content changes", () => {
  const a = { url: "/uploads/site/a", bytes: 3, hash: io.hash(Buffer.from("one")) };
  const b = { url: "/uploads/site/b", bytes: 3, hash: io.hash(Buffer.from("two")) };
  assert.equal(io.identity([a, b]), io.identity([b, a]));
  for (const changed of [
    { ...a, url: a.url + "x" },
    { ...a, bytes: 4 },
    { ...a, hash: b.hash }
  ])
    assert.notEqual(io.identity([a, b]), io.identity([changed, b]));
});
test("generation paths and local IO reject symlinks and replacement conflicts", async () => {
  const source = { driver: "local", localGeneration: "" },
    target = { driver: "local", localGeneration: "12345678-abcd-abcd-abcd-123456789012" };
  await fs.mkdir(path.join(root, "site"), { recursive: true });
  await fs.writeFile(path.join(root, "site/a"), "source");
  const rows = await io.inventory(source);
  await io.copy(source, target, rows[0]);
  assert.equal(await fs.readFile(io.filePath(target, rows[0]), "utf8"), "source");
  assert.equal((await io.inventory(source)).length, 1);
  await fs.writeFile(io.filePath(target, rows[0]), "replacement");
  await assert.rejects(io.copy(source, target, rows[0]), e => e.i18nKey === "storage.conflict");
  await fs.symlink(path.join(root, "site/a"), path.join(root, "site/link"));
  await assert.rejects(io.inventory(source), e => e.i18nKey === "storage.conflict");
  assert.throws(() => io.localRoot({ localGeneration: "../../secret" }));
});
test("public share expiry denies cached expired policies without depending on Mongo TTL", async () => {
  assert.equal(await shares.verifyPassword(null, ""), false);
  assert.equal(await shares.verifyPassword({ passwordHash: "", expiresAt: new Date(0) }, ""), false);
  assert.equal(await shares.verifyPassword({ passwordHash: "", expiresAt: new Date(Date.now() + 60000) }, ""), true);
  assert.equal(await shares.verifyPassword({ passwordHash: "" }, ""), true);
});
