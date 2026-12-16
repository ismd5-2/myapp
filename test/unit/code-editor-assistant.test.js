"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os"),
  fs = require("node:fs/promises"),
  path = require("node:path");
const editorService = require("../../services/codeEditor");
const profiles = require("../../services/adminAssistantProfiles");
const provider = require("../../services/adminAssistantProvider");
const access = require("../../services/codeEditorAccess");
const usage = require("../../services/adminAssistantUsage");
const AppError = require("../../services/appError");
const owner = "a".repeat(24);
const req = {
  user: { role: "admin", _id: owner },
  authSessionId: "b".repeat(24),
  adminActionContext: { device: "c".repeat(24) }
};
const file = "services/helper.js";
const snippet = "const a = 1;\r\nconst b = 2;\r\nconst c = 3;";
const prefix = "// only local\r\n",
  suffix = "\r\n// end local";
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "editor-ai-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const editor = editorService.createService(root);
  await editor.create(owner, { path: "services", directory: true });
  await editor.create(owner, { path: file });
  const read = () => editor.read(owner, file);
  const write = async content => editor.save(owner, { ...(await read()), content });
  await write(prefix + snippet + suffix);
  const profile = {
    id: "legacy",
    revision: 1,
    protocol: "responses",
    name: "Test",
    model: "local",
    baseUrl: "https://assistant.example.test/v1",
    authMode: "none",
    enabled: true,
    editorAllowed: true,
    inputPrice: 0.5,
    outputPrice: 1,
    capabilities: { json: true }
  };
  const state = {
    count: 0,
    allow: true,
    reply: { summary: "review", code: snippet.replace("1", "11").replace("3", "33") }
  };
  t.mock.method(profiles, "read", async () => profile);
  t.mock.method(access, "verify", async req => {
    if (!state.allow) throw new AppError(403, "errors.forbidden");
    return req;
  });
  t.mock.method(usage, "run", async (_req, _profile, _input, fn) => fn());
  t.mock.method(provider, "complete", async (_profile, input) => {
    state.count++;
    state.input = input;
    if (state.during) await state.during();
    return { content: JSON.stringify(state.reply), calls: state.calls || [] };
  });
  const review = async (opts = {}) =>
    editor.assistant(req, "review", {
      enabled: true,
      task: "debug",
      path: file,
      revision: (await read()).revision,
      start: prefix.length,
      end: prefix.length + snippet.length,
      ...opts
    });
  const send = (item, opts = {}, signal) =>
    editor.assistant(req, "send", { id: item.id, approved: true, ...opts }, signal);
  return { editor, read, write, state, profile, review, send };
}
test("opt in for each provider, review exact saved selection, consume once and apply only approved groups to the draft", async t => {
  const { editor, read, review, profile, state, send } = await fixture(t);
  profile.editorAllowed = false;
  await assert.rejects(review(), /ai_disabled/);
  delete profile.editorAllowed;
  await assert.rejects(review(), /ai_disabled/);
  profile.editorAllowed = true;
  await assert.rejects(review({ enabled: false }), /ai_selection/);
  const item = await review();
  assert.equal(item.text, snippet);
  assert.ok(item.estimate > 0);
  assert.equal(state.count, 0);
  const result = await send(item);
  assert.equal(state.count, 1);
  assert.equal(state.input.messages.length, 1);
  assert.equal(state.input.messages[0].content, snippet);
  assert.deepEqual(state.input.tools, undefined);
  assert.equal(JSON.stringify(state.input).includes(file), false);
  assert.equal(result.hunks.length, 2);
  await assert.rejects(send(item), /ai_expired/);
  const batch = await editor.assistant(req, "select", { id: result.id, selected: [1] });
  assert.equal((await read()).content, prefix + snippet + suffix);
  assert.equal(batch.kind, "assistant");
  assert.ok(batch.expiresAt <= result.expiresAt);
  await editor.commitBatch(owner, batch.id, false, req);
  assert.equal((await read()).content, prefix + snippet.replace("3", "33") + suffix);
  await editor.commitBatch(owner, batch.id, true);
  assert.equal((await read()).content, prefix + snippet + suffix);
});
test("an outstanding AI diff follows the verified device, profile and live permission through final commit", async t => {
  const { editor, read, review, profile, state, send } = await fixture(t);
  const result = await send(await review());
  const batch = await editor.assistant(req, "select", { id: result.id, selected: [0] });
  const otherDevice = { ...req, adminActionContext: { device: "d".repeat(24) } };
  const commit = caller => editor.commitBatch(owner, batch.id, false, caller);
  await assert.rejects(editor.batchDiff(owner, batch.id, file, false, otherDevice), /ai_expired/);
  await assert.rejects(commit(otherDevice), /ai_expired/);
  state.allow = false;
  await assert.rejects(commit(req), /forbidden/);
  state.allow = true;
  profile.editorAllowed = false;
  await assert.rejects(editor.batchStatus(owner, batch.id, req), /ai_disabled/);
  await assert.rejects(commit(req), /ai_disabled/);
  profile.editorAllowed = true;
  profile.revision++;
  await assert.rejects(commit(req), /ai_expired/);
  assert.equal((await read()).content, prefix + snippet + suffix);
  assert.equal(state.count, 1);
});
test("do not submit denied paths, secret fragments, altered revisions or revoked provider permissions", async t => {
  const { write, review, profile, state, send } = await fixture(t);
  await assert.rejects(review({ path: "services/auth.js" }), /ai_selection/);
  await assert.rejects(review({ path: ".env" }), /ai_selection/);
  await assert.rejects(send(await review(), { approved: false }), /ai_consent/);
  const original = await review();
  profile.revision++;
  await assert.rejects(send(original), /ai_expired/);
  const other = await review();
  state.allow = false;
  await assert.rejects(send(other), /forbidden/);
  state.allow = true;
  await write('const password = "not-a-real-password";');
  await assert.rejects(review({ start: 18, end: 24 }), /ai_secret/);
  await assert.rejects(send(other), /conflict/);
  assert.equal(state.count, 0);
});
test("expiry, cancellation and rejection never store changes, including a stale response", async t => {
  const { editor, write, read, state, review, send } = await fixture(t);
  const first = await review();
  await editor.assistant(req, "reject", { id: first.id });
  await assert.rejects(send(first), /ai_expired/);
  const second = await review();
  const now = Date.now();
  const clock = t.mock.method(Date, "now", () => now + 700000);
  await assert.rejects(send(second), /ai_expired/);
  clock.mock.restore();
  const abort = new AbortController();
  state.during = () => abort.abort();
  await assert.rejects(send(await review(), {}, abort.signal), /ai_cancelled/);
  state.during = async () => write("newer draft");
  await assert.rejects(send(await review()), /conflict/);
  assert.equal((await read()).content, "newer draft");
  assert.equal((await editor.batchStatus(owner)).status, "empty");
});
test("invalid schema, provider tool calls, secrets and changed user roles cannot produce a patch", async t => {
  const { editor, state, review, send } = await fixture(t);
  for (const reply of [
    {},
    null,
    { summary: "ok", code: "fake", extra: 1 },
    { summary: "ok", code: 'const password = "example";' }
  ]) {
    state.reply = reply;
    await assert.rejects(send(await review()), /ai_invalid/);
  }
  state.reply = { summary: "review", code: "hello" };
  state.calls = [{ name: "publish" }];
  await assert.rejects(send(await review()), /ai_invalid/);
  const item = await review();
  await assert.rejects(
    editor.assistant({ ...req, user: { ...req.user, role: "user" } }, "send", { id: item.id, approved: true }),
    /forbidden/
  );
  await assert.rejects(
    editor.assistant({ ...req, authSessionId: "0".repeat(24) }, "send", { id: item.id, approved: true }),
    /ai_expired/
  );
  state.calls = [];
  await assert.rejects(send(await review({ task: "explain" })), /ai_invalid/);
  state.reply = { summary: "only explanation", code: "" };
  assert.equal((await send(await review({ task: "explain" }))).hunks.length, 0);
  state.reply = { summary: "check", code: "assert.equal(b, 2);" };
  assert.ok((await send(await review({ task: "tests" }))).hunks[0].after.includes("assert.equal"));
});
