"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const sync = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { Readable, Writable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { EventEmitter } = require("node:events");
const { createGunzip, gzipSync } = require("node:zlib");
const backup = require("../../services/backup");

const source = sync.readFileSync(path.join(__dirname, "../../services/backup.js"), "utf8");
const start = source.indexOf("async function assertGzipComplete(");
const end = source.indexOf("\nfunction tarSource(", start);
assert.ok(start > 0 && end > start);
function archiveFunctions(root, diskBudget, spawnImpl = spawn, fsImpl = fs) {
  return new Function(
    "spawn",
    "fs",
    "fsSync",
    "path",
    "diskBudget",
    "ROOT",
    "pipeline",
    "Writable",
    "createGunzip",
    "catalog",
    "require",
    source.slice(start, end) + "\nreturn { streamArchive, assertGzipComplete };"
  )(
    spawnImpl,
    fsImpl,
    sync,
    path,
    diskBudget,
    root,
    pipeline,
    Writable,
    createGunzip,
    require("../../services/backupCatalog"),
    require
  );
}
function streamArchive(root, diskBudget, spawnImpl = spawn, fsImpl = fs) {
  return archiveFunctions(root, diskBudget, spawnImpl, fsImpl).streamArchive;
}

test("a short-lived tar starts only after its output is opened", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "backup-stream-open-order-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "small.txt"), "small runtime payload");
  let releaseOpen, announceOpen;
  const blocked = new Promise(resolve => (releaseOpen = resolve));
  const openStarted = new Promise(resolve => (announceOpen = resolve));
  const delayedFs = {
    ...fs,
    async open(...args) {
      const handle = await fs.open(...args);
      announceOpen();
      await blocked;
      return handle;
    }
  };
  let started = false;
  const trackedSpawn = (...args) => {
    started = true;
    return spawn(...args);
  };
  const create = streamArchive(root, async () => {}, trackedSpawn, delayedFs);
  const output = path.join(root, "runtime.tar.gz");
  const pending = create(["-czf", "-", "small.txt"], output);
  await openStarted;
  const startedBeforeOpenFinished = started;
  releaseOpen();
  await pending;
  assert.equal(startedBeforeOpenFinished, false, "tar must not exit and drain stdout while open() is pending");
  assert.equal(started, true);
  assert.ok((await fs.stat(output)).size > 0);
  await archiveFunctions(root, async () => {}).assertGzipComplete(output);
});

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

test("an exit-zero producer cannot publish truncated or bad-CRC gzip archives", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "backup-stream-truncated-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const complete = gzipSync(Buffer.from("synthetic tar content"));
  const badCrc = Buffer.from(complete);
  badCrc[badCrc.length - 8] ^= 0xff;
  for (const [name, broken, code] of [
    ["truncated", complete.subarray(0, complete.length - 8), "Z_BUF_ERROR"],
    ["bad-crc", badCrc, "Z_DATA_ERROR"]
  ]) {
    const output = path.join(root, name + ".tar.gz");
    let killed = false;
    const fakeSpawn = () => {
      const child = new EventEmitter();
      child.stdout = Readable.from([broken]);
      child.stderr = Readable.from([]);
      child.exitCode = 0;
      child.signalCode = null;
      child.kill = () => (killed = true);
      process.nextTick(() => child.emit("close", 0));
      return child;
    };
    const create = streamArchive(root, async () => {}, fakeSpawn);
    await assert.rejects(create([], output), { code });
    await assert.rejects(fs.stat(output), { code: "ENOENT" });
    assert.equal(killed, false, "a completed producer's PID must not be signalled");
  }
});

test("gzip validation respects expansion limits and a lost lease", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "backup-gzip-limit-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "compressed.gz");
  await fs.writeFile(file, gzipSync(Buffer.alloc(256 * 1024)));
  const { assertGzipComplete } = archiveFunctions(root, async () => {});
  await assertGzipComplete(file, () => {}, 256 * 1024);
  await assert.rejects(
    assertGzipComplete(file, () => {}, 64 * 1024),
    /backup_expansion_limit/
  );
  let calls = 0;
  await assert.rejects(
    assertGzipComplete(file, () => {
      if (++calls === 2) throw new Error("capture_fence_lost");
    }),
    /capture_fence_lost/
  );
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

test("a producer that cannot be started leaves no staging file", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "backup-stream-spawn-failure-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const output = path.join(root, "partial.tar.gz");
  const create = streamArchive(
    root,
    async () => {},
    () => {
      throw new Error("synthetic_spawn_failure");
    }
  );
  await assert.rejects(create([], output), /synthetic_spawn_failure/);
  await assert.rejects(fs.stat(output), { code: "ENOENT" });
});

test("a capture fence lost while opening prevents tar from starting and removes the file", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "backup-stream-open-fence-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const output = path.join(root, "partial.tar.gz");
  let calls = 0,
    started = false;
  const create = streamArchive(
    root,
    async () => {},
    (...args) => {
      started = true;
      return spawn(...args);
    }
  );
  await assert.rejects(
    create([], output, root, () => {
      if (++calls === 2) throw new Error("capture_fence_lost");
    }),
    /capture_fence_lost/
  );
  assert.equal(started, false);
  await assert.rejects(fs.stat(output), { code: "ENOENT" });
});

test("a lost capture fence aborts streaming and removes its private output", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "backup-stream-fence-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const output = path.join(root, "partial.tar.gz");
  let killed = false;
  const fakeSpawn = () => {
    const child = new EventEmitter();
    child.stdout = Readable.from([gzipSync(Buffer.from("archive"))]);
    child.stderr = Readable.from([]);
    child.exitCode = null;
    child.signalCode = null;
    child.kill = () => {
      killed = true;
      child.signalCode = "SIGTERM";
      process.nextTick(() => child.emit("close", null));
      return true;
    };
    return child;
  };
  let calls = 0;
  const assertFence = () => {
    if (++calls > 2) throw new Error("capture_fence_lost");
  };
  const create = streamArchive(root, async () => {}, fakeSpawn);
  await assert.rejects(create([], output, root, assertFence), /capture_fence_lost/);
  assert.equal(killed, true);
  await assert.rejects(fs.stat(output), { code: "ENOENT" });
});

test("a pre-existing archive or symlink is never truncated or removed by staging", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "backup-stream-no-clobber-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "content"), "source");
  const existing = path.join(root, "existing.tar.gz");
  await fs.writeFile(existing, "do not replace");
  let started = false;
  const create = streamArchive(
    root,
    async () => {},
    (...args) => {
      started = true;
      return spawn(...args);
    }
  );
  await assert.rejects(create(["-czf", "-", "content"], existing), { code: "EEXIST" });
  assert.equal(await fs.readFile(existing, "utf8"), "do not replace");
  const link = path.join(root, "link.tar.gz");
  await fs.symlink(existing, link);
  await assert.rejects(create(["-czf", "-", "content"], link), { code: "EEXIST" });
  assert.equal((await fs.lstat(link)).isSymbolicLink(), true);
  assert.equal(await fs.readFile(existing, "utf8"), "do not replace");
  assert.equal(started, false, "no producer starts when exclusive staging fails");
});
