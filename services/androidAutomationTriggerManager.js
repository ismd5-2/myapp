"use strict";
const crypto = require("node:crypto");
const Trigger = require("../models/AndroidAutomationTrigger");
const Receipt = require("../models/AndroidAutomationTriggerReceipt");
const Script = require("../models/AndroidAutomationScript");
const Session = require("../models/AuthSession");
const User = require("../models/User");
const Device = require("../models/AndroidDevice");
const policy = require("./androidAutomationTriggers");
const secrets = require("./secretCrypto");
const scripts = require("./androidAutomationScripts");
const permissions = require("./adminPermissions");
const accountControl = require("./accountControl");
const audit = require("./audit");
const realtime = require("./realtime");
const AppError = require("./appError");
const apiPagination = require("./apiPagination");
const tablePresentation = require("./tablePresentation");
let timer = null,
  ticking = false,
  stopping = false;
const running = new Map();
function fail(status = 400, key = "android_automation.trigger_invalid") {
  throw new AppError(status, key);
}
function check(req, write = false) {
  if (
    !req?.user?._id ||
    !req.authSessionId ||
    !permissions.can(req.user, "android.read") ||
    (write && !permissions.can(req.user, "android.write"))
  )
    fail(403, "errors.forbidden");
}
function id(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{24}$/i.test(value)) fail();
  return value;
}
const changed = owner => realtime.emitLocalUser(String(owner), "android:automation-triggers", {});
const safe = row => ({
  id: String(row._id),
  scriptId: row.scriptId,
  scriptRevision: row.scriptRevision,
  deviceId: String(row.deviceId),
  type: row.type,
  intervalMs: row.intervalMs,
  enabled: row.enabled,
  nextRunAt: row.nextRunAt,
  lastRunAt: row.lastRunAt,
  lastRunId: row.lastRunId,
  lastResult: row.lastResult,
  reason: row.reason,
  revision: row.revision,
  webhookPath: row.type === "webhook" ? "/api/android-automation/hooks/" + row._id : null
});
async function record(req, action, target) {
  if (
    !(await audit.record(req, {
      action: "android.automation.trigger." + action,
      resource: "android-automation",
      target: String(target)
    }))
  )
    fail(503, "android_agent.unavailable");
}
async function recover(owner) {
  await Trigger.updateMany(
    { ...(owner ? { createdBy: owner } : {}), lastResult: "running", leaseUntil: { $lte: new Date() } },
    { $set: { lastResult: "unknown", reason: "PROCESS_INTERRUPTED", runToken: null, leaseUntil: null } }
  );
}
async function list(req) {
  check(req);
  await recover(req.user._id);
  const input = req.query || {};
  const { limit, before } = apiPagination.parse(input, { defaultLimit: 10 });
  const filter = { createdBy: req.user._id };
  if (before) filter._id = { $gt: before };
  const match = tablePresentation.pattern(input.q);
  if (match) filter.$or = ["scriptId", "type", "lastResult"].map(field => ({ [field]: match }));
  const { nextCursor, ...page } = await tablePresentation.mongoPage(Trigger, filter, input, {
    limit,
    direction: 1,
    serialize: safe
  });
  return nextCursor === undefined ? page : { ...page, hasMore: Boolean(nextCursor), cursor: nextCursor };
}
async function create(req, raw) {
  check(req, true);
  let input;
  try {
    input = policy.validateTrigger(raw);
  } catch {
    fail();
  }
  if (input.enabled) fail();
  if ((await Trigger.countDocuments({ createdBy: req.user._id })) >= 100) fail(409, "android_automation.trigger_limit");
  const script = await scripts.get(req, input.scriptId);
  if (!(await Device.exists({ _id: input.deviceId, revokedAt: null }))) fail();
  const secret = input.type === "webhook" ? crypto.randomBytes(32).toString("hex") : null;
  const secretCipher = secret ? secrets.encrypt(secret) : "";
  await record(req, "create", input.scriptId);
  try {
    const row = await Trigger.create({
      ...input,
      scriptRevision: script.revision,
      session: req.authSessionId,
      secretCipher,
      createdBy: req.user._id,
      updatedBy: req.user._id
    });
    changed(req.user._id);
    return { ...safe(row), ...(secret ? { secret } : {}) };
  } catch (e) {
    if (e.code === 11000) fail(409, "android_automation.trigger_conflict");
    throw e;
  }
}
async function update(req, triggerId, raw) {
  check(req, true);
  id(triggerId);
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Object.keys(raw).some(k => !["expectedRevision", "enabled", "rotateSecret", "intervalMs"].includes(k)) ||
    !Number.isSafeInteger(raw.expectedRevision) ||
    raw.expectedRevision < 1 ||
    (typeof raw.enabled !== "boolean" && raw.rotateSecret !== true && raw.intervalMs === undefined) ||
    (raw.enabled !== undefined && typeof raw.enabled !== "boolean") ||
    (raw.rotateSecret !== undefined && raw.rotateSecret !== true)
  )
    fail();
  const row = await Trigger.findOne({ _id: triggerId, createdBy: req.user._id }).lean();
  if (!row) fail(404, "android_automation.trigger_missing");
  if (row.revision !== raw.expectedRevision) fail(409, "android_automation.trigger_conflict");
  if (raw.rotateSecret && row.type !== "webhook") fail();
  const patch = { updatedBy: req.user._id };
  let secret;
  if (raw.intervalMs !== undefined) {
    if (row.type !== "interval" || raw.enabled === true || raw.rotateSecret) fail();
    try {
      policy.validateTrigger({
        type: "interval",
        scriptId: row.scriptId,
        deviceId: String(row.deviceId),
        intervalMs: raw.intervalMs,
        enabled: false
      });
    } catch {
      fail();
    }
    patch.intervalMs = raw.intervalMs;
    patch.enabled = false;
    patch.nextRunAt = null;
  }
  if (raw.rotateSecret) {
    secret = crypto.randomBytes(32).toString("hex");
    patch.secretCipher = secrets.encrypt(secret);
    patch.enabled = false;
    patch.nextRunAt = null;
  }
  if (raw.enabled === true) {
    if (row.lastResult === "running" && row.leaseUntil && new Date(row.leaseUntil) > new Date())
      fail(409, "android_automation.trigger_busy");
    if (raw.rotateSecret) fail();
    const script = await scripts.get(req, row.scriptId);
    if (!script.enabled) fail(409, "android_automation.trigger_script_disabled");
    patch.scriptRevision = script.revision;
    patch.session = req.authSessionId;
    patch.enabled = true;
    patch.nextRunAt = row.type === "interval" ? new Date(Date.now() + row.intervalMs) : null;
  } else if (raw.enabled === false) {
    patch.enabled = false;
    patch.nextRunAt = null;
  }
  await record(req, raw.rotateSecret ? "rotate" : raw.intervalMs !== undefined ? "interval" : "toggle", triggerId);
  const result = await Trigger.findOneAndUpdate(
    { _id: triggerId, createdBy: req.user._id, revision: raw.expectedRevision },
    { $set: patch, $inc: { revision: 1 } },
    { returnDocument: "after" }
  ).lean();
  if (!result) fail(409, "android_automation.trigger_conflict");
  changed(req.user._id);
  return { ...safe(result), ...(secret ? { secret } : {}) };
}
async function remove(req, triggerId, revision) {
  check(req, true);
  id(triggerId);
  if (!Number.isSafeInteger(revision)) fail();
  await record(req, "delete", triggerId);
  const removed = await Trigger.deleteOne({ _id: triggerId, createdBy: req.user._id, revision });
  if (!removed.deletedCount) fail(409, "android_automation.trigger_conflict");
  changed(req.user._id);
  return { deleted: true };
}
async function executionRequest(row) {
  const session = await Session.exists({
    _id: row.session,
    user: row.createdBy,
    revokedAt: null,
    expiresAt: { $gt: new Date() }
  });
  const user = await User.findById(row.createdBy).select("active status role permissions accountControl").lean();
  try {
    accountControl.assertAccess(user);
  } catch {
    fail(403, "android_automation.trigger_authorization");
  }
  const req = { user, authSessionId: row.session, ip: "127.0.0.1", get: () => "Android Automation trigger" };
  if (!session) fail(403, "android_automation.trigger_authorization");
  check(req, true);
  return req;
}
async function claim(row, scheduled) {
  if (stopping || require("./maintenancePolicy").enabled() || (await require("./operationLock").active())) return null;
  const now = new Date(),
    token = crypto.randomUUID();
  const next = scheduled
    ? new Date(policy.nextInterval(now.getTime(), new Date(row.nextRunAt).getTime(), row.intervalMs))
    : new Date(now.getTime() + 30000);
  return Trigger.findOneAndUpdate(
    {
      _id: row._id,
      enabled: true,
      revision: row.revision,
      ...(scheduled ? { nextRunAt: { $lte: now } } : { $or: [{ nextRunAt: null }, { nextRunAt: { $lte: now } }] }),
      $and: [{ $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] }]
    },
    {
      $set: {
        runToken: token,
        leaseUntil: new Date(now.getTime() + 180000),
        lastRunAt: now,
        lastResult: "running",
        reason: "",
        nextRunAt: next
      }
    },
    { returnDocument: "after" }
  )
    .select("+session +runToken")
    .lean();
}
async function execute(row) {
  const controller = new AbortController();
  const task = (async () => {
    let lastResult = "failed",
      reason = "",
      lastRunId = "",
      disable = false;
    try {
      const req = await executionRequest(row);
      if (!(await Script.exists({ _id: row.scriptId, revision: row.scriptRevision, enabled: true })))
        fail(403, "android_automation.trigger_revision");
      const result = await scripts.run(
        req,
        row.scriptId,
        { deviceId: String(row.deviceId), revision: row.scriptRevision },
        {
          signal: controller.signal,
          assertActive: () =>
            Trigger.exists({
              _id: row._id,
              revision: row.revision,
              enabled: true,
              runToken: row.runToken,
              leaseUntil: { $gt: new Date() }
            })
        }
      );
      lastResult = "ok";
      lastRunId = result.runId;
    } catch (error) {
      const code = String(error.code || "");
      reason = /^ANDROID_(AUTOMATION|WORKFLOW)_[A-Z_]+$/.test(code) ? code : "TRIGGER_EXECUTION_FAILED";
      if (error.i18nKey === "android_automation.trigger_authorization") reason = "AUTHORIZATION_EXPIRED";
      if (error.i18nKey === "android_automation.trigger_revision") reason = "SCRIPT_REVISION_CHANGED";
      lastResult = error.outcomeUnknown === true || /UNKNOWN|TIMEOUT|CANCELLED/.test(reason) ? "unknown" : "failed";
      disable = error.status === 403 || error.statusCode === 403 || /SESSION_REVOKED|FORBIDDEN/.test(code);
    } finally {
      await Trigger.updateOne(
        { _id: row._id, runToken: row.runToken },
        {
          $set: {
            lastResult,
            reason,
            lastRunId,
            runToken: null,
            leaseUntil: null,
            ...(disable ? { enabled: false, nextRunAt: null } : {})
          }
        }
      );
      changed(row.createdBy);
    }
    return { state: lastResult, runId: lastRunId || null };
  })();
  running.set(task, controller);
  try {
    return await task;
  } finally {
    running.delete(task);
  }
}
async function tick() {
  if (ticking || stopping) return;
  ticking = true;
  try {
    await recover();
    const rows = await Trigger.find({ enabled: true, type: "interval", nextRunAt: { $lte: new Date() } })
      .sort({ nextRunAt: 1 })
      .limit(5)
      .select("+session")
      .lean();
    for (const row of rows) {
      if (stopping) break;
      const locked = await claim(row, true);
      if (locked) await execute(locked);
    }
  } finally {
    ticking = false;
  }
}
async function webhook(req, triggerId) {
  id(triggerId);
  const raw = req.rawBody,
    body = req.body;
  if (
    !Buffer.isBuffer(raw) ||
    !body ||
    Object.keys(body).sort().join(",") !== "nonce,timestamp" ||
    !Number.isSafeInteger(body.timestamp) ||
    Math.abs(Date.now() - body.timestamp) > 300000 ||
    typeof body.nonce !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(body.nonce)
  )
    fail(401, "android_automation.trigger_signature");
  const row = await Trigger.findOne({ _id: triggerId, type: "webhook", enabled: true })
    .select("+secretCipher +session")
    .lean();
  let valid = false;
  try {
    valid = !!row && policy.verifyWebhook(secrets.decrypt(row.secretCipher), raw, req.get("x-automation-signature"));
  } catch {}
  if (!valid) fail(401, "android_automation.trigger_signature");
  // Consume before dispatch. Failed/busy/unknown deliveries are not replayed.
  try {
    await Receipt.create({
      _id: String(row._id) + ":" + row.revision + ":" + body.nonce.toLowerCase(),
      expiresAt: new Date(Date.now() + 86400000)
    });
  } catch (error) {
    if (error.code === 11000) fail(409, "android_automation.trigger_replay");
    throw error;
  }
  const locked = await claim(row, false);
  if (!locked) fail(409, "android_automation.trigger_busy");
  return { accepted: true, ...(await execute(locked)) };
}
async function init() {
  stopping = false;
  await Promise.all([Trigger.init(), Receipt.init()]);
  if (!timer) {
    timer = setInterval(() => {
      tick().catch(() => require("./logger").warn("android.automation.trigger_tick_failed"));
    }, 30000);
    timer.unref();
  }
}
async function stop() {
  stopping = true;
  clearInterval(timer);
  timer = null;
  for (const controller of running.values()) controller.abort();
  await Promise.allSettled([...running.keys()]);
}
module.exports = { list, create, update, remove, webhook, tick, init, stop };
