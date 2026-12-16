"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const path = require("node:path");
const fs = require("node:fs/promises");
const os = require("node:os");
const { createService } = require("../../services/codeEditor");
const owner = "a".repeat(24),
  other = "b".repeat(24);
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "editor-point-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const editor = createService(root);
  const bytes = Buffer.from([255, 1, 0, 0, 28]);
  const save = async (name, content) => editor.save(owner, { ...(await editor.read(owner, name)), content });
  await editor.create(owner, { path: "src", directory: true });
  await editor.create(owner, { path: "src/run.sh" });
  await save("src/run.sh", "before");
  await fs.chmod(path.join(root, owner, "src/run.sh"), 0o700);
  await editor.upload(owner, { path: "icon", base64: bytes.toString("base64") });
  await editor.create(owner, { path: "main.txt" });
  const point = await editor.saveCheckpoint(owner, { name: "trước khi sửa" });
  await editor.move(owner, { path: "src/run.sh", to: "new.sh" });
  await editor.removeDirectory(owner, { path: "src" });
  await editor.remove(owner, await editor.metadata(owner, "icon"));
  await save("main.txt", "after");
  return { root, editor, point, save, bytes };
}
test("restore, diff and undo exact checkpoint contents with binary, moved, modified and deleted paths", async t => {
  const { point, editor, bytes, root } = await fixture(t);
  assert.equal(point.count, 3);
  assert.equal(point.bytes, bytes.length + 6);
  assert.deepEqual((await editor.checkpoints(owner)).items, [point]);
  assert.deepEqual((await editor.checkpoints(other)).items, []);
  await assert.rejects(editor.previewCheckpoint(other, point), /checkpoint_expired/);
  await assert.rejects(editor.dropCheckpoint(other, point), /checkpoint_expired/);
  const zip = await editor.archive(owner);
  for (const entry of ["manifest.json", "checkpoints", "src/run.sh", "icon"]) assert.equal(zip.includes(entry), false);
  const plan = await editor.previewCheckpoint(owner, point);
  assert.equal(plan.files.length, 4);
  assert.deepEqual(await editor.batchDiff(owner, plan.id, "icon"), {
    binary: true,
    originalSize: 0,
    modifiedSize: bytes.length
  });
  assert.deepEqual(await editor.batchDiff(owner, plan.id, "new.sh"), { original: "before", modified: "" });
  assert.equal((await editor.commitBatch(owner, plan.id)).status, "committed");
  assert.deepEqual(await editor.download(owner, "icon"), bytes);
  assert.equal((await editor.read(owner, "src/run.sh")).content, "before");
  assert.equal((await fs.stat(path.join(root, owner, "src/run.sh"))).mode & 0o777, 0o700);
  await assert.rejects(editor.read(owner, "new.sh"), /missing/);
  assert.equal((await editor.read(owner, "main.txt")).content, "");
  const versions = await editor.history(owner, "main.txt");
  assert.equal((await editor.version(owner, "main.txt", versions[0].id)).content, "after");
  assert.equal((await editor.commitBatch(owner, plan.id, true)).status, "undone");
  assert.equal((await editor.read(owner, "new.sh")).content, "before");
  assert.equal((await editor.read(owner, "main.txt")).content, "after");
  await assert.rejects(editor.read(owner, "src/run.sh"), /missing/);
  await assert.rejects(editor.read(owner, "icon"), /missing/);
  await editor.dropCheckpoint(owner, point);
  assert.deepEqual((await editor.checkpoints(owner)).items, []);
});
test("destination collision or newer revision blocks the full restore; expiration and shutdown keep unrelated data", async t => {
  const { point, editor, save } = await fixture(t);
  const plan = await editor.previewCheckpoint(owner, point);
  await editor.create(owner, { path: "icon" });
  await save("main.txt", "changed");
  assert.deepEqual((await editor.commitBatch(owner, plan.id)).conflicts.sort(), ["icon", "main.txt"]);
  assert.equal((await editor.read(owner, "main.txt")).content, "changed");
  assert.equal((await editor.read(owner, "new.sh")).content, "before");
  await assert.rejects(editor.read(owner, "src/run.sh"), /missing/);
  const prev = process.env.CODE_EDITOR_CHECKPOINTS;
  try {
    process.env.CODE_EDITOR_CHECKPOINTS = "off";
    await assert.rejects(editor.saveCheckpoint(owner, { name: "off" }), /checkpoint_disabled/);
    assert.equal((await editor.previewCheckpoint(owner, point)).status, "preview");
  } finally {
    if (prev === undefined) delete process.env.CODE_EDITOR_CHECKPOINTS;
    else process.env.CODE_EDITOR_CHECKPOINTS = prev;
  }
  t.mock.method(Date, "now", () => point.expiresAt + 1);
  await assert.rejects(editor.previewCheckpoint(owner, point), /checkpoint_expired/);
  assert.equal((await editor.checkpoints(owner)).total, 0);
});
test("a deleted or expiring checkpoint cannot be applied using a previously reviewed diff", async t => {
  const { point, editor } = await fixture(t);
  const now = t.mock.method(Date, "now", () => point.expiresAt - 1000);
  const plan = await editor.previewCheckpoint(owner, point);
  assert.equal(plan.expiresAt, point.expiresAt);
  now.mock.mockImplementation(() => point.expiresAt);
  await assert.rejects(editor.commitBatch(owner, plan.id), /batch_expired/);
  now.mock.restore();
  await editor.dropCheckpoint(owner, point);
  await assert.rejects(editor.commitBatch(owner, plan.id), /checkpoint_expired/);
  assert.equal((await editor.read(owner, "main.txt")).content, "after");
});
test("a restore refuses unrelated changes to previously identical files or new paths", async t => {
  const { point, editor, save } = await fixture(t);
  await save("main.txt", "");
  const plan = await editor.previewCheckpoint(owner, point);
  assert.equal(
    plan.files.some(f => f.path === "main.txt"),
    false
  );
  await save("main.txt", "late edit");
  await assert.rejects(editor.commitBatch(owner, plan.id), /conflict/);
  assert.equal((await editor.read(owner, "main.txt")).content, "late edit");
  await save("main.txt", "");
  await editor.create(owner, { path: "new-during-review.txt" });
  await assert.rejects(editor.commitBatch(owner, plan.id), /conflict/);
  assert.equal((await editor.read(owner, "new.sh")).content, "before");
});
test("an installation failure rolls back new files, parent directories and all deletions", async t => {
  const { point, editor, root } = await fixture(t);
  const plan = await editor.previewCheckpoint(owner, point);
  const link = fs.link;
  let failed = false;
  t.mock.method(fs, "link", async (from, to) => {
    if (!failed && to.endsWith("apply.done")) {
      failed = true;
      throw Object.assign(Error("disk full"), { code: "ENOSPC" });
    }
    return link(from, to);
  });
  await assert.rejects(editor.commitBatch(owner, plan.id), { code: "ENOSPC" });
  assert.ok(failed);
  assert.equal((await editor.read(owner, "main.txt")).content, "after");
  assert.equal((await editor.read(owner, "new.sh")).content, "before");
  await assert.rejects(fs.stat(path.join(root, owner, "src")), { code: "ENOENT" });
  await assert.rejects(editor.read(owner, "icon"), /missing/);
  assert.equal((await editor.history(owner, "main.txt")).length, 1);
  assert.equal((await editor.commitBatch(owner, plan.id)).status, "committed");
});
