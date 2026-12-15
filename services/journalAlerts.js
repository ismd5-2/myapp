"use strict";

const Policy = require("../models/JournalAlertPolicy");
const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const access = require("./adminPermissions");
const audit = require("./audit");
const AppError = require("./appError");
const validation = require("./validation");
const events = {
  admin_role: { action: "user.update", grant: "users.read" },
  deployment_source: { action: "system.production_setup_completed", grant: "updates.read" },
  credential_change: { action: "credential.update", grant: "secrets.read" },
  restore_request: { action: "backup.recovery_requested", grant: "backups.read" }
};
const id = "global";
let timer;
let cursor;
let scanStarted;
let running = false;
const invalid = () => new AppError(400, "errors.validation");

function authorized(user, event) {
  return Object.hasOwn(events, event) && access.can(user, "audit.read") && access.can(user, events[event].grant);
}

function identify(row) {
  switch (row.action) {
    case events.admin_role.action:
      return row.after?.role === "admin" && row.before?.role !== "admin" ? "admin_role" : null;
    case events.deployment_source.action:
      return row.metadata?.operation === "activate" ? "deployment_source" : null;
    case events.credential_change.action:
      return "credential_change";
    case events.restore_request.action:
      return "restore_request";
    default:
      return null;
  }
}

async function read() {
  return (await Policy.findById(id).lean()) || { _id: id, revision: 0, enabled: false, events: [], recipients: [] };
}

async function save(req, body = {}) {
  if (!access.can(req.user, "audit.read") || !access.can(req.user, "system.write"))
    throw new AppError(403, "errors.forbidden");
  const { enabled, revision, recipients, events: selected } = body;
  if (
    typeof enabled !== "boolean" ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Array.isArray(selected) ||
    selected.length > Object.keys(events).length ||
    selected.some(event => typeof event !== "string" || !Object.hasOwn(events, event)) ||
    !Array.isArray(recipients) ||
    recipients.length > 20 ||
    (enabled && (!selected.length || !recipients.length))
  )
    throw invalid();
  const users = [...new Set(recipients.map(validation.objectId))];
  await Policy.init();
  try {
    return await audit.transaction(
      req,
      row => ({
        action: "journal.alert_policy_updated",
        resource: "system",
        target: "journal-alerts",
        metadata: { revision: row.revision, enabled: row.enabled, events: row.events, recipients: row.recipients }
      }),
      async ({ session }) => {
        const exists = await User.countDocuments({
          _id: { $in: users },
          status: "active",
          active: { $ne: false }
        }).session(session);
        if (exists !== users.length) throw invalid();
        const row = await Policy.findOneAndUpdate(
          { _id: id, revision },
          {
            $set: { enabled, events: [...new Set(selected)], recipients: users, appliesFrom: new Date() },
            $inc: { revision: 1 }
          },
          { returnDocument: "after", upsert: revision === 0, session }
        ).lean();
        if (!row) throw new AppError(409, "errors.conflict");
        return row;
      }
    );
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "errors.conflict");
    throw error;
  }
}

async function deliver(entry, policy, testEvent) {
  const event = testEvent || identify(entry);
  if (!event) return 0;
  const rules = policy || (await read());
  if (!testEvent && (!rules.enabled || !rules.events.includes(event) || !(entry.createdAt >= rules.appliesFrom)))
    return 0;
  const recipients = Array.isArray(rules.recipients) ? rules.recipients : [];
  if (!recipients.length) return 0;
  const members = await User.find({
    _id: { $in: recipients },
    status: "active",
    active: { $ne: false },
    "permissions.login": { $ne: false }
  }).lean();
  let sent = 0;
  for (const member of members) {
    if (!authorized(member, event)) continue;
    const notice = await require("./notification").create({
      userId: member._id,
      type: "warning",
      category: "system",
      titleKey: testEvent ? "admin_journal_v2.test_alert" : `admin_journal_v2.alert_${event}`,
      messageKey: testEvent ? "admin_journal_v2.test_alert_message" : "admin_journal_v2.alert_message",
      params: { at: new Date(entry.createdAt).toISOString() },
      data: { url: testEvent ? "/admin?tab=audit" : "/admin?tab=audit&auditId=" + entry._id },
      journalScope: event,
      dedupeKey: "journal:" + entry._id + ":" + event,
      skipEmail: true,
      skipPush: true
    });
    if (notice) sent++;
  }
  return sent;
}

async function test(req, body = {}) {
  const event = body.event;
  if (!access.can(req.user, "system.write") || !authorized(req.user, event))
    throw new AppError(403, "errors.forbidden");
  return { sent: await deliver({ _id: require("node:crypto").randomUUID(), createdAt: new Date() }, null, event) };
}

function afterAudit(row) {
  if (!identify(row)) return;
  void deliver(row).catch(() => console.warn("journal.alert_delivery_failed"));
}

async function retryRecent() {
  if (running || require("mongoose").connection.readyState !== 1) return;
  running = true;
  try {
    const rules = await read();
    if (!rules.enabled || !rules.events.length) {
      cursor = null;
      scanStarted = null;
      return;
    }
    const boundary = new Date(Math.max(+rules.appliesFrom || 0, Date.now() - 30 * 60000));
    if (!scanStarted || +scanStarted < +boundary) {
      cursor = null;
      scanStarted = new Date();
    }
    const rows = await AuditLog.find({
      action: { $in: rules.events.map(event => events[event]?.action).filter(Boolean) },
      createdAt: { $gte: boundary },
      ...(cursor ? { _id: { $gt: cursor } } : {})
    })
      .sort({ _id: 1 })
      .limit(100)
      .lean();
    for (const row of rows) {
      await deliver(row, rules);
      cursor = row._id;
    }
    if (rows.length < 100) cursor = null;
  } finally {
    running = false;
  }
}

function start() {
  if (timer) return;
  timer = setInterval(() => void retryRecent().catch(() => console.warn("journal.alert_retry_failed")), 60000);
  timer.unref();
}
function stop() {
  clearInterval(timer);
  timer = null;
}

module.exports = { read, save, test, authorized, afterAudit, identify, start, stop, eventNames: Object.keys(events) };
