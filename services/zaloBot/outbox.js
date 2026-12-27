"use strict";
const { Delivery, Target, Bot, Meter } = require("../../models/Zalo");
const { day, hash, wrap, unwrap, check, id } = require("./common");
const { change } = require("./signals");
const optional = require("../optionalTransaction");
const queue = require("../jobQueue");
const provider = require("./provider");
const { current } = require("./links");
const waiting = ["pending_approval", "queued"];
const job = "zalo.send";
const outcome = row => ({
  requestId: row._id,
  state: waiting.includes(row.state) && row.until <= new Date() ? "expired" : row.state,
  updatedAt: row.updatedAt.toISOString(),
  ...(waiting.includes(row.state) ? { expiresAt: row.until.toISOString() } : {}),
  ...(row.reason ? { reason: row.reason } : {})
});
async function count(key, limit, expires) {
  try {
    const row = await Meter.findOneAndUpdate(
      { _id: key, $or: [{ count: { $lt: limit } }, { count: { $exists: false } }] },
      { $inc: { count: 1 }, $setOnInsert: { expires } },
      { upsert: true, returnDocument: "after" }
    ).lean();
    return row.count;
  } catch (e) {
    if (e.code === 11000) return 0;
    throw e;
  }
}
const period = (now = Date.now()) => new Date(now + 7 * 3600000).toISOString().slice(0, 7);
const budget = (bot, now) => "month." + bot._id + "." + period(now);
async function reserve(bot, target, row, notify) {
  const now = Date.now(),
    expire = new Date(now + 2 * day);
  if (
    row.client &&
    !(await count("app." + row.client + "." + Math.floor((now + 7 * 3600000) / day), bot.daily, expire))
  )
    return false;
  if (!(await count("target." + target._id + "." + Math.floor(now / 60000), bot.groupRate, expire))) return false;
  const used = await count(budget(bot, now), bot.limit, new Date(now + 40 * day));
  if (!used) return false;
  for (const mark of [80, 90, 100]) if (used === Math.ceil((mark * bot.limit) / 100)) notify(bot, mark);
  return true;
}
async function enqueue(row, session) {
  return queue.enqueueDurable(
    job,
    { requestId: row._id },
    { maxAttempts: 1, ...(session ? { session } : { dedupeKey: job + "." + row._id + "." + row.attempts }) }
  );
}
async function record({
  bot,
  target,
  source,
  topic,
  eventId,
  client,
  payload,
  pending = false,
  shared,
  identity,
  proof
}) {
  const requestId = hash(source, client ? client._id : target._id, eventId);
  const digest = hash(bot._id, target._id, identity || payload);
  const previous = await Delivery.findById(requestId).lean();
  if (previous) {
    check(previous.hash === digest, "duplicate");
    return outcome(previous);
  }
  const now = Date.now();
  const data = {
    _id: requestId,
    owner: target.owner,
    bot: bot._id,
    botRevision: bot.revision,
    target: target._id,
    targetRevision: target.revision,
    source,
    topic,
    client: client?._id,
    generation: client?.generation,
    application: client?.name,
    hash: digest,
    body: wrap(payload),
    proof: proof ? wrap(proof) : undefined,
    state: pending ? "pending_approval" : "queued",
    nextAt: new Date(now),
    until: new Date(now + 300000),
    expires: new Date(now + 30 * day),
    shared
  };
  let result;
  try {
    result = await optional(Delivery.db, async session => {
      const [row] = await Delivery.create([data], { session });
      if (!pending) await enqueue(row, session);
      return row;
    });
  } catch (e) {
    if (e.code !== 11000) throw e;
    result = await Delivery.findById(requestId).lean();
    check(result && result.hash === digest, "duplicate");
  }
  change(target.owner);
  return outcome(result);
}
async function cancel(filter, reason = "revoked") {
  await Delivery.updateMany(
    { ...filter, state: { $in: waiting } },
    { $set: { state: "cancelled", reason, finishedAt: new Date() }, $unset: { body: 1, proof: 1 } }
  );
}
async function decide(owner, requestId, approve, digest, authorize) {
  const filter = { _id: requestId, owner, state: "pending_approval", hash: digest, until: { $gt: new Date() } };
  const view = await Delivery.findOne(filter).lean();
  check(view && (!approve || (await authorize(view))));
  const result = await optional(Delivery.db, async session => {
    const row = await Delivery.findOneAndUpdate(
      { ...filter, until: { $gt: new Date() } },
      approve
        ? { $set: { state: "queued", decidedAt: new Date(), nextAt: new Date() } }
        : { $set: { state: "declined", decidedAt: new Date(), finishedAt: new Date() }, $unset: { body: 1, proof: 1 } },
      { session, returnDocument: "after" }
    ).lean();
    check(row);
    if (approve) await enqueue(row, session);
    return row;
  });
  change(owner);
  return outcome(result);
}
async function destination(row) {
  const [bot, target] = await Promise.all([
    Bot.findOne({ _id: row.bot, revision: row.botRevision }).select("+token").lean(),
    Target.findOne({
      _id: row.target,
      revision: row.targetRevision,
      bot: row.bot,
      owner: row.owner,
      state: row.source === "proof" ? "paired" : "active"
    })
      .select("+chat")
      .lean()
  ]);
  if (
    !current(bot) ||
    !target ||
    (target.kind === "GROUP" && !bot.groups) ||
    (target.expires && target.expires <= new Date()) ||
    (String(bot.owner) !== String(target.owner) && !bot.privateLink)
  )
    return null;
  if (row.source === "proof" && target.proofId !== row._id) return null;
  return { bot, target };
}
async function processOne(requestId, { authorize, notify = () => {}, failed = async () => {} }) {
  const row = await Delivery.findOneAndUpdate(
    { _id: requestId, state: "queued", until: { $gt: new Date() }, nextAt: { $lte: new Date() } },
    { $set: { state: "sending", startedAt: new Date() }, $inc: { attempts: 1 } },
    { returnDocument: "after" }
  )
    .select("+body +proof")
    .lean();
  if (!row) return;
  const match = { _id: requestId, state: "sending", attempts: row.attempts };
  const finish = async (state, reason, receipt) => {
    await Delivery.updateOne(match, {
      $set: { state, reason, receipt: receipt ? wrap(receipt) : undefined, finishedAt: new Date() },
      $unset: { body: 1, proof: 1 }
    });
    change(row.owner);
  };
  let started = false;
  try {
    const dest = await destination(row);
    if (!dest || !(await authorize(row, dest))) return await finish("cancelled", "revoked");
    const { bot, target } = dest;
    if (row.shared) {
      const key = "shared." + hash(bot._id, target._id, row.shared);
      await Meter.updateOne(
        { _id: key },
        { $setOnInsert: { count: 1, expires: row.expires, delivery: requestId } },
        { upsert: true }
      );
      const winner = await Meter.findById(key).lean();
      if (winner.delivery !== requestId) return await finish("cancelled", "duplicate");
    }
    const guard = async () => {
      if (!(await Delivery.exists(match)) || row.until <= new Date()) return false;
      const latest = await destination(row);
      if (!latest || !(await authorize(row, latest))) return false;
      started = true;
      return true;
    };
    const result = (await reserve(bot, target, row, notify))
      ? await provider.send(bot, target, unwrap(row.body), guard)
      : { error: "limit" };
    if (result.receipt) return await finish("accepted", undefined, result.receipt);
    const error = result.error;
    if (error === "network" && row.attempts < 3) {
      await Delivery.updateOne(match, {
        $set: { state: "queued", nextAt: new Date(Date.now() + 5000 * row.attempts) }
      });
      return;
    }
    await finish(error === "unknown" ? "unknown" : error === "revoked" ? "cancelled" : "failed", error);
    if (error === "401")
      await Bot.updateOne(
        { _id: bot._id, revision: bot.revision },
        { $set: { active: false, mcp: false, revision: id(), diagnostic: error } }
      );
    if (["410", "422"].includes(error))
      await Target.updateOne(
        { _id: target._id, revision: target.revision },
        { $set: { state: "blocked", revision: id() } }
      );
    if (error === "429") {
      await Meter.updateOne({ _id: budget(bot) }, { $max: { count: bot.limit } });
      notify(bot, 100);
    }
    if (!["unknown", "revoked"].includes(error)) await failed(bot, row);
  } catch {
    await finish(started ? "unknown" : "failed", started ? "unknown" : "unavailable");
  }
}
// Reconcile missing standalone queue writes and interrupted workers. Never replay an uncertain POST.
async function recover() {
  const now = Date.now();
  await Delivery.updateMany(
    { state: { $in: waiting }, until: { $lte: new Date(now) } },
    { $set: { state: "expired", finishedAt: new Date() }, $unset: { body: 1, proof: 1 } }
  );
  await Delivery.updateMany(
    { state: "sending", startedAt: { $lt: new Date(now - 120000) } },
    { $set: { state: "unknown", reason: "unknown", finishedAt: new Date() }, $unset: { body: 1, proof: 1 } }
  );
  const pending = await Delivery.find({
    state: "queued",
    nextAt: { $lte: new Date(now - 1000) },
    until: { $gt: new Date(now) }
  })
    .limit(30)
    .lean();
  for (const row of pending) await enqueue(row, null);
}
module.exports = { record, decide, outcome, processOne, recover, count, cancel, budget, job, destination };
