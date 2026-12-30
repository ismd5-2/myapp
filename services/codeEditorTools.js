"use strict";
const crypto = require("node:crypto");
const editor = require("./codeEditor");
const branches = require("./codeEditorBranches");
const editorPolicy = require("./adminEditorPolicy");
const updates = require("./systemUpdates");
const realtime = require("./realtime");
const permissions = require("./adminPermissions");
const { satisfiesAdminReauth } = require("../middleware/adminAction");
const AppError = require("./appError");
const watchers = new Map(),
  busy = new Set();
const fail = key => {
  throw new AppError(409, "code_editor." + key);
};
async function state(owner) {
  const saved = await editor.toolState(owner);
  if (!saved.id) return { status: "stopped" };
  try {
    const data = await updates.run("editor-tools " + saved.id + " state", "{}");
    if (data.status === "stopped") return { id: saved.id, status: "stopped" };
    if (!data.ok) return { id: saved.id, status: "unavailable" };
    return { id: saved.id, status: "running", ...data };
  } catch {
    return { id: saved.id, status: "unavailable" };
  }
}
function emitState(owner, value, io = realtime.io) {
  // Filesystem workspaces are single-node; emit only to this account's currently authorized sessions.
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    const data = socket.data;
    if (
      data.userId === String(owner) &&
      !data.sessionInvalid &&
      data.adminAccessVerified &&
      Date.now() < data.expiresAt &&
      permissions.can(data.user, "layout.code") &&
      permissions.can(data.user, "system.write")
    )
      socket.emit("code-editor:tools", branches.id() ? { ...value, workspace: branches.id() } : value);
  }
}
function watch(owner) {
  if (watchers.has(branches.key(owner))) return;
  let running = false,
    last = -1;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const value = await state(owner);
      if (value.sequence !== last || value.status !== "running") {
        last = value.sequence;
        emitState(owner, value);
      }
      if (value.status !== "running") unwatch(owner);
    } finally {
      running = false;
    }
  }, 2000);
  timer.unref?.();
  const expiry = setTimeout(() => unwatch(owner), 60 * 60000);
  expiry.unref?.();
  watchers.set(branches.key(owner), { timer, expiry });
}
function unwatch(owner) {
  const item = watchers.get(branches.key(owner));
  if (item) {
    clearInterval(item.timer);
    clearTimeout(item.expiry);
    watchers.delete(branches.key(owner));
  }
}
async function action(owner, data) {
  if (busy.has(owner)) fail("busy");
  busy.add(owner);
  try {
    const current = await editor.toolState(owner);
    if (data.action === "start") {
      if (current.id) {
        const previous = await state(owner);
        if (previous.status === "running") {
          watch(owner);
          return previous;
        }
        if (previous.status === "unavailable") fail("tools_unavailable");
      }
      const { baseSha, files, hashes } = await editor.toolSnapshot(owner);
      const id = crypto.randomBytes(12).toString("hex");
      // Persist owner binding before any external work. Never accept an id from a browser.
      await editor.toolState(owner, { id, hashes });
      const result = await updates.run(
        "editor-tools " + id + " start",
        JSON.stringify({ baseSha, files, unlimited: editorPolicy.unlimited() })
      );
      if (!result.ok) fail("tools_unavailable");
      watch(owner);
      return state(owner);
    }
    if (!current.id) fail("tools_not_running");
    if (data.action === "import") {
      const file = await updates.run(
        "editor-tools " + current.id + " file",
        JSON.stringify({ path: data.path, unlimited: editorPolicy.unlimited() })
      );
      if (!file.ok || file.path !== data.path) fail("tools_unavailable");
      const result = await editor.toolImport(owner, {
        path: data.path,
        content: file.content,
        revision: current.hashes[data.path] ?? null
      });
      current.hashes[data.path] = result.revision;
      await editor.toolState(owner, current);
      return result;
    }
    if (!["input", "interrupt", "debug", "stop"].includes(data.action)) fail("invalid_path");
    const payload = data.action === "debug" ? { ...data, unlimited: editorPolicy.unlimited() } : data;
    const result = await updates.run("editor-tools " + current.id + " " + data.action, JSON.stringify(payload));
    if (!result.ok) throw new AppError(400, "code_editor.tools_command_failed", { reason: result.error });
    if (data.action === "stop") {
      unwatch(owner);
      await editor.toolState(owner, {});
      return { status: "stopped" };
    }
    watch(owner);
    return state(owner);
  } finally {
    busy.delete(owner);
  }
}
const terminalQueues = new Map();
async function terminalInput(socket, input) {
  const data = socket.data;
  if (
    !data.userId ||
    !data.authSessionId ||
    data.sessionInvalid ||
    Date.now() >= data.expiresAt ||
    !permissions.can(data.user, "layout.code") ||
    !permissions.can(data.user, "system.write")
  )
    throw new AppError(403, "errors.forbidden");
  const trust = require("./adminDeviceTrust");
  const req = trust.socketRequest(data.user, data.authSessionId, socket);
  if (!(await trust.authorize(req))) throw new AppError(403, "admin_device.required");
  if (!satisfiesAdminReauth(req)) throw new AppError(403, "auth.reauthentication_required");
  if (!input || !["input", "resize"].includes(input.action)) throw new AppError(400, "errors.validation");
  if (input.action === "input" && (typeof input.text !== "string" || Buffer.byteLength(input.text) > 8192))
    throw new AppError(400, "errors.validation");
  if (
    input.action === "resize" &&
    (!Number.isInteger(input.cols) ||
      input.cols < 10 ||
      input.cols > 300 ||
      !Number.isInteger(input.rows) ||
      input.rows < 2 ||
      input.rows > 200)
  )
    throw new AppError(400, "errors.validation");
  const owner = String(data.userId);
  const { workspace, ...payload } = input;
  if (workspace)
    return editorPolicy.run(data.user, () =>
      editor.withBranch(owner, workspace, () => sendTerminal(socket, owner, payload, req))
    );
  return sendTerminal(socket, owner, payload, req);
}
async function sendTerminal(socket, owner, input, req) {
  const data = socket.data;
  if (terminalQueues.has(owner)) throw new AppError(409, "code_editor.busy");
  terminalQueues.set(owner, true);
  try {
    const current = await editor.toolState(owner);
    if (!current.id) fail("tools_not_running");
    if (
      !socket.connected ||
      data.sessionInvalid ||
      Date.now() >= data.expiresAt ||
      !permissions.can(data.user, "layout.code") ||
      !permissions.can(data.user, "system.write")
    )
      throw new AppError(403, "errors.forbidden");
    if (!satisfiesAdminReauth(req)) throw new AppError(403, "auth.reauthentication_required");
    const result = await updates.run("editor-tools " + current.id + " " + input.action, JSON.stringify(input));
    if (!result.ok) fail("tools_command_failed");
    // Once the host accepted bytes, never report a retryable busy response for
    // a failed subsequent refresh: retrying would duplicate terminal input.
    try {
      emitState(owner, await state(owner));
    } catch {}
    watch(owner);
    return { accepted: true };
  } finally {
    terminalQueues.delete(owner);
  }
}
function attach(io) {
  if (!io) return;
  io.on("connection", socket => {
    let pending = false;
    socket.on("code-editor:terminal-input", async (payload, ack) => {
      if (typeof ack !== "function") return;
      if (!permissions.can(socket.data.user, "layout.code") || !permissions.can(socket.data.user, "system.write"))
        return ack({ error: "forbidden" });
      if (pending) return ack({ error: "busy" });
      pending = true;
      try {
        await terminalInput(socket, payload);
        ack({ accepted: true });
      } catch (error) {
        ack({
          error: ["auth.reauthentication_required", "admin_device.required"].includes(error.i18nKey)
            ? "reauthentication_required"
            : error.i18nKey === "code_editor.busy"
              ? "busy"
              : "unavailable"
        });
      } finally {
        pending = false;
      }
    });
  });
}
async function history() {
  const sha = process.env.RELEASE_SHA || "";
  if (!/^[a-f0-9]{40}$/.test(sha)) fail("publish_stale");
  return updates.run("editor-git " + sha);
}
module.exports = { state, action, watch, unwatch, history, emitState, terminalInput, attach };
