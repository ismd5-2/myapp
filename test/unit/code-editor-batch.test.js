"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createService } = require("../../services/codeEditor");
const owner = "a".repeat(24);
const other = "b".repeat(24);
const originals = { "a.js": "Title OLD old", "b.js": "old #2", "c.js": "🌙 Old" };
const modified = { "a.js": "Title $& $&", "b.js": "$& #2", "c.js": "🌙 $&" };
const query = { q: "old", replacement: "$&", matchCase: false };
async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "editor-batch-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, owner);
  await fs.mkdir(root);
  for (const [name, text] of Object.entries(originals)) await fs.writeFile(path.join(root, name), text);
  await fs.chmod(path.join(root, "c.js"), 0o700);
  const editor = createService(base);
  async function verify(expected = originals, history = 0) {
    for (const [name, text] of Object.entries(expected)) {
      assert.equal((await editor.read(owner, name)).content, text, name);
      assert.equal((await editor.history(owner, name)).length, history, name);
    }
    assert.equal((await fs.stat(path.join(root, "c.js"))).mode & 0o111, 0o100);
    assert.deepEqual(
      (await editor.entries(owner, "", true)).map(e => e.path),
      Object.keys(originals)
    );
  }
  return { editor, base, root, verify };
}
test("a stale file stops the full batch and reports all mismatches before staging a write", async t => {
  const { editor, verify } = await fixture(t);
  const plan = await editor.previewReplacement(owner, query);
  assert.equal(plan.count, 4);
  assert.equal(plan.files.length, 3);
  assert.equal((await editor.batchDiff(owner, plan.id, "a.js")).modified, modified["a.js"]);
  for (const name of ["b.js", "c.js"])
    await editor.save(owner, { ...(await editor.read(owner, name)), content: "independent edit" });
  const result = await editor.commitBatch(owner, plan.id);
  assert.deepEqual(result.conflicts, ["b.js", "c.js"]);
  assert.equal((await editor.read(owner, "b.js")).content, "independent edit");
  await verify({ "a.js": originals["a.js"] });
});
test("receipts survive lost responses, ignore replays, preserve history and scope, and undo checks every post-image", async t => {
  const { editor, verify, base } = await fixture(t);
  const { id } = await editor.previewReplacement(owner, query);
  await assert.rejects(editor.commitBatch(other, id), /batch_missing/);
  await assert.rejects(editor.batchDiff(other, id, "a.js"), /batch_missing/);
  await assert.rejects(editor.batchStatus(owner, "../file"), /invalid_path/);
  assert.equal((await editor.batchStatus(owner, id)).status, "preview");
  assert.equal((await editor.commitBatch(owner, id)).changed, true);
  const refreshed = createService(base);
  assert.equal((await refreshed.batchStatus(owner, id)).status, "committed");
  assert.equal((await refreshed.commitBatch(owner, id)).changed, false);
  await verify(modified, 1);
  for (const name of Object.keys(originals)) {
    const [version] = await editor.history(owner, name);
    assert.equal((await editor.version(owner, name, version.id)).content, originals[name]);
  }
  assert.equal((await refreshed.commitBatch(owner, id, true)).status, "undone");
  assert.equal((await refreshed.commitBatch(owner, id, true)).changed, false);
  assert.equal((await editor.commitBatch(owner, id)).changed, false);
  await verify(originals, 2);
  const next = await editor.previewReplacement(owner, query);
  await editor.commitBatch(owner, next.id);
  await editor.save(owner, { ...(await editor.read(owner, "b.js")), content: "later" });
  assert.deepEqual((await editor.commitBatch(owner, next.id, true)).conflicts, ["b.js"]);
  assert.equal((await editor.read(owner, "a.js")).content, modified["a.js"]);
  assert.equal((await editor.read(owner, "b.js")).content, "later");
  assert.equal((await editor.read(owner, "c.js")).content, modified["c.js"]);
});
test("a second write that runs out of space rolls back, including history, and permits a safe retry", async t => {
  const { editor, root, verify } = await fixture(t);
  const { id } = await editor.previewReplacement(owner, query);
  const rename = fs.rename;
  let failed = false;
  t.mock.method(fs, "rename", async (from, to) => {
    if (!failed && to === path.join(root, "b.js")) {
      failed = true;
      throw Object.assign(Error("simulated full disk"), { code: "ENOSPC" });
    }
    return rename(from, to);
  });
  await assert.rejects(editor.commitBatch(owner, id), { code: "ENOSPC" });
  assert.ok(failed);
  await verify();
  assert.equal((await editor.commitBatch(owner, id)).status, "committed");
  await verify(modified, 1);
});
test("all readers and publishers refuse an in-flight batch, even from another service", async t => {
  const { editor, root, base, verify } = await fixture(t);
  const { id } = await editor.previewReplacement(owner, query);
  const rename = fs.rename;
  const paused = Promise.withResolvers(),
    resume = Promise.withResolvers();
  t.mock.method(fs, "rename", async (from, to) => {
    if (to === path.join(root, "b.js")) {
      paused.resolve();
      await resume.promise;
    }
    return rename(from, to);
  });
  const run = editor.commitBatch(owner, id);
  await Promise.race([paused.promise, run.then(() => assert.fail("write was not staged"))]);
  try {
    const peer = createService(base);
    assert.equal(await fs.readFile(path.join(root, "a.js"), "utf8"), modified["a.js"]);
    for (const [method, ...args] of [
      ["entries"],
      ["read", "a.js"],
      ["download", "a.js"],
      ["search", "old"],
      ["archive"],
      ["metadata", "a.js"],
      ["history", "a.js"],
      ["syncStatus"],
      ["publicationSnapshot"],
      ["toolSnapshot"],
      ["save", {}]
    ]) {
      await assert.rejects(peer[method](owner, ...args), /busy/, method);
    }
    await peer.create(other, { path: "x.txt" });
  } finally {
    resume.resolve();
    await run;
  }
  await verify(modified, 1);
});
test("a terminated process leaves durable evidence and the next ordinary read recovers the private draft", async t => {
  // Always exercise a release-scoped journal, including outside Actions.
  // A restart of the same build must have the same base in both processes.
  const previousRelease = process.env.RELEASE_SHA;
  if (!previousRelease) process.env.RELEASE_SHA = "d".repeat(40);
  t.after(() => {
    if (previousRelease === undefined) delete process.env.RELEASE_SHA;
    else process.env.RELEASE_SHA = previousRelease;
  });
  const { editor, root, base, verify } = await fixture(t);
  const { id } = await editor.previewReplacement(owner, query);
  const child = spawnSync(
    process.execPath,
    [
      "-e",
      `
   const fs=require("node:fs/promises"), rename=fs.rename, path=require("node:path");
   const [base,owner,id]=process.argv.slice(1);
   fs.rename=async(from,to)=>{
    if(to===path.join(base,owner,"b.js")) process.exit(87);
    return rename(from,to);
   };
   require("./services/codeEditor").createService(base).commitBatch(owner,id).catch(error=>{
    console.error(error.i18nKey || error.code || "unexpected batch failure");
    process.exit(86);
   });
 `,
      base,
      owner,
      id
    ],
    {
      cwd: path.resolve(__dirname, "../.."),
      timeout: 15000,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "test",
        RELEASE_SHA: process.env.RELEASE_SHA,
        SOURCE_EDITOR_BASE_SHA: process.env.SOURCE_EDITOR_BASE_SHA
      }
    }
  );
  assert.equal(child.status, 87, child.stderr.toString());
  assert.equal(await fs.readFile(path.join(root, "a.js"), "utf8"), modified["a.js"]);
  const recovered = createService(base);
  assert.equal((await recovered.search(owner, "old")).matches.length, 4);
  await verify();
  assert.equal((await recovered.batchStatus(owner, id)).status, "preview");
});
test("retain recovery files and keep only the affected workspace unavailable when rollback also fails", async t => {
  const { editor, root, verify } = await fixture(t);
  const { id } = await editor.previewReplacement(owner, query);
  const rename = fs.rename;
  const interceptor = t.mock.method(fs, "rename", async (from, to) => {
    if (to === path.join(root, "b.js") || from.includes("rollback-"))
      throw Object.assign(Error("simulated outage"), { code: "EIO" });
    return rename(from, to);
  });
  await assert.rejects(editor.commitBatch(owner, id), /batch_recovery/);
  await assert.rejects(editor.archive(owner), /batch_recovery/);
  await assert.rejects(editor.create(owner, { path: "new.txt" }), /batch_recovery/);
  assert.ok((await fs.stat(path.join(root, ".lock"))).isFile());
  await editor.create(other, { path: "new.txt" });
  interceptor.mock.restore();
  await verify();
  await assert.rejects(fs.stat(path.join(root, ".lock")), { code: "ENOENT" });
});
test("recovery after the receipt commit keeps the complete new draft even when the response was lost", async t => {
  const { editor, root, base, verify } = await fixture(t);
  const { id } = await editor.previewReplacement(owner, query);
  const unlink = fs.unlink;
  const interceptor = t.mock.method(fs, "unlink", async target => {
    if (target === path.join(root, ".lock")) throw Error("lost connection after receipt");
    return unlink(target);
  });
  await assert.rejects(editor.commitBatch(owner, id), /batch_recovery/);
  interceptor.mock.restore();
  const peer = createService(base);
  assert.equal((await peer.batchStatus(owner, id)).status, "committed");
  assert.equal((await peer.commitBatch(owner, id)).changed, false);
  await verify(modified, 1);
});
test("reject a different source, changed privileges, expired or incomplete previews, and exclude private images from ZIP", async t => {
  const { editor, root, verify } = await fixture(t);
  const { id } = await editor.previewReplacement(owner, query);
  const { run } = require("../../services/adminEditorPolicy");
  await assert.rejects(
    run({ role: "admin" }, () => editor.commitBatch(owner, id)),
    /release_target_changed/
  );
  const baseline = path.join(root, ".baseline.json");
  await fs.writeFile(baseline, JSON.stringify({ sha: "c".repeat(40) }));
  await assert.rejects(editor.commitBatch(owner, id), /release_target_changed/);
  await fs.unlink(baseline);
  const zip = await editor.archive(owner);
  for (const name of [".workspace", "plan.json", "-before", "-after", ".lock"]) assert.equal(zip.includes(name), false);
  const clock = Date.now();
  const now = t.mock.method(Date, "now", () => clock + 16 * 60000);
  await assert.rejects(editor.commitBatch(owner, id), /batch_expired/);
  now.mock.restore();
  await verify();
  await editor.create(owner, { path: "long.txt" });
  await editor.save(owner, { ...(await editor.read(owner, "long.txt")), content: "old".repeat(102) });
  await assert.rejects(editor.previewReplacement(owner, query), /search_limited/);
  await assert.rejects(editor.previewReplacement(owner, { ...query, replacement: "\0" }), /invalid_path/);
});
