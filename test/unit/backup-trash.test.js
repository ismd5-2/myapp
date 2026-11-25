"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createStore } = require("../../services/backupTrash");

test("local backup quarantine preserves fixture bytes, refuses collisions and invalid verification", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qit-backup-trash-fixture-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const id = "2043-01-01T00-00-00-000Z";
  const source = path.join(root, id);
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "fixture.txt"), "immutable test content");
  const store = createStore(root);
  await assert.rejects(() => store.move("../invalid"), { statusCode: 400 });
  const moved = await store.move(id);
  assert.equal((await store.list()).items[0].handle, moved.handle);
  assert.equal((await fs.readdir(root)).includes(id), false);
  await assert.rejects(() => store.recover(moved.handle, async () => false), { statusCode: 409 });
  await fs.mkdir(source);
  await assert.rejects(() => store.recover(moved.handle, async () => true), { statusCode: 409 });
  await fs.rmdir(source);
  await store.recover(moved.handle, async (dir, expected) => {
    assert.equal(expected, id);
    return (await fs.readFile(path.join(dir, "fixture.txt"), "utf8")) === "immutable test content";
  });
  assert.equal(await fs.readFile(path.join(source, "fixture.txt"), "utf8"), "immutable test content");
  assert.deepEqual((await store.list()).items, []);
  await assert.rejects(() => store.recover(moved.handle, async () => true), { statusCode: 404 });
});
test("quarantine ignores ordinary directories and refuses symbolic link fixtures", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qit-backup-trash-link-fixture-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const id = "2043-01-02T00-00-00-000Z";
  await fs.mkdir(path.join(root, "target"));
  await fs.symlink(path.join(root, "target"), path.join(root, id));
  const store = createStore(root);
  await assert.rejects(() => store.move(id), { statusCode: 404 });
  assert.deepEqual((await store.list()).items, []);
  await assert.rejects(() => store.list({ limit: 101 }), { statusCode: 400 });
  await assert.rejects(() => store.list({ cursor: "../invalid" }), { statusCode: 400 });
});

test("local purge requires grace and guard; pending deletion is visible and cannot be restored", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qit-backup-purge-fixture-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const id = "2043-01-01T00-00-00-000Z";
  const source = path.join(root, id);
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "fixture.txt"), "fixture");
  const store = createStore(root);
  const moved = await store.move(id);
  const guard = async () => {};
  assert.equal((await store.list()).items[0].purgeAllowed, false);
  await assert.rejects(() => store.purge(moved.handle, guard), { statusCode: 409 });
  const aged = String(Date.now() - 31 * 86400000) + moved.handle.slice(13);
  const dir = path.join(root, ".backup-trash-" + aged);
  await fs.rename(path.join(root, ".backup-trash-" + moved.handle), dir);
  await assert.rejects(
    () =>
      store.purge(aged, async () => {
        throw Error("no verified alternative");
      }),
    /no verified alternative/
  );
  await fs.mkdir(source);
  await assert.rejects(() => store.purge(aged, guard), { statusCode: 409 });
  await fs.rmdir(source);
  let checks = 0;
  await assert.rejects(
    () =>
      store.purge(aged, guard, () => {
        if (++checks === 2) throw Error("lease lost");
      }),
    /lease lost/
  );
  const pending = (await store.list()).items[0];
  assert.equal(pending.purgePending, true);
  assert.equal(pending.purgeAllowed, true);
  await assert.rejects(() => store.recover(aged, async () => true), { statusCode: 404 });
  await store.purge(aged, async (record, retry) => {
    assert.equal(retry, true);
    assert.equal(record.id, id);
  });
  assert.deepEqual((await store.list()).items, []);
  await assert.rejects(() => store.purge(aged, guard), { statusCode: 404 });
});
