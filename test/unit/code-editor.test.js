"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const yazl = require("yazl");
const { createService, analyze, relative } = require("../../services/codeEditor");
const permissions = require("../../services/adminPermissions");
const crypto = require("node:crypto");
const owner = "a".repeat(24),
  other = "b".repeat(24);
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "editor-unit-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return { editor: createService(root), root };
}
async function zip(entries) {
  const archive = new yazl.ZipFile(),
    chunks = [];
  for (const [name, content] of entries) archive.addBuffer(Buffer.from(content), name);
  const result = new Promise((resolve, reject) => {
    archive.outputStream.on("data", b => chunks.push(b));
    archive.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    archive.outputStream.on("error", reject);
  });
  archive.end();
  return result;
}
test("Code Editor syncs the Git tree and replaces binary files with a revision check", async t => {
  const { editor } = await fixture(t);
  const sha = "e".repeat(40);
  const oldValues = { RELEASE_SHA: process.env.RELEASE_SHA, UPDATE_SSH_ENABLED: process.env.UPDATE_SSH_ENABLED };
  Object.assign(process.env, { RELEASE_SHA: sha, UPDATE_SSH_ENABLED: "true" });
  t.after(() => {
    for (const [name, value] of Object.entries(oldValues)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const archive = await zip([
    [".github/workflows/code.yml", "name: Example\n"],
    ["Dockerfile", "FROM node:22\n"],
    ["docker-compose.yml", "services: {}\n"],
    ["android/app/src/main/Test.kt", "fun main() {}\n"],
    ["scripts/release.sh", "#!/bin/sh\n"],
    ["media/image.bin", Buffer.from([0, 1, 2])]
  ]);
  const digest = crypto.createHash("sha256").update(archive).digest("hex");
  t.mock.method(require("../../services/systemUpdates"), "readProduction", async () => ({
    repository: "fixture/app",
    repositoryId: 17,
    generation: "f".repeat(64)
  }));
  t.mock.method(require("../../services/systemUpdates"), "run", async command => {
    if (command === "editor-source-head") return { head: sha, main: sha };
    assert.equal(command, "editor-source " + sha + " 0");
    return { sha, offset: 0, size: archive.length, digest, data: archive.toString("base64") };
  });
  assert.equal((await editor.seed(owner)).count, 6);
  assert.match((await editor.read(owner, ".github/workflows/code.yml")).content, /Example/);
  assert.match((await editor.read(owner, "Dockerfile")).content, /node:22/);
  assert.equal((await editor.entries(owner, "android/app/src/main"))[0].name, "Test.kt");
  const filename = "media/image.bin";
  const original = await editor.metadata(owner, filename);
  const base64 = Buffer.from([3, 0, 4, 1]).toString("base64");
  await assert.rejects(editor.upload(owner, { path: filename, base64, revision: "wrong" }), /conflict/);
  await editor.upload(owner, { path: filename, base64, revision: original.revision });
  const snapshot = await editor.publicationSnapshot(owner);
  assert.equal(snapshot.baseSha, sha);
  assert.deepEqual(snapshot.files, [{ path: filename, beforeHash: original.revision, base64 }]);
  assert.deepEqual(await editor.diff(owner, filename), {
    path: filename,
    baseSha: sha,
    binary: true,
    originalSize: 3,
    modifiedSize: 4
  });
  assert.equal((await editor.sync(owner)).conflicts.length, 0);
  await assert.rejects(editor.create(owner, { path: ".env" }), /invalid_path/);
});

test("connected production refreshes legacy image drafts when the SSH switch is unset", async t => {
  const { editor, root } = await fixture(t);
  const base = "1".repeat(40),
    main = "2".repeat(40);
  const keys = ["RELEASE_SHA", "SOURCE_EDITOR_BASE_SHA", "UPDATE_SSH_ENABLED", "UPDATE_SSH_FINGERPRINT"];
  const old = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  t.after(() => {
    for (const key of keys) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });
  process.env.RELEASE_SHA = base;
  delete process.env.SOURCE_EDITOR_BASE_SHA;
  delete process.env.UPDATE_SSH_ENABLED;
  delete process.env.UPDATE_SSH_FINGERPRINT;
  const repository = require("../../services/codeEditorRepository");
  assert.equal(repository.connected(), false, "standalone with no host connection remains local");
  process.env.UPDATE_SSH_FINGERPRINT = "SHA256:fixture";
  assert.equal(repository.connected(), true, "the default-enabled host agent is also used by Code Editor");
  process.env.UPDATE_SSH_ENABLED = "false";
  assert.equal(repository.connected(), false, "the explicit host-agent kill switch wins");
  delete process.env.UPDATE_SSH_ENABLED;
  const source = path.join(root, "image");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "a.js"), "old-a");
  await fs.writeFile(path.join(source, "b.js"), "old-b");
  await editor.seed(owner, source);
  await editor.seed(other, source);
  await editor.save(owner, { ...(await editor.read(owner, "a.js")), content: "personal edit" });
  await editor.save(other, { ...(await editor.read(other, "b.js")), content: "conflicting edit" });
  const archive = await zip([
    ["a.js", "old-a"],
    ["b.js", "remote-b"],
    ["new.js", "new-main-file"]
  ]);
  const digest = crypto.createHash("sha256").update(archive).digest("hex");
  const updates = require("../../services/systemUpdates");
  t.mock.method(updates, "readProduction", async () => ({
    repository: "fixture/app",
    repositoryId: 17,
    generation: "f".repeat(64)
  }));
  t.mock.method(updates, "run", async command => {
    if (command === "editor-source-head") return { head: base, main };
    assert.equal(command, "editor-source " + main + " 0");
    return { sha: main, offset: 0, size: archive.length, digest, data: archive.toString("base64") };
  });
  const snapshot = await editor.publicationSnapshot(owner);
  assert.equal(snapshot.baseSha, main);
  assert.deepEqual(
    snapshot.files.map(f => f.path),
    ["a.js"]
  );
  assert.equal((await editor.read(owner, "a.js")).content, "personal edit");
  assert.equal((await editor.read(owner, "b.js")).content, "remote-b");
  assert.equal((await editor.read(owner, "new.js")).content, "new-main-file");
  assert.equal((await editor.sync(owner)).source, main);
  await assert.rejects(editor.publicationSnapshot(other), /publish_stale/);
  assert.equal((await editor.read(other, "b.js")).content, "conflicting edit");
  await assert.rejects(editor.read(other, "new.js"), /missing/);
  const synced = await editor.sync(other);
  assert.equal(synced.source, main);
  assert.equal(synced.conflicts.length, 1);
  assert.equal((await editor.read(other, "b.js")).content, "conflicting edit");
  assert.equal((await editor.read(other, "new.js")).content, "new-main-file");
  await assert.rejects(editor.publicationSnapshot(other), /publish_stale/);
});

test("editor files: owner isolation, revision CAS, previous version and atomic concurrent save", async t => {
  const { editor } = await fixture(t);
  await editor.create(owner, { path: "src", directory: true });
  await editor.create(owner, { path: "src/main.js" });
  const initial = await editor.read(owner, "src/main.js");
  const results = await Promise.allSettled([
    editor.save(owner, { path: initial.path, content: "const answer = 42;\n", revision: initial.revision }),
    editor.save(owner, { path: initial.path, content: "const answer = 43;\n", revision: initial.revision })
  ]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(results.filter(r => r.status === "rejected").length, 1);
  await assert.rejects(
    editor.save(owner, { path: initial.path, content: "overwrite", revision: initial.revision }),
    /code_editor.conflict/
  );
  const history = await editor.history(owner, initial.path);
  assert.equal(history.length, 1);
  assert.equal((await editor.version(owner, initial.path, history[0].id)).content, "");
  await assert.rejects(editor.read(other, initial.path), /code_editor.missing/);
  assert.deepEqual(await editor.entries(other), []);
});
test("editor management: upload collision, rename, history migration, binary download/delete and empty folders", async t => {
  const { editor } = await fixture(t);
  await editor.upload(owner, { path: "main.js", base64: Buffer.from("old").toString("base64") });
  const file = await editor.read(owner, "main.js");
  await editor.save(owner, { ...file, content: "new" });
  await assert.rejects(editor.upload(owner, { path: "main.js", base64: "eA==" }), /code_editor.exists/);
  await editor.copy(owner, { path: "main.js", to: "copy.js" });
  assert.equal((await editor.read(owner, "copy.js")).content, "new");
  await assert.rejects(editor.copy(owner, { path: "main.js", to: "copy.js" }), /code_editor.exists/);
  await editor.remove(owner, await editor.metadata(owner, "copy.js"));
  await editor.move(owner, { path: "main.js", to: "renamed.js" });
  assert.equal((await editor.read(owner, "renamed.js")).content, "new");
  const versions = await editor.history(owner, "renamed.js");
  assert.equal((await editor.version(owner, "renamed.js", versions[0].id)).content, "old");
  await editor.upload(owner, { path: "binary.dat", base64: Buffer.from([0, 255, 1]).toString("base64") });
  await assert.rejects(editor.read(owner, "binary.dat"), /code_editor.binary/);
  assert.deepEqual(await editor.download(owner, "binary.dat"), Buffer.from([0, 255, 1]));
  await editor.remove(owner, await editor.metadata(owner, "binary.dat"));
  assert.equal((await editor.entries(owner)).length, 1);
  await editor.create(owner, { path: "empty", directory: true });
  await editor.removeDirectory(owner, { path: "empty" });
  await editor.create(owner, { path: "not-empty", directory: true });
  await editor.create(owner, { path: "not-empty/keep.js" });
  await assert.rejects(editor.removeDirectory(owner, { path: "not-empty" }), e => e.code === "ENOTEMPTY");
  assert.equal((await editor.search(owner, "new")).matches[0].path, "renamed.js");
  assert.deepEqual(await editor.search(owner, " RENAMED.JS ", "path"), {
    matches: [{ path: "renamed.js" }],
    limited: false
  });
  assert.deepEqual(await editor.search(owner, "new", "path"), { matches: [], limited: false });
  assert.deepEqual(await editor.search(other, "renamed.js", "path"), { matches: [], limited: false });
});
test("editor path boundary rejects traversal, symlinks and internal history", async t => {
  const { editor, root } = await fixture(t);
  for (const value of [
    "../escape",
    "/etc/passwd",
    "a/../../b",
    "a\\b",
    ".git/config",
    ".history/key",
    "a//b",
    "a/./b",
    "",
    "x\u0000"
  ])
    assert.throws(() => relative(value), /code_editor.invalid_path/);
  await editor.entries(owner);
  const outside = path.join(root, "outside");
  await fs.mkdir(outside);
  await fs.symlink(outside, path.join(root, owner, "link"));
  await assert.rejects(editor.create(owner, { path: "link/escape.js" }), /code_editor.invalid_path/);
  assert.deepEqual(await fs.readdir(outside), []);
});
test("editor ZIP: valid nested extraction, collision, traversal, symlink and malformed cleanup", async t => {
  const { editor, root } = await fixture(t);
  const valid = await zip([
    ["src/a.js", "let a = 1;"],
    ["style.css", "a { color: red; }"]
  ]);
  await editor.upload(owner, { path: "project.zip", base64: valid.toString("base64") });
  assert.equal((await editor.extract(owner, { path: "project.zip", to: "project" })).count, 2);
  assert.equal((await editor.read(owner, "project/src/a.js")).content, "let a = 1;");
  await assert.rejects(editor.extract(owner, { path: "project.zip", to: "project" }), /code_editor.exists/);
  const evil = Buffer.from(await zip([["xxx/x.js", "bad"]]));
  for (let at = 0; (at = evil.indexOf("xxx/x.js", at)) >= 0; at += 8) evil.write("../x.js ", at);
  await editor.upload(owner, { path: "evil.zip", base64: evil.toString("base64") });
  await assert.rejects(editor.extract(owner, { path: "evil.zip", to: "evil" }));
  assert.equal(await fs.stat(path.join(root, owner, "evil")).catch(() => null), null);
  await editor.upload(owner, { path: "bad.zip", base64: Buffer.from("not a zip").toString("base64") });
  await assert.rejects(editor.extract(owner, { path: "bad.zip", to: "bad" }));
  assert.equal(await fs.stat(path.join(root, owner, ".staging")).catch(() => null), null);
  await editor.create(owner, { path: "after-failure.js" });
  const exported = await editor.archive(owner);
  assert.equal(exported.readUInt32LE(0), 0x04034b50);
});
test("editor seeding excludes secrets and non-source; cannot overwrite a workspace", async t => {
  const { editor, root } = await fixture(t);
  const source = path.join(root, "source");
  await fs.mkdir(path.join(source, "services"), { recursive: true });
  await fs.writeFile(path.join(source, "services/test.js"), "module.exports = 1;");
  await fs.writeFile(path.join(source, ".env"), "SECRET=never-copy");
  await fs.writeFile(path.join(source, "signing.key"), "PRIVATE");
  await fs.symlink("/etc/passwd", path.join(source, "services/secret.js"));
  await fs.writeFile(path.join(source, "server.js"), "console.log('source')");
  await editor.seed(owner, source);
  assert.equal((await editor.read(owner, "services/test.js")).content, "module.exports = 1;");
  assert.equal(
    (await editor.entries(owner, "", true)).some(e => /env|key|secret/.test(e.path)),
    false
  );
  await assert.rejects(editor.seed(owner, source), /code_editor.not_empty/);
});

test("smart sync preserves saved edits, refreshes untouched files and detects both-sided conflicts", async t => {
  const { editor, root } = await fixture(t);
  const source = path.join(root, "deployed");
  await fs.mkdir(path.join(source, "services"), { recursive: true });
  await fs.writeFile(path.join(source, "services/same.js"), "old");
  await fs.writeFile(path.join(source, "services/conflict.js"), "old");
  await fs.writeFile(path.join(source, ".env"), "NO_EXPORT=1");
  assert.equal((await editor.sync(owner, source)).conflicts.length, 0);
  assert.equal((await editor.read(owner, "services/same.js")).content, "old");
  const ours = await editor.read(owner, "services/conflict.js");
  await editor.save(owner, { ...ours, content: "draft" });
  await fs.writeFile(path.join(source, "services/same.js"), "deployed-v2");
  await fs.writeFile(path.join(source, "services/conflict.js"), "deployed-v2");
  await fs.writeFile(path.join(source, "services/added.js"), "new");
  const result = await editor.sync(owner, source);
  assert.equal((await editor.read(owner, "services/same.js")).content, "deployed-v2");
  assert.equal((await editor.read(owner, "services/conflict.js")).content, "draft");
  assert.equal((await editor.read(owner, "services/added.js")).content, "new");
  assert.deepEqual(
    result.conflicts.map(c => c.path),
    ["services/conflict.js"]
  );
  assert.equal((await editor.syncStatus(owner)).conflicts.length, 1);
  assert.equal(
    (await editor.entries(owner, "", true)).some(e => e.path.includes(".env")),
    false
  );
  assert.deepEqual(
    (await editor.sync(owner, source)).conflicts.map(c => c.path),
    ["services/conflict.js"]
  );
  await editor.resolveSync(
    owner,
    { path: "services/conflict.js", choice: "keep", revision: (await editor.syncStatus(owner)).conflicts[0].revision },
    source
  );
  assert.equal((await editor.syncStatus(owner)).conflicts.length, 0);
  assert.equal((await editor.read(owner, "services/conflict.js")).content, "draft");
});
test("content search gives revision-bound non-overlapping literal ranges, independent of case by default", async t => {
  const { editor } = await fixture(t);
  const texts = {
    "one.txt": "🌍 ĐẸP [a$] \r\nAlpha ALPHA alpha",
    "two.txt": "alpha",
    "three.txt": "aLpHa"
  };
  for (const [name, content] of Object.entries(texts)) {
    await editor.create(owner, { path: name });
    await editor.save(owner, { ...(await editor.read(owner, name)), content });
  }
  const result = await editor.search(owner, "Alpha");
  assert.equal(result.fileCount, 3);
  assert.equal(result.matches.length, 5);
  assert.deepEqual(
    result.matches.map(m => texts[m.path].slice(m.start, m.end)),
    ["Alpha", "ALPHA", "alpha", "aLpHa", "alpha"]
  );
  assert.deepEqual(
    result.matches.slice(0, 3).map(m => [m.line, m.column]),
    [
      [2, 1],
      [2, 7],
      [2, 13]
    ]
  );
  for (const hit of result.matches) assert.equal(hit.revision, (await editor.read(owner, hit.path)).revision);
  const exact = await editor.search(owner, "Alpha", "content", { matchCase: true });
  assert.equal(exact.fileCount, 1);
  assert.equal(exact.matches.length, 1);
  assert.equal((await editor.search(owner, "đẹp")).matches[0].column, 4);
  assert.equal((await editor.search(owner, "[a$]")).matches.length, 1);
  assert.equal((await editor.search(other, "alpha")).matches.length, 0);
});
test("a complete page of matches stays usable and truncated results are reported", async t => {
  const { editor } = await fixture(t);
  await editor.create(owner, { path: "many.txt" });
  for (const size of [100, 101]) {
    await editor.save(owner, { ...(await editor.read(owner, "many.txt")), content: ".".repeat(size) });
    const data = await editor.search(owner, ".");
    assert.equal(data.matches.length, 100);
    assert.equal(data.limited, size === 101);
  }
});
test("Admin can follow bounded content pages but a stale continuation cannot attach to a new revision", async t => {
  const { editor } = await fixture(t);
  const policy = require("../../services/adminEditorPolicy");
  await editor.create(owner, { path: "large.txt" });
  await editor.save(owner, { ...(await editor.read(owner, "large.txt")), content: "😀B\n".repeat(1001) });
  const search = (cursor, q = "b") =>
    policy.run({ role: "admin" }, () => editor.search(owner, q, "content", { cursor }));
  const first = await search();
  assert.equal(first.matches.length, 1000);
  assert.equal(first.limited, true);
  const last = await search(first.next);
  assert.equal(last.limited, false);
  assert.equal(last.matches.length, 1);
  assert.equal(last.matches[0].line, 1001);
  assert.equal(last.matches[0].column, 3);
  await assert.rejects(search(first.next, "c"), { i18nKey: "code_editor.conflict" });
  await assert.rejects(editor.search(owner, "b", "content", { cursor: first.next }), {
    i18nKey: "code_editor.invalid_path"
  });
  await editor.save(owner, { ...(await editor.read(owner, "large.txt")), content: "B" });
  await assert.rejects(search(first.next), { i18nKey: "code_editor.conflict" });
});
test("sync returns only requested editable content and refuses stale toolbar replacements", async t => {
  const { editor, root } = await fixture(t);
  const source = path.join(root, "deployed");
  await fs.mkdir(source);
  const files = ["app.js", "removed.js", "binary.js"];
  for (const name of files) await fs.writeFile(path.join(source, name), "v1");
  await editor.sync(owner, source);
  for (const name of files) {
    const original = await editor.read(owner, name);
    await editor.save(owner, { ...original, content: "private draft" });
    await assert.rejects(editor.source(owner, original, source), /conflict/);
    assert.equal((await editor.read(owner, name)).content, "private draft");
  }
  await fs.writeFile(path.join(source, files[0]), "v2");
  await fs.unlink(path.join(source, files[1]));
  await fs.writeFile(path.join(source, files[2]), Buffer.from([255, 0, 1]));
  const { conflicts } = await editor.sync(owner, source);
  assert.equal(conflicts.length, 3);
  for (const { path, revision } of conflicts) {
    const data = await editor.resolveSync(owner, { path, revision, choice: "source", includeFile: true }, source);
    if (path === files[0]) {
      assert.equal(data.content, "v2");
      assert.equal(data.revision, (await editor.read(owner, path)).revision);
    } else {
      assert.equal(data[path === files[1] ? "removed" : "binary"], true);
      assert.ok(!Object.hasOwn(data, "content"));
    }
  }
});
test("smart sync source resolution restores deployed content and can preserve local additions", async t => {
  const { editor, root } = await fixture(t);
  const source = path.join(root, "deployed");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "app.js"), "v1");
  await editor.sync(owner, source);
  const v1 = await editor.read(owner, "app.js");
  await editor.save(owner, { ...v1, content: "my edit" });
  await editor.create(owner, { path: "local.js" });
  await fs.writeFile(path.join(source, "app.js"), "v2");
  await editor.sync(owner, source);
  await assert.rejects(
    editor.resolveSync(owner, { path: "local.js", choice: "source" }, source),
    /code_editor.conflict/
  );
  await assert.rejects(
    editor.resolveSync(owner, { path: "app.js", choice: "source", revision: "stale" }, source),
    /code_editor.conflict/
  );
  await editor.resolveSync(
    owner,
    { path: "app.js", choice: "source", revision: (await editor.syncStatus(owner)).conflicts[0].revision },
    source
  );
  assert.equal((await editor.read(owner, "app.js")).content, "v2");
  assert.ok((await editor.entries(owner, "", true)).some(e => e.path === "local.js"));
  assert.equal((await editor.history(owner, "app.js")).length >= 1, true);
});
test("clear draft requires exact revision, excludes other owners, rejects active release and terminal", async t => {
  const { editor, root } = await fixture(t);
  await editor.create(owner, { path: "file.js" });
  await editor.create(other, { path: "other.js" });
  const state = await editor.syncStatus(owner);
  await assert.rejects(editor.clearDraft(owner, { confirm: "NO", revision: state.revision }), /code_editor.conflict/);
  await editor.create(owner, { path: "added.js" });
  await assert.rejects(
    editor.clearDraft(owner, { confirm: "DELETE", revision: state.revision }),
    /code_editor.conflict/
  );
  const dir = path.join(root, owner);
  await fs.writeFile(path.join(dir, ".publication.json"), JSON.stringify({ result: { status: "ci" } }));
  await assert.rejects(
    editor.clearDraft(owner, { confirm: "DELETE", revision: (await editor.syncStatus(owner)).revision }),
    /code_editor.busy/
  );
  await fs.writeFile(path.join(dir, ".publication.json"), JSON.stringify({ result: { status: "deployed" } }));
  await fs.writeFile(path.join(dir, ".tools.json"), JSON.stringify({ status: "running" }));
  await assert.rejects(
    editor.clearDraft(owner, { confirm: "DELETE", revision: (await editor.syncStatus(owner)).revision }),
    /code_editor.busy/
  );
  await fs.writeFile(path.join(dir, ".tools.json"), JSON.stringify({ status: "stopped" }));
  const updated = await editor.syncStatus(owner);
  assert.equal((await editor.clearDraft(owner, { confirm: "DELETE", revision: updated.revision })).removed, 2);
  assert.deepEqual(await editor.entries(owner), []);
  assert.equal((await editor.entries(other)).length, 1);
  assert.equal((await editor.syncStatus(owner)).conflicts.length, 0);
});
test("sync conflicts block publication until manually resolved", async t => {
  const { editor, root } = await fixture(t);
  const sha = process.env.RELEASE_SHA;
  process.env.RELEASE_SHA = "a".repeat(40);
  t.after(() => {
    if (sha === undefined) delete process.env.RELEASE_SHA;
    else process.env.RELEASE_SHA = sha;
  });
  const source = path.join(root, "source");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "app.js"), "a");
  await editor.sync(owner, source);
  const current = await editor.read(owner, "app.js");
  await editor.save(owner, { ...current, content: "draft" });
  await fs.writeFile(path.join(source, "app.js"), "new deployed");
  await editor.sync(owner, source);
  await assert.rejects(editor.publicationSnapshot(owner, source), /code_editor.publish_stale/);
  await editor.resolveSync(
    owner,
    { path: "app.js", choice: "keep", revision: (await editor.syncStatus(owner)).conflicts[0].revision },
    source
  );
  const snapshot = await editor.publicationSnapshot(owner, source);
  assert.equal(snapshot.files.length, 1);
  assert.equal(snapshot.files[0].path, "app.js");
});

test("editor checks and formatting parse code without executing it", async () => {
  const good = await analyze({ path: "file.js", content: "globalThis.__editorExecuted = true;const a=1" }, true);
  assert.equal(good.supported, true);
  assert.equal(good.diagnostics.length, 0);
  assert.match(good.content, /const a = 1/);
  assert.equal(globalThis.__editorExecuted, undefined);
  const bad = await analyze({ path: "file.js", content: "const x = ;" });
  assert.equal(bad.diagnostics.length, 1);
  assert.ok(bad.diagnostics[0].line >= 1);
  assert.equal((await analyze({ path: "view.ejs", content: "<% if ( %>broken" })).diagnostics.length, 1);
  assert.equal(
    (await analyze({ path: "view.ejs", content: "<% globalThis.__editorExecuted = true; %>" })).diagnostics.length,
    0
  );
  assert.equal(globalThis.__editorExecuted, undefined);
  assert.equal((await analyze({ path: "custom.unknown", content: "hello" })).supported, false);
  await assert.rejects(
    analyze({ path: "large.js", content: "x".repeat(4 * 1024 * 1024 + 1) }),
    /code_editor.file_too_large/
  );
});
test("editor routes require source-code permission for reads, checks, vendors and writes", () => {
  for (const method of ["GET", "POST", "DELETE"])
    for (const suffix of ["", "/file", "/check", "/vendor/vs/loader.js", "/upload", "/save"])
      assert.equal(permissions.forRequest({ originalUrl: "/api/admin/code-editor" + suffix, method }), "layout.code");
});

test("editor upload supports exact 12 MiB canonical base64 without regex stack overflow", async t => {
  const { editor } = await fixture(t);
  const bytes = Buffer.alloc(12 * 1024 * 1024, 1);
  await editor.upload(owner, { path: "large.bin", base64: bytes.toString("base64") });
  assert.deepEqual(await editor.download(owner, "large.bin"), bytes);
  await assert.rejects(editor.upload(owner, { path: "invalid.bin", base64: "a===" }), /code_editor.invalid_upload/);
});

test("editor permission routing handles Express case-insensitive aliases", () => {
  for (const method of ["GET", "POST"])
    assert.equal(permissions.forRequest({ originalUrl: "/API/ADMIN/CODE-EDITOR/file", method }), "layout.code");
});

test("editor state reads do not compete with a workspace write lock; mutations remain serialized", async t => {
  const { editor, root } = await fixture(t);
  const publication = { id: "c".repeat(24), result: { status: "checking" } },
    tools = { id: "d".repeat(24) };
  await editor.publication(owner, publication);
  await editor.toolState(owner, tools);
  const baseSha = "e".repeat(40);
  await fs.writeFile(path.join(root, owner, ".baseline.json"), JSON.stringify({ sha: baseSha }));
  const held = path.join(root, owner, ".lock");
  await fs.mkdir(held);
  try {
    const values = await Promise.all(
      Array.from({ length: 20 }, (_, i) => (i % 2 ? editor.publication(owner) : editor.toolState(owner)))
    );
    values.forEach((value, i) => assert.deepEqual(value, i % 2 ? publication : tools));
    assert.equal(await editor.workspaceBase(owner), baseSha);
    await assert.rejects(editor.toolState(owner, {}), /busy/);
    await assert.rejects(editor.publication(owner, {}), /busy/);
  } finally {
    await fs.rm(held, { recursive: true, force: true });
  }
  await editor.toolState(owner, {});
  assert.deepEqual(await editor.toolState(owner), {});
});
