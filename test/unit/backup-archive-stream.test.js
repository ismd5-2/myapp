"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const sync = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const backup = require("../../services/backup");

const source = sync.readFileSync(path.join(__dirname, "../../services/backup.js"), "utf8");
const start = source.indexOf("async function streamArchive(");
const end = source.indexOf("\nfunction tarSource(", start);
assert.ok(start > 0 && end > start);
function streamArchive(root, diskBudget) {
  return new Function(
    "spawn",
    "fs",
    "path",
    "diskBudget",
    "ROOT",
    source.slice(start, end) + "\nreturn streamArchive;"
  )(spawn, fs, path, diskBudget, root);
}

test("streamed backup archives remain complete when read immediately after creation", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "backup-stream-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const tree = path.join(root, "tree");
  await fs.mkdir(tree);
  await fs.writeFile(path.join(tree, "package.json"), '{"version":"1.2.3"}');
  // More than 8 MiB of incompressible input crosses the live disk-check
  // boundary while tar is still writing; read each archive immediately.
  for (let i = 0; i < 3; i++) await fs.writeFile(path.join(tree, "data-" + i), crypto.randomBytes(3 * 1024 ** 2));
  t.mock.method(require("../../services/backupUploadPolicy"), "available", async () => 256 * 1024 ** 2);
  let checks = 0;
  const create = streamArchive(tree, async () => {
    checks++;
    await new Promise(resolve => setImmediate(resolve));
  });
  for (let i = 0; i < 6; i++) {
    const archive = path.join(root, "source-" + i + ".tar.gz");
    await create(["-czf", "-", "."], archive);
    const verified = await backup.verifyArchive(archive, { kind: "source", extract: true });
    assert.equal(verified.applicationVersion, "1.2.3");
    assert.equal(verified.files, 4);
    if (i === 0) {
      const truncated = path.join(root, "truncated.tar.gz");
      await fs.copyFile(archive, truncated);
      await fs.truncate(truncated, (await fs.stat(truncated)).size - 8);
      await assert.rejects(backup.verifyArchive(truncated, { kind: "source", extract: true }), {
        code: "Z_BUF_ERROR"
      });
    }
  }
  assert.ok(checks >= 12, "each archive must recheck the capacity budget during streaming");
});

test("a failed streaming capacity check removes the partial archive", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "backup-stream-limit-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "content"), crypto.randomBytes(128 * 1024));
  const output = path.join(root, "..", path.basename(root) + "-partial.tar.gz");
  t.after(() => fs.rm(output, { force: true }));
  const create = streamArchive(root, async () => {
    throw new Error("synthetic_capacity");
  });
  await assert.rejects(create(["-czf", "-", "content"], output), /synthetic_capacity/);
  await assert.rejects(fs.stat(output), { code: "ENOENT" });
});
