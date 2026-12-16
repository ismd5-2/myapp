"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createService } = require("../../services/codeEditor");
const owner = "a".repeat(24);
const device = "1".repeat(24);
const otherOwner = "b".repeat(24);
const secondDevice = "2".repeat(24);
const content = "Unsaved private text 🌙";
async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "editor-session-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const service = createService(base);
  const name = "a.js";
  await service.create(owner, { path: name });
  const file = await service.read(owner, name);
  const tab = {
    path: name,
    revision: file.revision,
    content,
    position: { lineNumber: 1, column: 4 },
    scrollTop: 50,
    scrollLeft: 8
  };
  const empty = await service.sessionInfo(owner, device);
  const request = { scope: empty.scope, revision: empty.revision, tabs: [tab], active: name };
  return { base, service, file, request };
}
test("only the verified account, device and repository can access acknowledged buffers", async t => {
  const { base, service, request, file } = await fixture(t);
  const state = await service.saveSession(owner, device, request);
  assert.ok(state.revision);
  assert.equal(state.dirty, 1);
  assert.equal(JSON.stringify(state).includes(content), false);
  const restored = await createService(base).restoreSession(owner, device, state);
  assert.deepEqual(restored.tabs, request.tabs);
  assert.equal(restored.active, file.path);
  assert.equal((await service.read(owner, file.path)).content, "");
  assert.equal((await service.search(owner, "Unsaved")).matches.length, 0);
  assert.equal((await service.archive(owner)).includes("sessions"), false);
  assert.deepEqual(
    (await service.entries(owner)).map(e => e.path),
    [file.path]
  );
  for (const [id, dev] of [
    [owner, secondDevice],
    [otherOwner, device]
  ]) {
    assert.equal((await service.sessionInfo(id, dev)).dirty, 0);
    await assert.rejects(service.restoreSession(id, dev, state), /session_changed/);
    await assert.rejects(service.saveSession(id, dev, request), /session_changed/);
  }
  await assert.rejects(service.sessionInfo(owner, ""), /invalid_path/);
});
test("a concurrent browser, changed saved file, invalid path or expired revision cannot overwrite a protected buffer", async t => {
  const { service, request, file } = await fixture(t);
  const state = await service.saveSession(owner, device, request);
  await assert.rejects(service.saveSession(owner, device, { ...request, tabs: [] }), /session_changed/);
  await service.save(owner, { ...file, content: "later on disk" });
  const copy = await service.restoreSession(owner, device, state);
  assert.equal(copy.tabs[0].content, content);
  assert.notEqual((await service.read(owner, file.path)).revision, copy.tabs[0].revision);
  const next = { ...request, revision: state.revision };
  await assert.rejects(
    service.saveSession(owner, device, { ...next, tabs: [{ ...request.tabs[0], path: "../private" }] }),
    /invalid_path/
  );
  await assert.rejects(
    service.saveSession(owner, device, { ...next, tabs: [...request.tabs, ...request.tabs] }),
    /invalid_path/
  );
  await assert.rejects(
    service.saveSession(owner, device, { ...next, tabs: [{ ...request.tabs[0], content: "bad\0data" }] }),
    /binary/
  );
  assert.equal((await service.restoreSession(owner, device, state)).tabs[0].content, content);
  const clock = Date.now();
  t.mock.method(Date, "now", () => clock + 8 * 24 * 3600000);
  assert.equal((await service.sessionInfo(owner, device)).dirty, 0);
  await assert.rejects(service.restoreSession(owner, device, state), /session_changed/);
});
test("explicit session discard is revision checked and distinct from deleting saved files", async t => {
  const { service, request, file } = await fixture(t);
  const saved = await service.saveSession(owner, device, request);
  await assert.rejects(service.saveSession(owner, device, { ...request, clear: true }), /session_changed/);
  const cleared = await service.saveSession(owner, device, { ...saved, clear: true });
  assert.equal(cleared.dirty, 0);
  assert.equal(cleared.count, 0);
  assert.deepEqual(await service.read(owner, file.path), file);
  await assert.rejects(service.restoreSession(owner, device, saved), /session_changed/);
});
test("view-only updates can reuse text only within the last acknowledged file revision", async t => {
  const { service, request } = await fixture(t);
  const saved = await service.saveSession(owner, device, request);
  const { content: old, ...row } = request.tabs[0];
  const info = await service.saveSession(owner, device, {
    ...request,
    revision: saved.revision,
    tabs: [{ ...row, reuse: true, scrollTop: 155 }]
  });
  const copy = await service.restoreSession(owner, device, info);
  assert.equal(copy.tabs[0].content, old);
  assert.equal(copy.tabs[0].scrollTop, 155);
  await assert.rejects(
    service.saveSession(owner, device, {
      ...request,
      revision: info.revision,
      tabs: [{ ...row, reuse: true, revision: "b".repeat(64) }]
    }),
    /session_changed/
  );
});
test("a different GitHub App repository and an unverified identity never receive the previous recovery copy", async t => {
  const savedSource = process.env.SOURCE_EDITOR_BASE_SHA,
    savedSSH = process.env.UPDATE_SSH_ENABLED;
  t.after(() => {
    if (savedSource === undefined) delete process.env.SOURCE_EDITOR_BASE_SHA;
    else process.env.SOURCE_EDITOR_BASE_SHA = savedSource;
    if (savedSSH === undefined) delete process.env.UPDATE_SSH_ENABLED;
    else process.env.UPDATE_SSH_ENABLED = savedSSH;
  });
  let source = { repositoryId: 101, repository: "fixture/sample", generation: "1".repeat(64) };
  t.mock.method(require("../../services/systemUpdates"), "readProduction", async () => source);
  process.env.SOURCE_EDITOR_BASE_SHA = "d".repeat(40);
  process.env.UPDATE_SSH_ENABLED = "true";
  const { service, request } = await fixture(t);
  const saved = await service.saveSession(owner, device, request);
  source = { ...source, repositoryId: 102 };
  assert.equal((await service.sessionInfo(owner, device)).count, 0);
  await assert.rejects(service.restoreSession(owner, device, saved), /session_changed/);
  source = { ...source, transportError: true };
  await assert.rejects(service.sessionInfo(owner, device), /release_target_changed/);
});
