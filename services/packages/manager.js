"use strict";
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const { source, rows, fail, hash } = require("./catalog");
const { scan } = require("./registry");
const { audit, resolve } = require("./resolve");
const { policy, defaults, select } = require("./policy");
const { current } = require("../releaseIdentity");
const updates = require("../systemUpdates");
const access = require("../codeEditorAccess");
const notification = require("../notification");
const realtime = require("../realtime");
const tasks = require("../tasks/adapters/codeEditor");
const User = require("../../models/User");
const account = require("../accountControl");
const writes = require("../backgroundWrites");
const logger = require("../logger");
const collection = () => mongoose.connection.db.collection("packagecenter");
const hour = 3600000;
const base = { _id: "core", rev: 0, policy: defaults, history: [], active: null, next: 0 };
async function state() {
  return (await collection().findOne({ _id: "core" })) || base;
}
async function save(query, changes) {
  if (!(await collection().updateOne({ _id: "core", ...query }, changes)).matchedCount) fail("stale", 409);
}
async function exclusive(work) {
  const id = crypto.randomUUID();
  await collection().updateOne({ _id: "core" }, { $setOnInsert: base }, { upsert: true });
  const filter = { $or: [{ until: { $exists: false } }, { until: { $lt: Date.now() } }] };
  const record = await collection().findOneAndUpdate(
    { _id: "core", ...filter },
    { $set: { lease: id, until: Date.now() + 300000 } },
    { returnDocument: "after" }
  );
  if (!record) fail("busy", 409);
  try {
    return await work(record);
  } finally {
    await collection().updateOne({ _id: "core", lease: id }, { $unset: { lease: "", until: "" } });
  }
}
async function target() {
  const setup = await updates.readSetup(true);
  const repository = setup?.identity?.configuredName;
  const sha = current().releaseSha;
  if (!sha || setup?.transportError || !/^[\w.-]+\/[\w.-]+$/.test(repository || "")) fail("host", 503);
  const h = await updates.run("editor-source-head");
  if (h.head !== sha || h.main !== sha) fail("stale", 409);
  if (h.packageReview !== true) fail("host", 503);
  return { repository, sha };
}
async function inventory(scope, user) {
  const src = await source(scope);
  const s = await state();
  const snapshot = s[scope];
  const record = snapshot?.digest === src.digest ? snapshot : null;
  return {
    scope,
    canEdit: user.role === "admin",
    version: src.manifest.version,
    node: process.version,
    release: current(),
    digest: src.digest,
    rows: rows(src, record),
    overrides: src.manifest.overrides || {},
    scan: record && { at: record.at, missing: record.missing, audited: !!record.audit },
    policy: s.policy,
    rev: s.rev,
    next: s.next,
    error: s.error,
    active: s.active,
    history: s.history,
    repository: s.target
  };
}
async function refresh(src, s) {
  const result = await scan(src, audit);
  await save({ lease: s.lease }, { $set: { [src.scope]: result } });
  return result;
}
async function configure(req) {
  const next = policy(req.body?.policy);
  const owner = String(req.user._id);
  const repository = next.enabled ? (await target()).repository : "";
  await access.verify(req, { admin: true });
  await save(
    { rev: req.body.rev, lease: { $exists: false } },
    { $set: { policy: next, owner, target: repository, next: 0, error: "" }, $inc: { rev: 1 } }
  );
  return { saved: true };
}
async function settings(req) {
  if (!Number.isSafeInteger(req.body?.rev)) fail();
  await collection().updateOne({ _id: "core" }, { $setOnInsert: base }, { upsert: true });
  return configure(req);
}
async function plan(req, publish) {
  const { scope, changes, revision, digest } = req.body || {};
  return exclusive(async s => {
    if (s.active) fail("busy", 409);
    const src = await source(scope);
    if (src.digest !== digest) fail("stale", 409);
    const { view, files } = await resolve(src, changes, s.policy);
    const binding = await target();
    const token = hash(JSON.stringify([view.revision, binding, s.rev, String(req.user._id)]));
    if (!publish) return { ...view, ...binding, revision: token };
    if (token !== revision) fail("stale", 409);
    await access.verify(req, { admin: true });
    return submit(s, src, view, files, binding, String(req.user._id), false);
  });
}
async function notify(owner, status, id, code = "") {
  await notification
    .create({
      userId: owner,
      titleKey: "packages.title",
      messageKey: "packages.notice",
      params: { status, code },
      data: { url: "/admin?tab=core&coreTab=packages" },
      dedupeKey: "npm:" + id + ":" + status
    })
    .catch(() => logger.warn("package_notification_failed"));
}
async function submit(s, src, view, files, binding, owner, automatic) {
  if (view.blocked) fail("unsafe", 409);
  const { repository, sha } = binding;
  const id = crypto.randomBytes(12).toString("hex");
  const changes = view.changes.map(({ name, from, version }) => ({ name, from, version }));
  const active = {
    id,
    owner,
    scope: src.scope,
    repository,
    baseSha: sha,
    changes,
    automatic,
    review: view.review,
    at: Date.now(),
    status: "queued"
  };
  const body = {
    files,
    repository,
    unlimited: !!src.prefix,
    requireReview: view.review,
    commitMessage: "chore(deps): " + src.scope + " · " + changes.length + " package(s)",
    commitDescription: changes
      .map(c => c.name + " " + (c.from || "-") + " → " + (c.version || "-"))
      .join("\n")
      .slice(0, 3900)
  };
  await save({ rev: s.rev, lease: s.lease, active: null }, { $set: { active, observe: Date.now() + 12000 } });
  // The receipt is durable before SSH. A transport timeout is never a reason to re-submit.
  try {
    const value = await updates.run("editor-publish " + id + " " + sha, JSON.stringify(body));
    if (value.id === id) await reconcile(active, value);
  } catch {
    logger.warn("package_publication_pending", { id });
  }
  return { id };
}
async function reconcile(item, receipt) {
  if (receipt.id !== item.id) return;
  const { status, step, code, sha, prNumber, mergeSha } = receipt;
  const failed = ["failed", "review_closed"].includes(status);
  const done = failed || ["review_merged", "published", "deployed"].includes(status);
  const missing = code === "receipt_missing" && Date.now() - item.at > 300000;
  const row = {
    ...item,
    status: missing ? "failed" : status,
    step,
    code,
    sha,
    prNumber,
    mergeSha,
    updated: Date.now()
  };
  const update =
    done || missing
      ? { $set: { active: null }, $push: { history: { $each: [row], $position: 0, $slice: 40 } } }
      : { $set: { active: row, observe: Date.now() + (status === "review_required" ? 120000 : 10000) } };
  if (failed || missing) {
    Object.assign(update.$set, { "policy.enabled": false, error: code || status });
    update.$inc = { rev: 1 };
  }
  await save({ "active.id": item.id }, update);
  await tasks.capture(item.owner, { ...receipt, mode: "push" }).catch(() => logger.warn("package_task_pending"));
  if (item.status !== row.status || item.step !== step) {
    realtime.emitLocalUser(item.owner, "packages:changed", { id: item.id });
    if (done || missing || status === "review_required") await notify(item.owner, row.status, item.id, code);
  }
}
async function liveOwner(s) {
  const user = await User.findById(s.owner).lean();
  if (user?.role !== "admin") fail("denied", 403);
  account.assertAccess(user);
}
async function scheduled(s, guard) {
  const now = Date.now();
  if (!s.policy.enabled || s.active || s.next > now) return;
  try {
    await liveOwner(s);
    const src = await source("core");
    let record = s.core;
    if (record?.digest !== src.digest || now - record.at >= s.policy.interval * hour) {
      record = await refresh(src, s);

      if (record.audit?.length) await notify(s.owner, "audit", String(record.at), String(record.audit.length));
    }
    if (!record.audit || record.missing.length) fail("partial", 503);
    const local = new Date(now + 7 * hour);
    const start = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), s.policy.hour) - 7 * hour;
    const due = now >= start && now < start + hour && (!s.lastWindow || s.lastWindow < start);
    const nextWindow = now >= start ? start + 24 * hour : start;
    await save(
      { lease: s.lease },
      {
        $set: {
          next: Math.min(record.at + s.policy.interval * hour, nextWindow),
          ...(due ? { lastWindow: start } : {})
        }
      }
    );
    if (!due) return;
    const input = select(src, record, s.policy, now);
    if (!input.length) return;
    const { view, files } = await resolve(src, input, s.policy);
    const binding = await target();
    if (binding.repository !== s.target || Date.now() >= start + hour) fail("stale", 409);
    await liveOwner(s);
    guard.assertLease();
    await submit(s, src, view, files, binding, s.owner, true);
  } catch (error) {
    const code = error.i18nKey || "packages.invalid";
    await save({ lease: s.lease, rev: s.rev }, { $set: { "policy.enabled": false, error: code }, $inc: { rev: 1 } });
    await notify(s.owner, "paused", s.lease, code);
  }
}
async function tick() {
  const now = Date.now();
  const c = collection();
  const record = await c.findOne(
    { _id: "core" },
    { projection: { active: 1, observe: 1, next: 1, "policy.enabled": 1 } }
  );
  if (!record) return;
  if (record.active) {
    if (record.observe > now) return;
    await writes.run(async () => {
      const claimed = await c.findOneAndUpdate(
        { _id: "core", "active.id": record.active.id, observe: { $lte: now } },
        { $set: { observe: now + 65000 } }
      );
      if (!claimed) return;
      const receipt = await updates.run("editor-status " + claimed.active.id);
      await reconcile(claimed.active, receipt);
    });
  } else if (record.policy.enabled && record.next <= now)
    await writes.run(guard => exclusive(s => scheduled(s, guard)));
}
function start() {
  if (process.env.NODE_ENV !== "production") return;
  const timer = setInterval(() => tick().catch(() => logger.warn("package_tick_failed")), 10000);
  timer.unref();
}
module.exports = {
  inventory,
  settings,
  plan,
  start,
  refresh: scope =>
    exclusive(async s => {
      await refresh(await source(scope), s);
      return { ok: true };
    }),
  state
};
