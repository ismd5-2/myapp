"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs/promises");
const os = require("node:os");
const { createService } = require("../../services/codeEditor");
const { select, revision } = require("../../services/codeEditorSelection");
const owner = "a".repeat(24),
  other = "b".repeat(24),
  device = "c".repeat(24);
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "draft-branches-"));
  const source = path.join(dir, "source");
  const prev = process.env.RELEASE_SHA;
  process.env.RELEASE_SHA = "1".repeat(40);
  t.after(async () => {
    if (prev === undefined) delete process.env.RELEASE_SHA;
    else process.env.RELEASE_SHA = prev;
    await fs.rm(dir, { recursive: true, force: true });
  });
  await fs.mkdir(source);
  for (const file of ["a.js", "b.js", "c.js"]) await fs.writeFile(path.join(source, file), file);
  const editor = createService(path.join(dir, "drafts"));
  await editor.seed(owner, source);
  const change = async (file, content) => editor.save(owner, { ...(await editor.read(owner, file)), content });
  await change("a.js", "A");
  await change("b.js", "B");
  return { source, editor, change };
}
test("named drafts preserve saved contents, isolate device recovery, pins, tools and release revisions", async t => {
  const { source, editor, change } = await fixture(t);
  const session = await editor.sessionInfo(owner, device);
  const original = await editor.publicationSnapshot(owner, source);
  await editor.saveCheckpoint(owner, { name: "main" });
  await editor.pin(owner, { path: "a.js", pinned: true });
  await editor.toolState(owner, { id: "d".repeat(24) });
  const branch = await editor.createBranch(owner, { name: "feature/one" });
  await assert.rejects(editor.createBranch(owner, { name: "../escape" }), /branch_invalid/);
  await assert.rejects(editor.createBranch(owner, { name: branch.name }), /exists/);
  await assert.rejects(
    editor.withBranch(other, branch.id, () => editor.read(other, "a.js")),
    /branch_missing/
  );
  assert.deepEqual((await editor.listBranches(other)).items, []);
  const work = fn => editor.withBranch(owner, branch.id, fn);
  await work(async () => {
    assert.equal((await editor.read(owner, "a.js")).content, "A");
    assert.deepEqual((await editor.checkpoints(owner)).items, []);
    assert.deepEqual((await editor.library(owner)).pinned, []);
    assert.deepEqual(await editor.toolState(owner), {});
    assert.notEqual((await editor.sessionInfo(owner, device)).scope, session.scope);
    const copy = await editor.publicationSnapshot(owner, source);
    assert.notEqual(revision(original), revision(copy));
    assert.equal((await editor.listBranches(owner)).active, branch.id);
    await change("a.js", "private");
    await assert.rejects(editor.read(other, "a.js"), /branch_missing/);
  });
  const [ours, theirs] = await Promise.all([editor.read(owner, "a.js"), work(() => editor.read(owner, "a.js"))]);
  assert.equal(ours.content, "A");
  assert.equal(theirs.content, "private");
});
test("partial publication retains pending edits across completion and sync, and treats edited rename pairs as one selection", async t => {
  const { source, editor, change } = await fixture(t);
  const full = await editor.publicationSnapshot(owner, source);
  const part = select(full, ["a.js"]);
  assert.notEqual(revision(part), revision(full));
  assert.deepEqual(
    part.files.map(item => item.path),
    ["a.js"]
  );
  await fs.writeFile(path.join(source, "a.js"), "A");
  const mergeSha = "2".repeat(40);
  await editor.publicationComplete(owner, { hashes: part.hashes, result: { mergeSha } });
  process.env.RELEASE_SHA = mergeSha;
  assert.equal((await editor.sync(owner, source)).conflicts.length, 0);
  assert.deepEqual(
    (await editor.publicationSnapshot(owner, source)).files.map(item => item.path),
    ["b.js"]
  );
  await editor.move(owner, { path: "a.js", to: "renamed.js" });
  await change("renamed.js", "moved and changed");
  await editor.remove(owner, await editor.metadata(owner, "c.js"));
  const snapshot = await editor.publicationSnapshot(owner, source);
  assert.deepEqual(snapshot.renames, [["a.js", "renamed.js"]]);
  for (const names of [[], ["a.js", "a.js"], ["no-file.js"], ["renamed.js"], ["a.js"]])
    assert.throws(() => select(snapshot, names), /selection_changed|rename_pair/);
  const rename = select(snapshot, ["a.js", "renamed.js"]);
  assert.equal(rename.files.length, 2);
  assert.deepEqual(
    select(snapshot, ["c.js"]).files.map(item => item.base64),
    [null]
  );
  assert.ok(rename.hashes["c.js"]);
  assert.equal(Object.hasOwn(rename.hashes, "a.js"), false);
  assert.equal(rename.hashes["renamed.js"], snapshot.hashes["renamed.js"]);
  const saved = process.env.CODE_EDITOR_PARTIAL_PUBLISH;
  try {
    process.env.CODE_EDITOR_PARTIAL_PUBLISH = "off";
    assert.throws(() => select(snapshot, ["c.js"]), /partial_disabled/);
    assert.equal(select(snapshot), snapshot);
  } finally {
    if (saved === undefined) delete process.env.CODE_EDITOR_PARTIAL_PUBLISH;
    else process.env.CODE_EDITOR_PARTIAL_PUBLISH = saved;
  }
});
for (const visibility of ["public", "private"])
  test(
    "only the reviewed " + visibility + " GitHub App source and subset reach the host check, PR and receipt",
    async t => {
      const { source, editor } = await fixture(t);
      const api = require("../../services/codeEditor");
      const publisher = require("../../services/codeEditorPublish");
      const updates = require("../../services/systemUpdates");
      const target = {
        repository: "team/project-" + visibility,
        repositoryId: visibility === "public" ? 19 : 28,
        generation: "c".repeat(64)
      };
      const snapshot = { ...(await editor.publicationSnapshot(owner, source)), binding: target };
      const ssh = process.env.UPDATE_SSH_ENABLED;
      t.after(() => {
        if (ssh === undefined) delete process.env.UPDATE_SSH_ENABLED;
        else process.env.UPDATE_SSH_ENABLED = ssh;
      });
      process.env.UPDATE_SSH_ENABLED = "true";
      t.mock.method(updates, "readProduction", async () => target);
      let current = snapshot;
      t.mock.method(api, "publicationSnapshot", async () => current);
      t.mock.method(api, "publication", (...args) => editor.publication(...args));
      t.mock.method(updates, "readSetup", async () => ({
        identity: { configuredName: target.repository, visibility }
      }));
      const calls = [];
      t.mock.method(updates, "run", async (command, input) => {
        const [action, id, sha] = command.split(" ");
        calls.push({ action, sha, payload: JSON.parse(input) });
        return { id, status: action === "editor-check" ? "checked" : "review_required" };
      });
      t.mock.method(require("../../services/tasks/adapters/codeEditor"), "capture", async () => {});
      const all = await publisher.changes(owner);
      const selected = ["a.js"];
      const part = await publisher.changes(owner, { revision: all.revision, selected });
      assert.deepEqual(
        part.files.map(item => item.path),
        selected
      );
      assert.notEqual(part.revision, all.revision);
      const opts = { repository: target.repository, commitMessage: "Review one file", selected };
      for (const changed of [
        { ...snapshot, branch: "d".repeat(32) },
        { ...snapshot, baseSha: "9".repeat(40) },
        { ...snapshot, binding: { ...target, generation: "e".repeat(64) } },
        { ...snapshot, binding: { ...target, repositoryId: 777 } },
        { ...snapshot, binding: { ...target, repository: "other/app" } }
      ]) {
        current = changed;
        await assert.rejects(publisher.publish(owner, part.revision, opts), /conflict/);
        await assert.rejects(publisher.changes(owner, { revision: all.revision, selected }), /selection_changed/);
      }
      current = snapshot;
      await assert.rejects(publisher.publish(owner, all.revision, opts), /conflict/);
      await assert.rejects(publisher.publish(owner, part.revision, { ...opts, apply: true }), /apply_full/);
      assert.equal(calls.length, 0);
      for (const request of [{ check: true, selected }, opts]) {
        const result = await publisher.publish(owner, part.revision, request);
        assert.deepEqual(result.files, selected);
        assert.deepEqual(
          calls.at(-1).payload.files.map(item => item.path),
          selected
        );
        assert.deepEqual(calls.at(-1).payload.source, target);
        assert.equal(calls.at(-1).sha, snapshot.baseSha);
      }
      assert.deepEqual(
        calls.map(item => item.action),
        ["editor-check", "editor-publish"]
      );
    }
  );
test("the host pages Git blame for exact paths and suppresses e-mail, code and other revisions", async t => {
  const { execFileSync } = require("node:child_process");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "blame-"));
  t.after(() => fs.rm(dir, { force: true, recursive: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q", "--initial-branch=main");
  const file = "team notes.txt";
  await fs.writeFile(path.join(dir, file), "private draft text\n".repeat(100) + "\n");
  git("add", "--", file);
  git("-c", "user.name=Example Author", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "sample");
  const head = git("rev-parse", "HEAD");
  const run = (sha, start, name = file) =>
    JSON.parse(
      execFileSync(
        "php",
        [
          "-r",
          [
            'define("APP_DIR",$argv[1]);require $argv[2];',
            'try{ echo json_encode(editorGitBlame($argv[3],$argv[4],(int)$argv[5])); }catch(Throwable $error){echo "false";}'
          ].join(""),
          dir,
          path.resolve("scripts/code-editor-tools.php"),
          sha,
          name,
          String(start)
        ],
        { encoding: "utf8" }
      )
    );
  const first = run(head, 1);
  assert.equal(first.lines.length, 100);
  assert.equal(first.lines[0].author, "Example Author");
  assert.equal(first.next, 101);
  assert.equal(run(head, first.next).lines[0].number, 101);
  assert.equal(run(head, 1, "../bad"), false);
  assert.equal(run("e".repeat(40), 1), false);
  assert.doesNotMatch(JSON.stringify(first), /example.invalid|draft text/);
  const updates = require("../../services/systemUpdates");
  assert.equal(updates.allowed("editor-blame " + head + " 1"), true);
  assert.equal(updates.allowed("editor-blame " + head + " -4"), false);
});
test("a selected remote branch and incoming object must still match the reviewed Monaco merge", async t => {
  const source = require("../../services/adminSourceOperations");
  const api = require("../../services/codeEditor");
  const bridge = require("../../services/adminHostBridge");
  const sha = "a".repeat(40),
    file = "component.js";
  const request = { user: { _id: owner, role: "admin" } };
  const incoming = { sha256: "b".repeat(64), content: "incoming\n" };
  let target = "b".repeat(40);
  t.mock.method(api, "conflictView", async () => ({
    path: file,
    baseSha: sha,
    runtimeSha: sha,
    theirsHash: "9".repeat(64),
    ours: { content: "ours\n", revision: "5".repeat(64) }
  }));
  t.mock.method(bridge, "run", async (_host, action) =>
    action === "branches"
      ? { items: [{ branch: "origin/feature", sha: target }] }
      : { baseSha: sha, base: { content: "base\n" }, theirs: incoming }
  );
  const write = t.mock.method(api, "resolveConflict", async () => ({ path: file, revision: "d".repeat(64) }));
  t.mock.method(require("../../services/audit"), "record", async () => true);
  const compared = await source.comparison(request, { path: file, targetSha: target, targetBranch: "origin/feature" });
  const approved = { ...compared, revision: compared.ours.revision, content: "merged" };
  await source.resolve(request, approved);
  target = "c".repeat(40);
  await assert.rejects(source.resolve(request, approved), /release_target_changed/);
  target = compared.comparisonSha;
  incoming.sha256 = "d".repeat(64);
  await assert.rejects(source.resolve(request, approved), /release_target_changed/);
  assert.equal(write.mock.calls.length, 1);
});
