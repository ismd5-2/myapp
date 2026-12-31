"use strict";
const { forChannels } = require("./channels");
const controlsByChannel = require("./controls");
const metersByChannel = require("./meters");
const assetsByChannel = require("./assets");
const conversationsByChannel = require("./conversations");
const { validation, day, hash, wrap, unwrap, id } = require("./common");
const signalsByChannel = require("./signals");
const optional = require("../optionalTransaction");
const queue = require("../jobQueue");
const segmentsByChannel = require("./segments");
const providerByChannel = require("./provider");
const linksByChannel = require("./links");

module.exports = forChannels(({ channel, label, models, select }) => {
  const controls = select(controlsByChannel);
  const meters = select(metersByChannel);
  const assets = select(assetsByChannel);
  const segments = select(segmentsByChannel);
  const conversations = select(conversationsByChannel);
  const { Archive, Delivery, Target, Bot, Meter } = models;
  const { check, parse } = validation(channel);
  const { change } = select(signalsByChannel);
  const provider = select(providerByChannel);
  const { current, beforeDelivery } = select(linksByChannel);
  const waiting = ["pending_approval", "queued"];
  const job = channel + ".send";
  const outcome = row => ({
    requestId: row._id,
    state: waiting.includes(row.state) && row.until <= new Date() ? "expired" : row.state,
    updatedAt: row.updatedAt.toISOString(),
    ...(waiting.includes(row.state) ? { expiresAt: row.until.toISOString() } : {}),
    ...(row.photoAcceptedAt ? { photoAcceptedAt: row.photoAcceptedAt.toISOString() } : {}),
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
      !row.policyVersion &&
      row.client &&
      !(await count("app." + row.client + "." + Math.floor((now + 7 * 3600000) / day), bot.daily, expire))
    )
      return false;
    if (
      !row.policyVersion &&
      !(await count("target." + target._id + "." + Math.floor(now / 60000), bot.groupRate, expire))
    )
      return row.photoAcceptedAt ? "wait" : false;
    const month = budget(bot, now);
    if (row.monthlyReserved === month) return true;
    const used = await count(month, bot.limit, new Date(now + 40 * day));
    if (!used) return false;
    row.monthlyReserved = month;
    if (row.policyVersion || channel === "telegram" || (row.source === "admin" && row.topic === "photoThenText"))
      await Delivery.updateOne(
        { _id: row._id, state: "sending", attempts: row.attempts },
        { $set: { monthlyReserved: month } }
      );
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
    proof,
    policy,
    policyVersion,
    decision,
    replyToMessageRef
  }) {
    const requestId = hash(source, client && source !== "consent" ? client._id : target._id, eventId);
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
    if (source === "mcp" || source === "consent") {
      const server = await controls.read();
      check(!server.stopped);
      data.controlEpoch = server.epoch;
    }
    if (policyVersion) {
      check(
        policyVersion === 1 &&
          ["review", "allow"].includes(decision?.decision) &&
          pending === (decision.decision === "review")
      );
      Object.assign(data, {
        policyVersion,
        policyHash: hash(policy),
        mode: policy.mode,
        decision: decision.decision,
        decisionReason: decision.reason,
        bodyHash: hash(payload),
        replyToMessageRef,
        privateReply: target.kind === "PRIVATE",
        assetRef: payload.assetRef,
        assetAlias: decision.assetAlias,
        assetHash: decision.assetHash,
        historyDays: policy.historyDays,
        limits: { perDay: policy.perDay, perMinute: policy.perMinute },
        responseKey: replyToMessageRef ? hash(client._id, replyToMessageRef) : undefined
      });
    }
    let result;
    try {
      result = await optional(Delivery.db, async session => {
        if (policyVersion) {
          // Serialize with settings changes and OAuth revocation. A racing stop
          // either cancels this receipt or prevents it from being admitted.
          check(session, "unavailable", 503);
          const fence = await require("../../models/Mcp").Client.updateOne(
            {
              _id: client._id,
              generation: client.generation,
              binding: client.binding,
              paused: { $ne: true },
              "grant.refreshUntil": { $gt: new Date() }
            },
            { $set: { updatedAt: new Date() } },
            { session }
          );
          check(fence.matchedCount);
          const existing = await Delivery.findById(requestId).session(session).lean();
          if (existing) {
            check(existing.hash === digest, "duplicate");
            return existing;
          }
          data.buckets = await meters.admit({ bot, target, policy, payload }, data, now, session);
        }
        if (source === "consent") {
          // Commit the one-time claim with the queued delivery. A failed
          // enqueue on the replica set leaves the next incoming message eligible.
          await models.PrivatePreference.updateOne(
            { _id: target.peer, off: { $ne: true }, noticeId: null },
            { $set: { noticeId: requestId } },
            { upsert: true, session }
          );
        }
        const [row] = await Delivery.create([data], { session });
        if (!pending) await enqueue(row, session);
        return row;
      });
    } catch (e) {
      if (e.code !== 11000) throw e;
      result = await Delivery.findById(requestId).lean();
      // Concurrent first messages race on the per-bot peer preference.
      if (
        !result &&
        source === "consent" &&
        (await models.PrivatePreference.exists({
          _id: target.peer,
          $or: [{ noticeId: { $ne: null } }, { off: true }]
        }))
      )
        return;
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
    const view = await Delivery.findOne(filter).select("+body +proof").lean();
    check(view && (!approve || (await authorize(view))));
    const result = await optional(Delivery.db, async session => {
      const row = await Delivery.findOneAndUpdate(
        { ...filter, until: { $gt: new Date() } },
        approve
          ? { $set: { state: "queued", decidedAt: new Date(), nextAt: new Date() } }
          : {
              $set: { state: "declined", decidedAt: new Date(), finishedAt: new Date() },
              $unset: { body: 1, proof: 1 }
            },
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
      row.privateReply || row.source === "consent"
        ? conversations.privateTarget(row)
        : Target.findOne({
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
      const result = await Delivery.updateOne(match, {
        $set: { state, reason, receipt: receipt ? wrap(receipt) : undefined, finishedAt: new Date() },
        $unset: { body: 1, proof: 1 }
      });
      if (result.modifiedCount && state === "accepted" && [1, 7].includes(row.historyDays)) {
        const { text } = unwrap(row.body);
        if (text)
          await Archive.create({
            _id: requestId,
            owner: row.owner,
            text: wrap(text),
            expires: new Date(Date.now() + row.historyDays * day)
          });
      }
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
      const payload = unwrap(row.body);
      if (row.source === "admin" && payload.media?.collectionRef)
        payload.media = await segments.read(bot.owner, payload.media);
      if (row.policyVersion) {
        await meters.rollover(bot, row, match, Date.now());
        if (row.assetRef) {
          const content = await assets.get({
            bot,
            target,
            client: { _id: row.client, generation: row.generation },
            assetRef: row.assetRef,
            digest: row.assetHash,
            dispatch: true
          });
          if (!content) return await finish("cancelled", "revoked");
          Object.assign(payload, content);
        }
      }
      if (channel === "telegram" && row.replyToMessageRef) {
        const event = await models.Event.findOne({
          _id: row.replyToMessageRef,
          client: row.client,
          generation: row.generation,
          bot: bot._id,
          owner: row.owner,
          target: target._id,
          kind: target.kind,
          revision: target.revision,
          revokedAt: null,
          expires: { $gt: new Date() }
        })
          .select("+replyAddress")
          .lean();
        const destination = event?.replyAddress && unwrap(event.replyAddress);
        if (!destination?.messageId || destination.chat !== unwrap(target.chat))
          return await finish("cancelled", "revoked");
        payload.replyId = destination.messageId;
      }
      const guard = async () => {
        if (!(await Delivery.exists(match)) || row.until <= new Date()) return false;
        const latest = await destination(row);
        if (!latest || !(await authorize(row, latest))) return false;
        started = true;
        return true;
      };
      const unavailable = channel === "telegram" && (await beforeDelivery(bot));
      const reserved = !unavailable && (await reserve(bot, target, row, notify));
      if (reserved === "wait") {
        // A one-per-minute group can still receive the second message within the original TTL.
        const nextAt = new Date((Math.floor(Date.now() / 60000) + 1) * 60000);
        if (nextAt < row.until) {
          await Delivery.updateOne(match, { $set: { state: "queued", nextAt } });
          return;
        }
      }
      const result = unavailable
        ? { error: unavailable }
        : reserved === true
          ? await provider.send(bot, target, payload, guard)
          : { error: "limit" };
      if (
        result.receipt &&
        row.source === "admin" &&
        row.topic === "photoThenText" &&
        !row.photoAcceptedAt &&
        payload.followUp
      ) {
        // Commit the receipt and discard the photo in the same state transition.
        // A crash before this write stays uncertain. After it, recovery can only send text.
        const now = new Date();
        const next = await Delivery.updateOne(match, {
          $set: {
            state: "queued",
            photoAcceptedAt: now,
            photoReceipt: wrap(result.receipt),
            body: wrap(payload.followUp),
            nextAt: now
          },
          $unset: { monthlyReserved: 1, startedAt: 1 }
        });
        if (next.modifiedCount) {
          change(row.owner);
          return processOne(requestId, { authorize, notify, failed });
        }
        return;
      }
      if (result.receipt) return await finish("accepted", undefined, result.receipt);
      const error = result.error;
      const retry = channel === "telegram" && error === "429" && result.retryAfter > 0 && result.retryAfter <= 3600;
      const delay = retry ? result.retryAfter * 1000 : 5000 * row.attempts;
      if ((error === "network" || retry) && row.attempts < 3 && Date.now() + delay < row.until.getTime()) {
        await Delivery.updateOne(match, {
          $set: { state: "queued", nextAt: new Date(Date.now() + delay) }
        });
        return;
      }
      await finish(error === "unknown" ? "unknown" : error === "revoked" ? "cancelled" : "failed", error);
      if (error === "401")
        await Bot.updateOne(
          { _id: bot._id, revision: bot.revision },
          { $set: { active: false, mcp: false, revision: id(), diagnostic: error } }
        );
      if (["410", "422"].includes(error) || (channel === "telegram" && error === "403"))
        await Target.updateOne(
          { _id: target._id, revision: target.revision },
          { $set: { state: "blocked", revision: id() } }
        );
      if (channel === "zalo" && error === "429") {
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
  return { record, decide, outcome, processOne, recover, count, cancel, budget, job, destination };
});
