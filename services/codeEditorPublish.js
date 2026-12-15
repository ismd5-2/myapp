"use strict";
const crypto = require("node:crypto");
const editor = require("./codeEditor");
const selection = require("./codeEditorSelection");
const branches = require("./codeEditorBranches");
const workflowStudio = require("./workflowStudio");
const updates = require("./systemUpdates");
const realtime = require("./realtime");
const AppError = require("./appError");
const taskTelemetry = require("./tasks/adapters/codeEditor");
const watchers = new Map();
const active = new Set(["queued", "checking", "pushing", "ci", "merging", "deploying", "unknown"]);
const streamingSteps = new Set(["runner", "checks", "tests", "build", "rollout", "pushing"]);
const publicState = state => (state?.id ? { id: state.id, ...state.result } : {});
const refreshes = new Map();
async function status(owner, { live = false } = {}) {
  const state = await editor.publication(owner);
  if (!state.id || (!live && !active.has(state.result?.status))) return publicState(state);
  if (refreshes.has(branches.key(owner))) return refreshes.get(branches.key(owner));
  const pending = reconcile(owner, state);
  refreshes.set(branches.key(owner), pending);
  try {
    return await pending;
  } finally {
    refreshes.delete(branches.key(owner));
  }
}
async function reconcile(owner, state) {
  try {
    const { logs, ...receipt } = await updates.run("editor-status " + state.id);
    const result = {
      mode: state.result?.mode,
      baseSha: state.result?.baseSha,
      ...receipt,
      ...(state.result?.files ? { files: state.result.files } : {})
    };
    if (result.id !== state.id) throw new Error("receipt_mismatch");
    if (result.code === "receipt_missing" && state.result) {
      return active.has(state.result.status) ? { ...publicState(state), ...receipt } : publicState(state);
    }
    if (JSON.stringify(state.result) !== JSON.stringify(result)) {
      if (["deployed", "published", "review_merged"].includes(result.status) && state.result?.status !== result.status)
        await editor.publicationComplete(owner, { ...state, result });
      await editor.publication(owner, { ...state, result }, state.id);
    }
    await taskTelemetry.capture(owner, result).catch(() => {});
    return { ...publicState({ ...state, result }), ...(logs ? { logs } : {}) };
  } catch {
    const value = publicState(state);
    return active.has(value.status) ? { ...value, status: "unknown", code: "connection" } : value;
  }
}
function watch(owner, initial) {
  if (watchers.has(branches.key(owner)) || !active.has(initial?.status)) return;
  let previous;
  const schedule = delay => {
    const timer = setTimeout(tick, delay);
    timer.unref?.();
    watchers.set(branches.key(owner), timer);
  };
  const tick = async () => {
    try {
      const value = await status(owner, { live: true });
      const signature = JSON.stringify(value);
      if (signature !== previous) {
        previous = signature;
        realtime.emitLocalUser(
          owner,
          "code-editor:publication",
          branches.id() ? { ...value, workspace: branches.id() } : value
        );
      }
      if (!active.has(value.status)) {
        watchers.delete(branches.key(owner));
        return;
      }
      schedule(
        value.status !== "unknown" && (streamingSteps.has(value.step) || value.status === "queued") ? 2000 : 8000
      );
    } catch {
      schedule(8000);
    }
  };
  schedule(1000);
}
const submissions = new Set();
const { revision } = selection;
function normalizeCommitDetails({ commitMessage, commitDescription }) {
  if (commitMessage === undefined && commitDescription === undefined) return null;
  if (typeof commitMessage !== "string" || (commitDescription !== undefined && typeof commitDescription !== "string"))
    throw new AppError(400, "code_editor.release_publish_commit_details");
  const message = commitMessage.trim();
  const description = (commitDescription ?? "").replace(/\r\n?/g, "\n").trim();
  if (
    !message ||
    [...message].length > 120 ||
    /[\x00-\x1f\x7f\u0085\u2028\u2029\uD800-\uDFFF]/u.test(commitMessage) ||
    [...description].length > 4000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uD800-\uDFFF]/u.test(commitDescription ?? "")
  )
    throw new AppError(400, "code_editor.release_publish_commit_details");
  return { commitMessage: message, commitDescription: description };
}
async function changes(owner, filter) {
  const previous = await status(owner);
  const full = await editor.publicationSnapshot(owner);
  if (filter !== undefined && (filter?.revision !== revision(full) || !Array.isArray(filter.selected)))
    throw new AppError(409, "code_editor.selection_changed");
  const snapshot = selection.select(full, filter?.selected);
  const currentRevision = revision(snapshot);
  const saved = previous.retryable === true ? await editor.publication(owner) : null;
  const retry =
    saved?.result?.retryable === true && saved.id === previous.id && saved.revision === currentRevision
      ? { repository: previous.repository, ...saved.commitDetails }
      : null;
  return {
    revision: currentRevision,
    canSelect: selection.partialAllowed(),
    renames: snapshot.renames?.filter(([from]) => snapshot.files.some(file => file.path === from)) || [],
    ...(snapshot.partial ? { selected: snapshot.files.map(file => file.path) } : {}),
    baseSha: snapshot.baseSha,
    runtimeSha: process.env.RELEASE_SHA || "",
    ...(retry ? { retry } : {}),
    files: snapshot.files.map(file => ({
      path: file.path,
      action: file.base64 === null ? "deleted" : file.beforeHash ? "modified" : "added"
    }))
  };
}
async function target() {
  const setup = await updates.readSetup();
  const repository = setup?.identity?.configuredName;
  if (setup?.transportError || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repository || ""))
    throw new AppError(503, "code_editor.release_target_unavailable");
  return { repository, branch: "main" };
}
async function history(owner) {
  const state = await editor.publication(owner);
  return [state.result, ...(state.history || [])].filter(Boolean);
}
async function publish(owner, expected, options = {}) {
  const mode = options.check === true ? "check" : options.apply === true ? "apply" : "push";
  const commitDetails = mode === "push" ? normalizeCommitDetails(options) : null;
  if (submissions.has(branches.key(owner))) throw new AppError(409, "code_editor.busy");
  submissions.add(branches.key(owner));
  try {
    const previous = await status(owner);
    if (active.has(previous.status)) {
      watch(owner, previous);
      return previous;
    }
    if (mode === "apply" && options.selected !== undefined) throw new AppError(409, "code_editor.apply_full");
    const snapshot = selection.select(await editor.publicationSnapshot(owner), options.selected);
    if (expected !== revision(snapshot)) throw new AppError(409, "code_editor.conflict");
    if (!snapshot.files.length) return { status: "unchanged" };
    if (mode !== "apply") workflowStudio.validate(snapshot.files);
    const repository = mode === "push" ? options.repository : undefined;
    if (snapshot.binding && mode === "push" && repository !== snapshot.binding.repository)
      throw new AppError(409, "code_editor.release_target_changed");
    if (repository !== undefined) {
      if (typeof repository !== "string") throw new AppError(400, "errors.bad_request");
      if (repository !== (await target()).repository) throw new AppError(409, "code_editor.release_target_changed");
    }
    const saved = await editor.publication(owner);
    const resume =
      mode === "push" &&
      previous.retryable === true &&
      saved.revision === expected &&
      previous.repository === repository &&
      previous.id === saved.id;
    if (
      resume &&
      commitDetails &&
      (commitDetails.commitMessage !== saved.commitDetails?.commitMessage ||
        commitDetails.commitDescription !== saved.commitDetails?.commitDescription)
    )
      throw new AppError(409, "code_editor.release_commit_locked");
    const id = resume ? previous.id : crypto.randomBytes(12).toString("hex");
    const state = {
      id,
      hashes: snapshot.hashes,
      ...(snapshot.binding ? { binding: snapshot.binding } : {}),
      revision: expected,
      commitDetails: resume ? saved.commitDetails : commitDetails,
      result: {
        id,
        status: "unknown",
        mode,
        liveProgress: true,
        ...(mode !== "push" ? { tests: "pending" } : {}),
        baseSha: snapshot.baseSha,
        files: snapshot.files.map(file => file.path)
      }
    };
    // Persist identity before SSH: a lost response must never create a second job.
    await editor.publication(owner, state, previous.id || null, resume ? undefined : snapshot);
    try {
      const result = await updates.run(
        "editor-" + (mode === "push" ? "publish" : mode) + " " + id + " " + snapshot.baseSha,
        JSON.stringify(
          resume
            ? { resume: true }
            : {
                files: snapshot.files,
                ...(snapshot.binding ? { source: snapshot.binding } : {}),
                unlimited: require("./adminEditorPolicy").unlimited(),
                ...(repository ? { repository } : {}),
                ...commitDetails,
                ...(mode !== "push" ? { owner, runTests: true, runtimeSha: process.env.RELEASE_SHA } : {})
              }
        )
      );
      if (result.id !== id) throw new Error("receipt_mismatch");
      state.result = { ...state.result, ...result };
    } catch (error) {
      state.result =
        error instanceof AppError && error.statusCode === 413 && error.i18nKey === "code_editor.release_publish_limit"
          ? { ...state.result, status: "failed", code: "publish_limit" }
          : { ...state.result, status: "unknown", code: "connection" };
    }
    await editor.publication(owner, state, id);
    await taskTelemetry.capture(owner, state.result).catch(() => {});
    watch(owner, state.result);
    return publicState(state);
  } finally {
    submissions.delete(branches.key(owner));
  }
}
async function log(owner, phase, offset, receiptId) {
  const state = await editor.publication(owner);
  const id = receiptId || state.id;
  if (!/^[a-f0-9]{24}$/.test(id || "")) return { lines: [], next: null, truncated: false };
  if (id !== state.id && !(state.history || []).some(item => item.id === id))
    throw new AppError(404, "code_editor.missing");
  if (
    !/^(runner|checks|tests|build|rollout|push)$/.test(phase) ||
    !/^[0-9]{1,6}$/.test(offset) ||
    Number(offset) > 262144
  )
    throw new AppError(400, "errors.bad_request");
  return updates.run("editor-log " + id + " " + phase + " " + offset);
}

module.exports = { publish, status, watch, changes, revision, publicState, log, target, history };
