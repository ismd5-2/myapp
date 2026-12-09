"use strict";
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Current = require("../models/SmtpHealth");
const Sample = require("../models/SmtpHealthSample");
const config = require("./config");
const logger = require("./logger");
const lock = require("./operationLock");
const owner = crypto.randomUUID();
let memory = null,
  timer = null,
  pending = null;
const connected = () => mongoose.connection.readyState === 1;
const fingerprint = settings => crypto.createHash("sha256").update(JSON.stringify(settings)).digest("hex");
const number = (key, fallback, min, max) => Math.min(max, Math.max(min, Number(config.get(key, fallback)) || fallback));
function policy() {
  return {
    enabled: config.get("smtp_health_enabled", true) !== false,
    intervalMs: number("smtp_health_interval_seconds", 300, 60, 86400) * 1000,
    timeoutMs: number("smtp_health_timeout_ms", 5000, 1000, 30000),
    retentionDays: number("smtp_health_retention_days", 30, 1, 365)
  };
}
function classify(error) {
  if (error?.code === "EAUTH" || error?.responseCode === 535) return "authentication_failed";
  if (error?.code === "EENVELOPE" || error?.command === "RCPT TO") return "recipient_rejected";
  if (/TLS|CERT|SSL/.test(String(error?.code || ""))) return "tls_failed";
  if (/TIMEOUT|TIMEDOUT/.test(String(error?.code || ""))) return "connection_timeout";
  return "connection_failed";
}
async function current(settings) {
  const key = fingerprint(settings);
  if (fingerprint(require("./email").smtpSettings()) !== key) return { fingerprint: key, status: "unchecked" };
  if (!connected()) {
    if (memory?.fingerprint !== key) memory = { fingerprint: key, status: "unchecked", consecutiveFailures: 0 };
    return memory;
  }
  const found = await Current.findById("smtp").lean();
  if (found?.fingerprint === key) return found;
  try {
    const query = found ? { _id: "smtp", fingerprint: found.fingerprint } : { _id: "smtp" };
    await Current.updateOne(
      query,
      {
        $set: {
          fingerprint: key,
          status: "unchecked",
          reason: null,
          consecutiveFailures: 0,
          deliveryWarning: "",
          nextCheckAt: new Date(0)
        },
        $unset: { checkedAt: 1, lastSuccessAt: 1, lastFailureAt: 1, leaseOwner: 1, leaseUntil: 1 }
      },
      { upsert: !found }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  const result = await Current.findById("smtp").lean();
  // A concurrent settings change owns the row; a stale caller cannot replace it.
  return result?.fingerprint === key ? result : { fingerprint: key, status: "unchecked" };
}
async function snapshot(settings = require("./email").smtpSettings()) {
  const configured = Boolean(settings.host && (settings.fromEmail || settings.from));
  if (!configured)
    return { configured: false, status: "not_configured", checkedAt: null, latencyMs: null, reason: null };
  const item = await current(settings);
  const stale = Boolean(item.checkedAt && Date.now() - new Date(item.checkedAt).getTime() > policy().intervalMs * 2);
  return {
    configured: true,
    status: ["down", "warning"].includes(item.status)
      ? item.status
      : item.leaseUntil > new Date()
        ? "checking"
        : stale
          ? "stale"
          : item.status,
    checkedAt: item.checkedAt || null,
    latencyMs: item.latencyMs ?? null,
    reason: item.status === "down" ? item.reason : item.deliveryWarning ? "recipient_rejected" : item.reason || null,
    lastSuccessAt: item.lastSuccessAt || null,
    lastFailureAt: item.lastFailureAt || null,
    consecutiveFailures: item.consecutiveFailures || 0,
    source: item.source || null,
    autoCheck: policy().enabled,
    intervalSeconds: policy().intervalMs / 1000,
    nextCheckAt: item.nextCheckAt || null
  };
}
async function publish() {
  try {
    await require("./systemHealth").refresh();
  } catch {
    logger.warn("smtp.health_refresh_failed");
  }
}
async function report({ settings, startedAt = new Date(), error = null, source = "send", correlation = "" }) {
  const key = fingerprint(settings),
    checkedAt = new Date();
  if (fingerprint(require("./email").smtpSettings()) !== key) return;
  const reason = error ? classify(error) : null;
  const item = await current(settings);
  const warning = reason === "recipient_rejected";
  const sameWarning = item.deliveryWarning && item.deliveryWarning === correlation;
  const canRecover = !item.lastFailureAt || new Date(startedAt) >= new Date(item.lastFailureAt);
  const deliveryWarning = warning
    ? correlation || crypto.randomUUID()
    : sameWarning && !error
      ? ""
      : item.deliveryWarning || "";
  const value = {
    checkedAt,
    startedAt,
    source,
    latencyMs: Math.max(0, checkedAt - new Date(startedAt)),
    ...(!error ? { lastSuccessAt: checkedAt } : { lastFailureAt: checkedAt }),
    ...(error || canRecover
      ? {
          status: error && !warning ? "down" : deliveryWarning ? "warning" : "up",
          reason: error && !warning ? reason : deliveryWarning ? "recipient_rejected" : null,
          deliveryWarning
        }
      : {})
  };
  if (connected()) {
    const query = { _id: "smtp", fingerprint: key, $or: [{ checkedAt: { $lte: checkedAt } }, { checkedAt: null }] };
    // Compute against the committed row atomically; overlapping send/probe
    // completions cannot lose a failure or clear it using an older success.
    const recover = { $lte: [{ $ifNull: ["$lastFailureAt", new Date(0)] }, new Date(startedAt)] };
    const warningValue = warning
      ? { $literal: deliveryWarning }
      : !error && correlation
        ? { $cond: [{ $eq: ["$deliveryWarning", correlation] }, "", { $ifNull: ["$deliveryWarning", ""] }] }
        : { $ifNull: ["$deliveryWarning", ""] };
    const healthy = { $cond: [{ $ne: [warningValue, ""] }, "warning", "up"] };
    await Current.updateOne(
      query,
      [
        {
          $set: {
            checkedAt,
            startedAt: new Date(startedAt),
            source,
            latencyMs: value.latencyMs,
            status: error && !warning ? "down" : { $cond: [recover, healthy, "$status"] },
            reason:
              error && !warning
                ? reason
                : { $cond: [recover, { $cond: [{ $ne: [warningValue, ""] }, "recipient_rejected", null] }, "$reason"] },
            deliveryWarning: warningValue,
            lastSuccessAt: error ? "$lastSuccessAt" : checkedAt,
            lastFailureAt: error ? checkedAt : "$lastFailureAt",
            consecutiveFailures: error
              ? { $add: [{ $ifNull: ["$consecutiveFailures", 0] }, 1] }
              : { $cond: [recover, 0, "$consecutiveFailures"] }
          }
        }
      ],
      { updatePipeline: true }
    );
    await Sample.create({
      fingerprint: key,
      source,
      status: error ? (warning ? "warning" : "down") : "up",
      reason,
      startedAt,
      checkedAt,
      latencyMs: value.latencyMs,
      purgeAt: new Date(Date.now() + policy().retentionDays * 86400000)
    });
  } else if (memory?.fingerprint === key) {
    memory = {
      ...memory,
      ...value,
      consecutiveFailures: error ? (memory.consecutiveFailures || 0) + 1 : canRecover ? 0 : memory.consecutiveFailures
    };
  }
  await publish();
}
async function safelyReport(value) {
  try {
    await report(value);
  } catch {
    logger.warn("smtp.health_persist_failed");
  }
}
async function probe({ force = false } = {}) {
  if (pending) return pending;
  const work = async () => {
    const email = require("./email"),
      settings = email.smtpSettings();
    if (!settings.host || !(settings.fromEmail || settings.from)) return;
    const item = await current(settings),
      key = fingerprint(settings);
    if (!force && (!policy().enabled || new Date(item.nextCheckAt || 0) > new Date())) return;
    const run = async ({ assert = () => {} } = {}) => {
      const startedAt = new Date();
      if (connected())
        await Current.updateOne(
          { _id: "smtp", fingerprint: key },
          { $set: { leaseOwner: owner, leaseUntil: new Date(Date.now() + 45000) } }
        );
      let error = null;
      try {
        await email.verify({ timeoutMs: policy().timeoutMs });
      } catch (cause) {
        error = cause;
      }
      assert();
      // Recheck live configuration before admitting a completed probe.
      if (fingerprint(email.smtpSettings()) !== key) return;
      await safelyReport({ settings, startedAt, error, source: "probe" });
      if (connected())
        await Current.updateOne(
          { _id: "smtp", fingerprint: key, leaseOwner: owner },
          {
            $set: {
              nextCheckAt: new Date(
                Date.now() +
                  Math.min(policy().intervalMs * (error ? 2 ** Math.min(4, item.consecutiveFailures || 0) : 1), 3600000)
              )
            },
            $unset: { leaseOwner: 1, leaseUntil: 1 }
          }
        );
    };
    try {
      if (connected()) await lock.run("smtp-health", run, { key: "smtp-health" });
      else await run();
    } catch (error) {
      if (error.statusCode !== 409) throw error;
    }
  };
  pending = work();
  try {
    await pending;
  } finally {
    pending = null;
  }
  await publish();
}
async function history({ cursor, limit = 10 } = {}) {
  const size = Math.min(50, Math.max(1, Number(limit) || 10));
  if (cursor && !/^[a-f0-9]{24}$/.test(cursor)) throw new (require("./appError"))(400, "errors.validation");
  const rows = await Sample.find(cursor ? { _id: { $lt: new mongoose.Types.ObjectId(cursor) } } : {})
    .select("-fingerprint -purgeAt")
    .sort({ _id: -1 })
    .limit(size + 1)
    .lean();
  return { items: rows.slice(0, size), nextCursor: rows.length > size ? String(rows[size - 1]._id) : null };
}
async function acknowledge(req) {
  if (!require("./adminPermissions").can(req?.user, "system.write"))
    throw new (require("./appError"))(403, "errors.forbidden");
  return require("./audit").operation(
    req,
    { action: "smtp.recipient_warning_acknowledge", resource: "system", target: "smtp" },
    async () => {
      const settings = require("./email").smtpSettings(),
        item = await current(settings);
      if (!item.deliveryWarning) return;
      if (connected()) {
        await Current.updateOne(
          { _id: "smtp", fingerprint: item.fingerprint, deliveryWarning: item.deliveryWarning },
          [
            {
              $set: {
                deliveryWarning: "",
                status: { $cond: [{ $eq: ["$status", "down"] }, "down", "up"] },
                reason: { $cond: [{ $eq: ["$status", "down"] }, "$reason", null] }
              }
            }
          ],
          { updatePipeline: true }
        );
        await Sample.create({
          fingerprint: item.fingerprint,
          source: "acknowledge",
          status: "acknowledged",
          checkedAt: new Date(),
          purgeAt: new Date(Date.now() + policy().retentionDays * 86400000)
        });
      } else
        memory = { ...item, deliveryWarning: "", ...(item.status === "warning" ? { status: "up", reason: null } : {}) };
      await publish();
    }
  );
}
function start() {
  if (timer) return;
  const tick = () => {
    void probe().catch(() => logger.warn("smtp.health_probe_failed"));
  };
  timer = setInterval(tick, 30000);
  timer.unref();
  tick();
}
function stop() {
  clearInterval(timer);
  timer = null;
  memory = null;
}
function configurationChanged() {
  if (timer) void probe({ force: true }).catch(() => logger.warn("smtp.health_probe_failed"));
}
module.exports = {
  snapshot,
  report,
  safelyReport,
  probe,
  start,
  stop,
  policy,
  history,
  acknowledge,
  classify,
  fingerprint,
  configurationChanged
};
