"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createService } = require("../../services/codeEditor");
const owner = "a".repeat(24),
  other = "b".repeat(24);
async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "editor-tree-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const editor = createService(base);
  const name = "src/tree.txt";
  await editor.create(owner, { path: "src", directory: true });
  const bytes = Buffer.from("cây nến 🕯");
  await editor.upload(owner, { path: name, base64: bytes.toString("base64") });
  await fs.chmod(path.join(base, owner, name), 0o700);
  return { base, editor, name, bytes };
}
test("lazy folder listings and pins are private, trash does not enter the source or export", async t => {
  const { editor, name, bytes, base } = await fixture(t);
  assert.deepEqual(
    (await editor.entries(owner)).map(e => e.path),
    ["src"]
  );
  assert.deepEqual(
    (await editor.entries(owner, "src")).map(e => e.path),
    [name]
  );
  await editor.pin(owner, { path: name, pinned: true });
  await editor.pin(owner, { path: name, pinned: true });
  assert.deepEqual((await editor.library(owner)).pinned, [name]);
  await assert.rejects(editor.pin(owner, { path: "../src", pinned: true }), /invalid_path/);
  await assert.rejects(editor.remove(owner, { path: name, revision: "old" }), /conflict/);
  const { trash } = await editor.remove(owner, await editor.metadata(owner, name));
  assert.deepEqual((await editor.library(owner)).trash, [trash]);
  assert.deepEqual((await editor.library(other)).trash, []);
  assert.deepEqual((await editor.library(other)).pinned, []);
  await assert.rejects(editor.restoreTrash(other, { id: trash.id }), /trash_expired/);
  await assert.rejects(editor.restoreTrash(owner, { id: "../" }), /invalid_path/);
  await assert.rejects(editor.restoreTrash(owner, { id: trash.id, to: ".env" }), /invalid_path/);
  assert.equal((await editor.search(owner, "cây")).matches.length, 0);
  const zip = await editor.archive(owner);
  assert.equal(zip.includes("tree.txt"), false);
  assert.equal(zip.includes("library"), false);
  assert.equal((await editor.history(owner, name)).length, 1);
  await editor.removeDirectory(owner, { path: "src" });
  await editor.restoreTrash(owner, { id: trash.id });
  assert.deepEqual(await editor.download(owner, name), bytes);
  assert.ok((await fs.stat(path.join(base, owner, name))).mode & 0o100);
  await assert.rejects(editor.restoreTrash(owner, { id: trash.id }), /trash_expired/);
  await editor.pin(owner, { path: name, pinned: false });
  assert.deepEqual((await editor.library(owner)).pinned, []);
});
test("binary recovery refuses a collision, symlink and stale or expired trash item", async t => {
  const { editor, base, name } = await fixture(t);
  const raw = Buffer.from([255, 42, 0, 1, 2, 12]);
  const file = "x.bin";
  await editor.upload(owner, { path: file, base64: raw.toString("base64") });
  const { trash } = await editor.remove(owner, await editor.metadata(owner, file));
  await assert.rejects(editor.restoreTrash(owner, { id: trash.id, to: name }), /exists/);
  await fs.symlink(base, path.join(base, owner, "bad"));
  await assert.rejects(editor.restoreTrash(owner, { id: trash.id, to: "bad/file" }), /invalid_path/);
  await editor.restoreTrash(owner, { id: trash.id, to: "other/file" });
  assert.deepEqual(await editor.download(owner, "other/file"), raw);
  const { trash: again } = await editor.remove(owner, await editor.metadata(owner, "other/file"));
  t.mock.method(Date, "now", () => again.expiresAt + 1);
  assert.deepEqual((await editor.library(owner)).trash, []);
  await assert.rejects(editor.restoreTrash(owner, { id: again.id }), /trash_expired/);
});
test("shutdown of new trash entries preserves existing recovery and clearing the draft clears pins and private storage", async t => {
  const { editor, name, bytes } = await fixture(t);
  await editor.pin(owner, { path: name, pinned: true });
  const { trash } = await editor.remove(owner, await editor.metadata(owner, name));
  const old = process.env.CODE_EDITOR_TRASH;
  try {
    process.env.CODE_EDITOR_TRASH = "off";
    await editor.restoreTrash(owner, { id: trash.id });
    await assert.rejects(editor.remove(owner, await editor.metadata(owner, name)), /trash_disabled/);
    assert.deepEqual(await editor.download(owner, name), bytes);
  } finally {
    if (old === undefined) delete process.env.CODE_EDITOR_TRASH;
    else process.env.CODE_EDITOR_TRASH = old;
  }
  await editor.remove(owner, await editor.metadata(owner, name));
  await editor.clearDraft(owner, { confirm: "DELETE", revision: (await editor.syncStatus(owner)).revision });
  assert.deepEqual((await editor.library(owner)).trash, []);
  assert.deepEqual((await editor.library(owner)).pinned, []);
});
