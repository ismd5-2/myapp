"use strict";
const crypto = require("node:crypto");
const editor = require("./codeEditor");
const updates = require("./systemUpdates");
const realtime = require("./realtime");
const AppError = require("./appError");
const watchers = new Map();
const active = new Set(["queued", "checking", "pushing", "ci", "merging", "deploying", "unknown"]);
const publicState = state => (state?.id ? { id: state.id, ...state.result } : {});
const refreshes = new Map();
async function status(owner) {
  if (refreshes.has(owner)) return refreshes.get(owner);
  const pending = reconcile(owner);
  refreshes.set(owner, pending);
  try {
    return await pending;
  } finally {
    refreshes.delete(owner);
  }
}
async function reconcile(owner) {
  const state = await editor.publication(owner);
  if (!state.id || !active.has(state.result?.status)) return publicState(state);
  try {
    const result = await updates.run("editor-status " + state.id);
    if (result.id !== state.id) throw new Error("receipt_mismatch");
    if (result.status === "deployed") await editor.publicationComplete(owner, { ...state, result });
    await editor.publication(owner, { ...state, result }, state.id);
    return publicState({ ...state, result });
  } catch {
    return publicState({ ...state, result: { ...state.result, status: "unknown", code: "connection" } });
  }
}
function watch(owner) {
  if (watchers.has(owner)) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const value = await status(owner);
      realtime.emitLocalUser(owner, "code-editor:publication", value);
      if (!active.has(value.status)) {
        clearInterval(watchers.get(owner));
        watchers.delete(owner);
      }
    } catch {
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, 10000);
  timer.unref?.();
  watchers.set(owner, timer);
}
const submissions = new Set();
function revision(snapshot) {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({ baseSha: snapshot.baseSha, runtimeSha: process.env.RELEASE_SHA || "", files: snapshot.files })
    )
    .digest("hex");
}
async function changes(owner) {
  await status(owner);
  const snapshot = await editor.publicationSnapshot(owner);
  return {
    revision: revision(snapshot),
    baseSha: snapshot.baseSha,
    files: snapshot.files.map(file => ({
      path: file.path,
      action: file.base64 === null ? "deleted" : file.beforeHash ? "modified" : "added"
    }))
  };
}
async function publish(owner, expected, options = {}) {
  const mode = options.check === true ? "check" : options.apply === true ? "apply" : "push";
  const runTests = mode === "check" ? true : options.runTests;
  if (mode === "apply" && typeof runTests !== "boolean") throw new AppError(400, "errors.bad_request");
  if (submissions.has(owner)) throw new AppError(409, "code_editor.busy");
  submissions.add(owner);
  try {
    const previous = await status(owner);
    if (active.has(previous.status)) {
      watch(owner);
      return previous;
    }
    const snapshot = await editor.publicationSnapshot(owner);
    if (expected !== revision(snapshot)) throw new AppError(409, "code_editor.conflict");
    if (!snapshot.files.length) return { status: "unchanged" };
    const id = crypto.randomBytes(12).toString("hex");
    const state = { id, hashes: snapshot.hashes, result: { id, status: "unknown", mode } };
    // Persist identity before SSH: a lost response must never create a second job.
    await editor.publication(owner, state, previous.id || null);
    try {
      state.result = await updates.run(
        "editor-" + (mode === "push" ? "publish" : mode) + " " + id + " " + snapshot.baseSha,
        JSON.stringify({
          files: snapshot.files,
          unlimited: require("./adminEditorPolicy").unlimited(),
          ...(mode !== "push" ? { owner, runTests, runtimeSha: process.env.RELEASE_SHA } : {})
        })
      );
      if (state.result.id !== id) throw new Error("receipt_mismatch");
    } catch (error) {
      state.result =
        error instanceof AppError && error.statusCode === 413 && error.i18nKey === "code_editor.release_publish_limit"
          ? { id, status: "failed", code: "publish_limit", mode }
          : { id, status: "unknown", code: "connection", mode };
    }
    await editor.publication(owner, state, id);
    if (active.has(state.result.status)) watch(owner);
    return publicState(state);
  } finally {
    submissions.delete(owner);
  }
}
async function log(owner, phase, offset) {
  const state = await editor.publication(owner);
  if (!/^[a-f0-9]{24}$/.test(state.id || "")) return { lines: [], next: null, truncated: false };
  if (!/^(runner|checks|build|push)$/.test(phase) || !/^[0-9]{1,6}$/.test(offset) || Number(offset) > 262144)
    throw new AppError(400, "errors.bad_request");
  return updates.run("editor-log " + state.id + " " + phase + " " + offset);
}

module.exports = { publish, status, watch, changes, revision, publicState, log };
