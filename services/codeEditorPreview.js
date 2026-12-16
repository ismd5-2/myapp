"use strict";

const { createHash, randomBytes } = require("node:crypto");
const { isIPv4 } = require("node:net");
const editor = require("./codeEditor");
const updates = require("./systemUpdates");
const realtime = require("./realtime");
const permissions = require("./adminPermissions");
const accountControl = require("./accountControl");
const AuthSession = require("../models/AuthSession");
const AdminTrustedDevice = require("../models/AdminTrustedDevice");
const User = require("../models/User");
const AppError = require("./appError");
const releaseIdentity = require("./releaseIdentity");
const previewConfig = require("./codeEditorPreviewConfig");

const sha256 = value => createHash("sha256").update(value).digest("hex");
const grants = new Map();
const sessions = new Map();
const branches = require("./codeEditorBranches");
const sameBranch = item => (item?.workspace || "") === branches.id();
const previewPath =
  /^(?:(?:app|server|instrumentation)\.(?:js|mjs|cjs)|(?:services|routers|middleware|models)\/.+\.(?:js|mjs|cjs)|views\/.+\.ejs|(?:public|admin-assets)\/.+\.(?:css|js|mjs))$/;
const excluded = /(?:^|\/)\./;
const fail = (key, status = 409) => {
  throw new AppError(status, "code_editor.preview_" + key);
};

function can(user) {
  return user?.role === "admin" && ["layout.code", "capacity.write"].every(grant => permissions.can(user, grant));
}

function snapshot(source, runtimeSha) {
  const files = [],
    pending = [];
  for (const file of source.files) {
    if (!previewPath.test(file.path) || excluded.test(file.path)) {
      pending.push(file.path);
      continue;
    }
    files.push({
      path: file.path,
      beforeHash: file.beforeHash ?? null,
      base64: file.base64,
      ...(file.mode ? { mode: file.mode } : {})
    });
  }
  const baseSha = source.baseSha;
  const releaseRevision = require("./codeEditorSelection").revision(source, runtimeSha);
  const revision = sha256(JSON.stringify({ baseSha, runtimeSha, files }));
  return { baseSha, runtimeSha, files, revision, releaseRevision, pending };
}

function backendRevision(files) {
  const modules = files
    .filter(f => !/^(?:public|views|admin-assets)\//.test(f.path))
    .map(f => [f.path, sha256(f.base64 ?? "deleted")])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return modules.length ? sha256(JSON.stringify(modules)) : "base";
}

function state(item) {
  return {
    enabled: true,
    ...(item.workspace ? { workspace: item.workspace } : {}),
    status: item.status,
    origin: item.origin,
    baseSha: item.baseSha,
    revision: item.revision,
    releaseRevision: item.releaseRevision,
    expiresAt: item.expires,
    pending: item.pending,
    update: item.update,
    previousRestored: item.previousRestored,
    error: item.error
  };
}

function emit(item, io = realtime.io) {
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    const data = socket.data;
    if (
      String(data.authSessionId) === item.session &&
      data.adminAccessVerified &&
      !data.sessionInvalid &&
      Date.now() < data.expiresAt &&
      can(data.user)
    )
      socket.emit("code-editor:preview", state(item));
  }
}

function current(session) {
  const item = sessions.get(String(session));
  if (item && item.expires > Date.now()) return item;
  if (item) sessions.delete(item.session);
  return null;
}

const activeSession = (account, session) => ({
  _id: session,
  user: account,
  revokedAt: null,
  expiresAt: { $gt: new Date() }
});

const host = (item, action, input = {}) =>
  updates.run(
    "editor-preview " + item.id + " " + action,
    JSON.stringify({
      account: item.account,
      owner: sha256(item.account + ":" + item.session).slice(0, 32),
      ...input
    })
  );

async function settings(user, session) {
  const origin = previewConfig.origin();
  if (!can(user) || !origin) return { enabled: false };
  const item = current(session);
  if (item && !sameBranch(item))
    return { enabled: true, status: "failed", error: "preview_busy", otherWorkspace: true };
  if (item) return state(item);
  try {
    const result = await host({ id: "0".repeat(32), account: String(user._id), session: String(session) }, "config");
    return result.origin === origin ? result : { enabled: false };
  } catch {
    return { enabled: false };
  }
}

function queue(item) {
  if (item.closing || item.timer || item.running || !item.dirty) return;
  item.timer = setTimeout(() => {
    item.timer = null;
    item.running = reconcile(item).finally(() => {
      item.running = null;
      queue(item);
    });
  }, 180);
  item.timer.unref?.();
}

async function reconcile(item) {
  item.dirty = false;
  item.update = undefined;
  item.status = item.started ? "syncing" : "starting";
  emit(item);
  try {
    const runtime = releaseIdentity.current();
    const next = snapshot(await editor.publicationSnapshot(item.account), runtime.releaseSha);
    if (
      next.baseSha !== (runtime.gitBaseSha || runtime.releaseSha) ||
      (item.baseSha && (next.baseSha !== item.baseSha || next.runtimeSha !== item.runtimeSha))
    )
      fail("source_changed");
    const backend = backendRevision(next.files);
    if (!item.started || next.revision !== item.revision) {
      item.update = backend !== (item.backend || "base") ? "restart" : "reload";
      emit(item);
      const value = await host(item, item.started ? "sync" : "start", {
        ...next,
        ...(runtime.sourceDigest ? { runtimeDigest: runtime.sourceDigest } : {})
      });
      if (
        value?.status !== "ready" ||
        value.revision !== next.revision ||
        value.id !== item.id ||
        value.sha !== next.baseSha ||
        value.origin !== item.origin ||
        !isIPv4(value.address) ||
        !Number.isSafeInteger(value.expiresAtUnix)
      )
        fail("unavailable");
      Object.assign(item, {
        address: value.address,
        baseSha: next.baseSha,
        runtimeSha: next.runtimeSha,
        expires: Math.min(item.expires, value.expiresAtUnix * 1000),
        revision: next.revision,
        backend,
        started: true
      });
    }
    item.status = "ready";
    item.releaseRevision = next.releaseRevision;
    item.pending = next.pending;
    item.error = undefined;
    item.previousRestored = false;
  } catch (error) {
    item.status = "failed";
    item.update = undefined;
    item.previousRestored = error.message === "preview_previous_restored";
    item.error =
      error.i18nKey === "code_editor.preview_source_changed" ||
      error.i18nKey === "code_editor.publish_stale" ||
      error.message === "publish_stale"
        ? "source_changed"
        : "unavailable";
  }
  if (!item.closing) emit(item);
}

async function start(user, session) {
  if (!can(user) || !/^[a-f0-9]{24}$/.test(String(session))) fail("forbidden", 403);
  const key = String(session);
  const existing = current(key);
  if (existing && !sameBranch(existing)) fail("busy");
  if (existing) {
    existing.dirty = true;
    queue(existing);
    return state(existing);
  }
  const configured = await settings(user, session);
  if (!configured.enabled || !/^https:\/\/[a-z0-9][a-z0-9.-]*\.[a-z]{2,63}$/.test(configured.origin || ""))
    fail("unavailable", 503);
  const sessionRecord = await AuthSession.findOne(activeSession(user._id, key))
    .select("adminDevice adminTrustVersion")
    .lean();
  if (!sessionRecord?.adminDevice) fail("forbidden", 403);
  if (sessions.has(key)) {
    if (!sameBranch(sessions.get(key))) fail("busy");
    return state(sessions.get(key));
  }
  for (const id of sessions.keys()) current(id);
  if (sessions.size) fail("busy");
  const item = {
    id: randomBytes(16).toString("hex"),
    account: String(user._id),
    session: key,
    workspace: branches.id(),
    device: sessionRecord.adminDevice,
    trustVersion: sessionRecord.adminTrustVersion,
    origin: configured.origin,
    status: "starting",
    expires: Date.now() + 30 * 60000,
    dirty: true
  };
  sessions.set(key, item);
  queue(item);
  return state(item);
}

function changed(user, session) {
  if (!can(user)) return;
  const item = current(session);
  if (item?.account !== String(user._id) || !sameBranch(item)) return;
  item.dirty = true;
  queue(item);
}

async function stop(user, session) {
  if (!can(user)) fail("forbidden", 403);
  const item = current(session);
  if (!item) return { enabled: true, status: "stopped" };
  if (!sameBranch(item)) fail("busy");
  item.closing = true;
  clearTimeout(item.timer);
  for (const [key, value] of grants) if (value.item === item) grants.delete(key);
  await item.running;
  try {
    await host(item, "stop");
  } finally {
    sessions.delete(item.session);
    item.status = "stopped";
    emit(item);
  }
  return state(item);
}

async function active(item) {
  if (item.closing || current(item.session) !== item) return false;
  const [session, device, user] = await Promise.all([
    AuthSession.exists({
      ...activeSession(item.account, item.session),
      adminDevice: item.device,
      adminTrustVersion: item.trustVersion ?? { $exists: false }
    }),
    AdminTrustedDevice.exists({
      _id: item.device,
      user: item.account,
      verificationVersion: 1,
      revokedAt: null,
      expiresAt: { $gt: new Date() }
    }),
    User.findById(item.account).lean()
  ]);
  if (!session || !device || !can(user) || item.closing || current(item.session) !== item) return false;
  try {
    accountControl.assertAccess(user);
    return true;
  } catch {
    return false;
  }
}

function prune() {
  for (const [key, value] of grants)
    if (value.expires <= Date.now() || !current(value.item.session)) grants.delete(key);
}

function issue(item, kind, ttl, client) {
  prune();
  if (grants.size >= 32) fail("busy");
  const token = randomBytes(32).toString("hex");
  grants.set(sha256(token), { kind, expires: Math.min(item.expires, Date.now() + ttl), item, client });
  return token;
}

const clientKey = value => typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
function leave(user, session, client) {
  if (!clientKey(client)) fail("forbidden", 403);
  const item = current(session);
  if (item?.account === String(user._id) && sameBranch(item)) {
    for (const [key, value] of grants) if (value.item === item && value.client === client) grants.delete(key);
  }
  return { closed: true };
}
function ticket(user, session, client) {
  if (client !== undefined && !clientKey(client)) fail("forbidden", 403);
  if (!can(user)) fail("forbidden", 403);
  const item = current(session);
  if (!item || !sameBranch(item) || item.closing || !item.address || item.account !== String(user._id))
    fail("unavailable");
  return { origin: item.origin, ticket: issue(item, "ticket", 45000, client) };
}

async function authorize(kind, token) {
  if (!["ticket", "grant"].includes(kind) || typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token))
    fail("forbidden", 403);
  prune();
  const key = sha256(token),
    binding = grants.get(key);
  if (binding?.kind !== kind) fail("forbidden", 403);

  const item = binding.item;
  if (!(await active(item)) || grants.get(key) !== binding || Date.now() >= binding.expires) {
    grants.delete(key);
    fail("forbidden", 403);
  }
  if (kind === "ticket") grants.delete(key);
  return {
    ...(kind === "ticket" ? { grant: issue(item, "grant", 30 * 60000, binding.client) } : {}),
    status: item.previousRestored ? "ready" : item.status,
    address: item.address,
    origin: item.origin,
    revision: item.revision,
    expires: item.expires
  };
}

module.exports = { leave, backendRevision, snapshot, can, settings, start, stop, changed, ticket, authorize, emit };
