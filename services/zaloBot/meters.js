"use strict";
const { forChannels } = require("./channels");
const { validation, day, hash } = require("./common");

module.exports = forChannels(({ channel, label, models, select }) => {
  const { Meter, Delivery } = models;
  const { check, parse } = validation(channel);
  const localDay = now => Math.floor((now + 7 * 3600000) / day);
  const budget = (bot, now = Date.now()) =>
    "month." + bot._id + "." + new Date(now + 7 * 3600000).toISOString().slice(0, 7);
  function buckets(bot, target, client, limits, now) {
    const minute = Math.floor(now / 60000),
      date = localDay(now);
    const pair = client + "." + target;
    return [
      ["app." + client + "." + date, bot.daily, "day"],
      ["target." + target + "." + minute, bot.groupRate, "minute"],
      ["pair.minute." + pair + "." + minute, Math.min(limits.perMinute, bot.groupRate), "minute"],
      ["pair.day." + pair + "." + date, Math.min(limits.perDay, bot.daily), "day"]
    ];
  }
  function repeat(bot, target, payload) {
    const text = (payload.text || "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/\u200d/g, "")
      .trim()
      .replace(/\s+/g, " ");
    return "repeat." + hash(bot._id, target._id, text, payload.assetRef);
  }
  const pending = (client, target, now) => ({
    client,
    target,
    state: "pending_approval",
    until: { $gt: new Date(now) }
  });
  async function remaining({ bot, target, client, policy, row, now = Date.now() }) {
    const list = buckets(bot, target._id, client._id, policy, now);
    const month = budget(bot, now);
    const rows = await Meter.find({ _id: { $in: [...list.map(b => b[0]), month] } }).lean();
    const used = key => rows.find(m => m._id === key)?.count || 0;
    const total = Math.max(0, bot.limit - used(month) + (row?.monthlyReserved === month ? 1 : 0));
    const result = { minute: total, day: total };
    for (const [key, limit, window] of list) {
      const already = row?.buckets?.includes(key) ? 1 : 0;
      result[window] = Math.min(result[window], Math.max(0, limit - used(key) + already));
    }
    return result;
  }
  async function unavailable(ctx, review) {
    const { bot, target, client, policy, payload, row, now } = ctx;
    const available = await remaining(ctx);
    if (!available.minute || !available.day) return "quota";
    if (!row && review && (await Delivery.countDocuments(pending(client._id, target._id, now))) >= policy.maxPending)
      return "pendingLimit";
    if (
      !row &&
      policy.repeatSeconds &&
      (await Meter.exists({ _id: repeat(bot, target, payload), expires: { $gt: new Date(now) } }))
    )
      return "duplicate";
  }
  // All counters, idempotency evidence and the serialized pending-count check share
  // the receipt transaction. A second worker cannot admit against a stale count.
  async function reserve(bot, row, now, session) {
    check(session, "unavailable", 503);
    const keys = [];
    for (const [key, limit] of buckets(bot, row.target, row.client, row.limits, now)) {
      keys.push(key);
      if (row.buckets?.includes(key)) continue;
      const m = await Meter.findOneAndUpdate(
        { _id: key },
        { $inc: { count: 1 }, $setOnInsert: { expires: new Date(now + 2 * day) } },
        { session, upsert: true, returnDocument: "after" }
      ).lean();
      check(m.count <= limit, "rateLimited", 429);
    }
    return keys;
  }
  async function admit({ bot, target, policy, payload }, data, now, session) {
    const keys = await reserve(bot, data, now, session);
    if (data.state === "pending_approval")
      check(
        (await Delivery.countDocuments(pending(data.client, data.target, now)).session(session)) < policy.maxPending,
        "rateLimited",
        429
      );
    if (policy.repeatSeconds) {
      const key = repeat(bot, target, payload);
      const old = await Meter.findOneAndUpdate(
        { _id: key },
        { $set: { expires: new Date(now + 1000 * policy.repeatSeconds), delivery: data._id } },
        { upsert: true, session, returnDocument: "before" }
      ).lean();
      check(!old || old.expires <= new Date(now), "duplicate");
    }
    return keys;
  }
  // Never charge the same logical request twice in one window, even on a safe retry.
  async function rollover(bot, row, match, now) {
    const keys = buckets(bot, row.target, row.client, row.limits, now);
    if (keys.every(([key]) => row.buckets?.includes(key))) return;
    row.buckets = await Delivery.db.transaction(async session => {
      const next = await reserve(bot, row, now, session);
      check((await Delivery.updateOne(match, { $set: { buckets: next } }, { session })).matchedCount);
      return next;
    });
  }
  return { budget, remaining, unavailable, admit, rollover };
});
