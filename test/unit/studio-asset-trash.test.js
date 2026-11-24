"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { createStore } = require("../../services/studioAssetTrash");
const name = "11111111-1111-4111-8111-111111111111-fixture.png";
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qit-studio-trash-fixture-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const active = path.join(root, "site", "studio");
  await fs.mkdir(active, { recursive: true });
  const target = path.join(active, name);
  await fs.writeFile(target, "fixture media bytes");
  return { root, target, store: createStore(root) };
}
test("media archive keeps bytes and checksum, refuses stale handles and collisions", async t => {
  const { root, target, store } = await fixture(t);
  await assert.rejects(() => store.archive("../unsafe"), { statusCode: 400 });
  await assert.rejects(
    () =>
      store.archive(name, async () => {
        throw Object.assign(new Error("reference"), { statusCode: 409 });
      }),
    { statusCode: 409 }
  );
  assert.equal(await fs.readFile(target, "utf8"), "fixture media bytes");
  const moved = await store.archive(name);
  assert.equal(moved.hash, crypto.createHash("sha256").update("fixture media bytes").digest("hex"));
  await assert.rejects(() => fs.stat(target), { code: "ENOENT" });
  assert.deepEqual(
    (await store.list()).map(row => row.id),
    [moved.id]
  );
  const archived = path.join(root, ".studio-trash", moved.id, "payload");
  assert.equal(await fs.readFile(archived, "utf8"), "fixture media bytes");
  await fs.writeFile(target, "different file");
  await assert.rejects(() => store.recover(moved.id), { statusCode: 409 });
  assert.equal(await fs.readFile(target, "utf8"), "different file");
  await fs.rename(target, target + ".other");
  await fs.writeFile(archived, "tampered fixture");
  await assert.rejects(() => store.recover(moved.id), { statusCode: 409 });
  await fs.writeFile(archived, "fixture media bytes");
  const newGeneration = createStore(root, "22222222-2222-4222-8222-222222222222");
  assert.equal((await newGeneration.list())[0].restorable, false);
  await assert.rejects(() => newGeneration.recover(moved.id), { statusCode: 409 });
  await store.recover(moved.id);
  assert.equal(await fs.readFile(target, "utf8"), "fixture media bytes");
  assert.deepEqual(await store.list(), []);
  await assert.rejects(() => store.recover(moved.id), { statusCode: 404 });
});
test("media archive rejects symbolic links and ignores interrupted empty admissions", async t => {
  const { root, target, store } = await fixture(t);
  await fs.rename(target, target + ".original");
  await fs.symlink(target + ".original", target);
  await assert.rejects(() => store.archive(name), { statusCode: 404 });
  await fs.mkdir(path.join(root, ".studio-trash", "33333333-3333-4333-8333-333333333333"), { recursive: true });
  assert.deepEqual(await store.list(), []);
  assert.equal(await fs.readFile(target + ".original", "utf8"), "fixture media bytes");
});
