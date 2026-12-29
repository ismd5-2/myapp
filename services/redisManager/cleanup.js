"use strict";
const Rule = require("../../models/RedisCleanup");
const User = require("../../models/User");
const { nextRun } = require("../cronSchedule");
const { connection, need, prefix, classify, hash, invalid } = require("./policy");
const { using, snapshot } = require("./storage");
const { execute, store, consume } = require("./changes");
const audit = require("../audit");

const base = () => prefix() + ":data:tmp:";
const next = time => nextRun({ schedule: { type: "daily", time, timezone: "Asia/Ho_Chi_Minh" } });
function check(req, target) {
  if (req.user.role !== "admin" || target.id !== "main") invalid("errors.forbidden", 403);
  need(req, "redis.inspect", "redis.delete", "redis.bulk", "cron.write");
}
function validate(scope, time) {
  if (
    typeof scope !== "string" ||
    !scope.startsWith(base()) ||
    !/^[a-zA-Z0-9_.-]{1,50}:$/.test(scope.slice(base().length)) ||
    classify(scope).kind !== "data" ||
    typeof time !== "string" ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)
  )
    invalid();
}
async function settings(req, target) {
  check(req, target);
  const rule = await Rule.findById("daily").select("prefix time next last summary").lean();
  return { rule, base: base() };
}
async function configure(req, target, run, input) {
  check(req, target);
  if (input.enabled) {
    validate(input.prefix, input.time);
    const preview = await consume(req, target, "redis-schedule", input.previewId);
    if (preview.prefix !== input.prefix || preview.time !== input.time) invalid("redis_manager.conflict", 409);
  }
  if (![true, false].includes(input.enabled)) invalid();
  await audit.record(
    req,
    {
      resource: "redis",
      action: "operations.redis.schedule",
      target: hash(input.enabled ? input.prefix : ""),
      metadata: { enabled: input.enabled, connection: target.id }
    },
    { strict: true }
  );
  if (input.enabled) {
    await Rule.findOneAndUpdate(
      { _id: "daily" },
      {
        $set: {
          owner: req.user._id,
          prefix: input.prefix,
          time: input.time,
          next: next(input.time),
          fingerprint: target.fingerprint,
          cursor: "0",
          last: null,
          summary: ""
        }
      },
      { upsert: true }
    );
  } else await Rule.deleteOne({ _id: "daily" });
  return settings(req, target);
}
async function collect(rule, run) {
  const keys = new Set(),
    items = [];
  let cursor = rule.cursor || "0";
  for (let i = 0; i < 40 && items.length < 25 && keys.size < 150; i++) {
    const response = await run(["SCAN", cursor, "MATCH", rule.prefix + "*", "COUNT", 64]);
    cursor = String(response[0]);
    for (const key of response[1]) {
      if (items.length >= 25 || keys.size >= 150) break;
      if (
        !key.startsWith(rule.prefix) ||
        keys.has(key) ||
        classify(key).kind !== "data" ||
        /[\x00-\x1f\x7f\ufffd]/u.test(key) ||
        Buffer.byteLength(key) > 512
      )
        continue;
      keys.add(key);
      if ((await run(["PTTL", key])) !== -1) continue;
      try {
        const before = await snapshot(run, key);
        if (before.expiry === -1 && !before.readOnly) items.push({ action: "delete", key, before, ttl: "keep" });
      } catch (error) {
        if (![400, 413, 422].includes(error.statusCode)) throw error;
      }
    }
    if (cursor === "0") break;
  }
  return { items, cursor };
}
async function sample(req, target, run, input) {
  check(req, target);
  validate(input.prefix, input.time);
  const { items } = await collect({ prefix: input.prefix }, run);
  const id = await store(req, target, "redis-schedule", { prefix: input.prefix, time: input.time }, 120000);
  return { id, keys: items.map(i => i.key), next: next(input.time) };
}
async function tick() {
  const now = new Date();
  const due = await Rule.findOne({ _id: "daily", next: { $lte: now } }).lean();
  if (!due) return;
  // Only one scheduler node may claim this occurrence.
  const where = { _id: due._id, next: due.next, updatedAt: due.updatedAt };
  const rule = await Rule.findOneAndUpdate(
    where,
    { $set: { next: next(due.time), last: now, summary: "running" } },
    { returnDocument: "after" }
  ).lean();
  if (!rule) return;
  let summary = "failed",
    cursor = rule.cursor;
  try {
    const user = await User.findOne({
      _id: rule.owner,
      role: "admin",
      active: true,
      archivedAt: null,
      _trash: { $exists: false }
    })
      .select("role")
      .lean();
    if (!user) invalid("errors.forbidden", 403);
    const req = { user };
    const target = connection(req);
    check(req, target);
    validate(rule.prefix, rule.time);
    if (target.fingerprint !== rule.fingerprint) invalid();
    await using(target, async run => {
      const batch = await collect(rule, run);
      const active = await Rule.exists({ _id: rule._id, updatedAt: rule.updatedAt });
      if (!active) return;
      const { results } = await execute(req, target, run, { items: batch.items, bulk: true });
      summary = results.filter(r => r.outcome === "applied").length + "/" + results.length;
      cursor = batch.cursor;
    });
  } finally {
    await Rule.updateOne({ _id: rule._id, updatedAt: rule.updatedAt }, { $set: { summary, cursor } });
  }
}
module.exports = { tick, settings, configure, sample };
