"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { verify } = require("../../scripts/local-release");

test("local release verifies archive bytes and requires the configured signer", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "qit-local-release-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const keys = crypto.generateKeyPairSync("ed25519");
  const other = crypto.generateKeyPairSync("ed25519");
  const publicKey = path.join(directory, "trusted.pem");
  const untrustedKey = path.join(directory, "untrusted.pem");
  const archive = path.join(directory, "image.tar");
  const bytes = Buffer.from("archive bytes");
  const manifest = {
    format: "quangit-local-release-v1",
    sourceSha: "e".repeat(40),
    baseSha: "b".repeat(40),
    imageId: "sha256:" + "a".repeat(64),
    platform: "linux/amd64",
    archiveSha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    checks: ["source", "docker-build", "isolated-readiness", "public-page-and-assets"]
  };
  const raw = Buffer.from(JSON.stringify(manifest));
  await Promise.all([
    fs.writeFile(publicKey, keys.publicKey.export({ format: "pem", type: "spki" })),
    fs.writeFile(untrustedKey, other.publicKey.export({ format: "pem", type: "spki" })),
    fs.writeFile(archive, bytes),
    fs.writeFile(path.join(directory, "release.json"), raw),
    fs.writeFile(path.join(directory, "release.sig"), crypto.sign(null, raw, keys.privateKey))
  ]);
  assert.deepEqual(await verify(directory, publicKey), manifest);
  await assert.rejects(verify(directory, untrustedKey), /signature/);
  await fs.writeFile(archive, "modified");
  await assert.rejects(verify(directory, publicKey), /archive has changed/);
  await fs.writeFile(path.join(directory, "release.json"), Buffer.concat([raw, Buffer.from("\n")]));
  await assert.rejects(verify(directory, publicKey), /signature/);
});

test("personal addon uses the existing package contract and allows only intended operations", async () => {
  const { archiveDirectory, inspect } = require("../../services/addons/package");
  const directory = path.resolve(__dirname, "../../templates/personal-addon");
  await inspect(await archiveDirectory(directory));
  const addon = require("../../templates/personal-addon/server");
  assert.deepEqual(await addon.handle({ body: { text: "Hà Tĩnh" } }), { text: "HÀ TĨNH" });
  assert.deepEqual(await addon.handle({ body: { text: "ABC", mode: "lower" } }), { text: "abc" });
  assert.deepEqual(await addon.handle({ body: { text: "x", mode: "invalid" } }), { error: "INVALID_INPUT" });
});
