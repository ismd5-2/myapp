"use strict";
const crypto = require("node:crypto");
const Usage = require("../models/LaraUsage");
const keys = require("./laraKeys");
const AppError = require("./appError");
const logger = require("./logger");

const DAY = 86400000;
const DEFAULT_LIMIT = 10000;
const blockedUntil = row => Math.max(row?.quotaUntil || 0, row?.rateUntil || 0);
const dayKey = time => new Date(time).toISOString().slice(0, 10);

function cycle(now, day) {
  const date = new Date(now);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const boundary = m => Date.UTC(year, m, Math.min(day, new Date(Date.UTC(year, m + 1, 0)).getUTCDate()));
  const current = boundary(month);
  return now < current ? [boundary(month - 1), current] : [current, boundary(month + 1)];
}

function snapshot(row, now = Date.now(), cachedUntil = 0) {
  const limit = row.limit ?? DEFAULT_LIMIT;
  const resetDay = row.resetDay ?? 1;
  const [start, resetAt] = cycle(now, resetDay);
  const date = dayKey(start);
  let used = 0;
  for (const [day, count] of Object.entries(row.days || {})) if (day >= date) used += count;
  const until = Math.max(blockedUntil(row), cachedUntil || 0);
  const retryAt = until > now ? until : null;
  const reason = row.quotaUntil > now ? "quota" : row.rateUntil > now ? "rate" : retryAt ? "waiting" : null;
  // The end of the local cooldown alone does not confirm a refill.
  const unconfirmed = row.quotaUntil && Math.max(row.lastUsedAt || 0, row.calibratedAt || 0) < row.quotaUntil - DAY;
  const activeUntil = Math.max(0, ...(row.active || []).map(item => item.until));
  return {
    ref: row._id,
    revision: row.revision || 0,
    limit,
    resetDay,
    resetAt,
    used,
    remaining: reason === "quota" ? 0 : unconfirmed ? null : Math.max(0, limit - used),
    lastUsedAt: row.lastUsedAt || null,
    activeUntil: activeUntil > now ? activeUntil : null,
    retryAt,
    reason
  };
}

function publish(row) {
  require("./realtime").emitLocalPermission("languages.write", "admin:lara-usage", snapshot(row));
}

async function list(configured, cachedUntil) {
  const refs = configured.map(keys.ref);
  if (!refs.length) return [];
  const docs = await Usage.find({ _id: { $in: refs } }).lean();
  const byRef = new Map(docs.map(doc => [doc._id, doc]));
  return Promise.all(
    configured.map(async (key, index) => {
      const ref = refs[index];
      const row = byRef.get(ref) || { _id: ref };
      // Include cooldowns recorded before the usage collection was introduced.
      const cached = await cachedUntil(key.id);
      return snapshot(row, Date.now(), cached);
    })
  );
}

// Count a successful Lara response once, including a response rejected by local
// placeholder validation. A cache hit never reaches this function.
async function track(key, text, signal, translate) {
  if (Usage.db.readyState !== 1) return translate();
  const ref = keys.ref(key);
  const token = crypto.randomUUID();
  const now = Date.now();
  let row;
  try {
    row = await Usage.findOneAndUpdate(
      { _id: ref },
      {
        $push: { active: { $each: [{ token, until: now + 90000 }], $slice: -64 } },
        $inc: { revision: 1 }
      },
      { upsert: true, returnDocument: "after" }
    ).lean();
    if (blockedUntil(row) <= Date.now()) publish(row);
  } catch {
    logger.warn("language.lara_usage_unavailable");
  }
  const update = { $pull: { active: { token } }, $inc: { revision: 1 } };
  try {
    signal?.throwIfAborted();
    const retryAt = blockedUntil(row);
    const delayMs = retryAt - Date.now();
    if (delayMs > 0) throw Object.assign(new Error("translation_quota"), { quota: true, delayMs, retryAt });
    const result = await translate();
    const at = Date.now();
    update.$inc["days." + dayKey(at)] = Array.from(text).length;
    update.$max = { lastUsedAt: at };
    const oldest = dayKey(at - 31 * DAY);
    for (const day of Object.keys(row?.days || {})) if (day < oldest) (update.$unset ||= {})["days." + day] = 1;
    return result;
  } catch (error) {
    if (error.quota && !error.retryAt) {
      error.retryAt = Date.now() + error.delayMs;
      update.$max = { [error.reason === "rate" ? "rateUntil" : "quotaUntil"]: error.retryAt };
    }
    throw error;
  } finally {
    // An accounting outage must never cause a second paid call.
    try {
      const updated = await Usage.findOneAndUpdate({ _id: ref }, update, {
        returnDocument: "after",
        upsert: true
      }).lean();
      publish(updated);
    } catch {
      logger.warn("language.lara_usage_unavailable");
    }
  }
}

async function adjust(items, allowed, tx) {
  if (items === undefined) return;
  if (!Array.isArray(items) || items.length > 50) throw new AppError(400, "language_auto.lara_budget_invalid");
  const refs = new Set(allowed);
  for (const item of items) {
    if (!refs.delete(item?.ref)) throw new AppError(409, "credentials.changed");
    const { ref, limit, remaining, resetDay } = item;
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 1000000000 ||
      !Number.isInteger(resetDay) ||
      resetDay < 1 ||
      resetDay > 31 ||
      (remaining !== undefined && (!Number.isSafeInteger(remaining) || remaining < 0 || remaining > limit))
    )
      throw new AppError(400, "language_auto.lara_budget_invalid");
    const fields = { limit, resetDay };
    if (remaining !== undefined) {
      fields.calibratedAt = Date.now();
      fields.days = { [dayKey(fields.calibratedAt)]: limit - remaining };
    }
    await Usage.updateOne(
      { _id: ref },
      { $set: fields, $inc: { revision: 1 } },
      { upsert: true, session: tx?.session }
    );
  }
}

module.exports = { list, track, adjust, snapshot };
