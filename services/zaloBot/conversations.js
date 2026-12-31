"use strict";
const { forChannels } = require("./channels");
const { hash, id, day, wrap } = require("./common");
const controlsByChannel = require("./controls");
const signalsByChannel = require("./signals");

module.exports = forChannels(({ channel, models, select }) => {
  const { Target, Delivery } = models;
  const { Conversation, Event, PrivatePreference } = models;
  const { change } = select(signalsByChannel);
  const asTarget = c => ({
    _id: c._id,
    revision: c.revision,
    owner: c.owner,
    bot: c.bot,
    kind: "PRIVATE",
    state: "active",
    chat: c.chat,
    client: c.client,
    generation: c.generation,
    alias: "Private"
  });
  const peerKey = (bot, m) => hash(bot._id, m.chat.id, m.from.id);

  async function cancel(filter) {
    // Keep the source-key tombstone. Revocation must not turn a redelivery
    // into a fresh question after linking again.
    await Conversation.deleteMany(filter);
    await Event.updateMany(
      { ...filter, revokedAt: null },
      {
        $set: { revokedAt: new Date(), state: "cancelled" },
        $unset: { body: 1, nextAt: 1, ...(channel === "telegram" && { replyAddress: 1 }) }
      }
    );
  }
  async function withdraw(conversations) {
    for (const row of conversations) {
      await cancel({ client: row.client, target: row._id });
      await Delivery.updateMany(
        { target: row._id, bot: row.bot, state: { $in: ["pending_approval", "queued"] } },
        { $set: { state: "cancelled", reason: "revoked", finishedAt: new Date() }, $unset: { body: 1, proof: 1 } }
      );
      change(row.owner);
    }
  }
  async function unlink(target) {
    if (target.kind === "GROUP") return cancel({ bot: target.bot, target: target._id });
    await withdraw(await Conversation.find({ linkedTarget: target._id }).lean());
    const groups = await Target.distinct("_id", {
      bot: target.bot,
      owner: target.owner,
      kind: "GROUP",
      senderKey: target.senderKey
    });
    if (groups.length) await cancel({ bot: target.bot, target: { $in: groups } });
  }
  const active = { $or: [{ startedAt: { $type: "date" } }, { agreedAt: { $type: "date" } }] };
  // Telegram timestamps have second precision. Order commands sharing a
  // second by the message number in this private chat. On a tie, stop wins.
  function position(m) {
    const sequence = channel === "telegram" && m.message_id ? Number(m.message_id) : 0;
    return { since: new Date(m.date || Date.now()), sequence };
  }
  async function preference(peer, m, off) {
    const { since, sequence } = position(m);
    if (!off && +since < Date.now() - 300000) return false;
    try {
      await PrivatePreference.updateOne(
        {
          _id: peer,
          $or: [
            { since: null },
            { since: { $lt: since } },
            { since, sequence: off ? { $lte: sequence } : { $lt: sequence } }
          ]
        },
        { $set: { since, sequence, off } },
        { upsert: true }
      );
      return true;
    } catch (e) {
      if (e.code === 11000) return false;
      throw e;
    }
  }
  // Opening the store help menu closes outstanding work. Only a stop or
  // actual handoff to staff should persistently disable future messages.
  async function close(bot, m) {
    await withdraw(await Conversation.find({ bot: bot._id, peer: peerKey(bot, m) }).lean());
  }
  async function off(bot, m) {
    const peer = peerKey(bot, m);
    if (await preference(peer, m, true)) await close(bot, m);
  }
  async function open(bot, client, m, value) {
    const peer = peerKey(bot, m);
    const filter = { client: client._id, generation: client.generation, peer };
    const linked = await Target.findOne({
      kind: "PRIVATE",
      state: "active",
      bot: bot._id,
      chatKey: hash(bot._id, m.chat.id),
      senderKey: hash(bot._id, m.from.id)
    }).lean();
    if (
      client[channel].privatePolicy.audience === "linked" &&
      (!linked || (!bot.privateLink && String(linked.owner) !== String(bot.owner)))
    )
      return;
    if (value === "/ai on") {
      await preference(peer, m, false);
      return;
    }
    const state = await PrivatePreference.findById(peer).lean();
    if (state?.off || +state?.since > m.date || (+state?.since === m.date && position(m).sequence <= state.sequence))
      return;
    let row = await Conversation.findOne(filter).select("+chat").lean();
    if (row && (row.expires <= new Date() || !(row.startedAt || row.agreedAt))) {
      // Retire a pending legacy prompt without losing this incoming message.
      await withdraw([row]);
      row = null;
    }
    if (!row) {
      const target = id();
      try {
        row = await Conversation.findOneAndUpdate(
          filter,
          {
            $setOnInsert: {
              ...filter,
              _id: target,
              target,
              bot: bot._id,
              owner: bot.owner,
              kind: "PRIVATE",
              revision: id(),
              linkedTarget: linked?._id,
              chat: wrap(m.chat.id),
              startedAt: new Date(),
              expires: new Date(Date.now() + 30 * day)
            }
          },
          { upsert: true, returnDocument: "after" }
        )
          .select("+chat")
          .lean();
      } catch (e) {
        if (e.code !== 11000) throw e;
        row = await Conversation.findOne(filter).select("+chat").lean();
      }
      if (!row) return;
      // Close the race with /ai off while the handle was being allocated.
      const current = await PrivatePreference.findById(peer).lean();
      if (current?.off || (current?.since && +current.since !== +state?.since)) {
        if (current?.off) await withdraw([row]);
        return;
      }
    }
    return { ...asTarget(row), peer, notified: !!state?.noticeId };
  }

  async function notice(bot, client, target, outbox) {
    const policy = client[channel].privatePolicy;
    if (!policy.privateNotice || target.notified || policy.stopped || !policy.allowReply) return;
    if ((await select(controlsByChannel).read()).stopped) return;
    const eventId = id();
    if (
      !(await outbox.count(
        "ai-prompts." + bot._id + "." + Math.floor(Date.now() / day),
        bot.daily,
        new Date(Date.now() + 2 * day)
      ))
    )
      return;
    await outbox.record({
      bot,
      target,
      source: "consent",
      topic: "privateNotice",
      eventId,
      client,
      payload: { text: policy.privateNotice }
    });
  }

  async function privateTarget(row) {
    if (row.source !== "consent" && !row.privateReply) return null;
    const filter = {
      _id: row.target,
      bot: row.bot,
      owner: row.owner,
      revision: row.targetRevision,
      expires: { $gt: new Date() }
    };
    if (row.source === "consent") {
      // Never dispatch queued legacy /ai on prompts after upgrade.
      if (row.topic !== "privateNotice" || !row.client || !row.generation) return null;
      Object.assign(filter, { client: row.client, generation: row.generation, ...active });
    } else {
      if (!row.replyToMessageRef || !row.client || !row.generation) return null;
      Object.assign(filter, { client: row.client, generation: row.generation, ...active });
      if (
        !(await Event.exists({
          _id: row.replyToMessageRef,
          client: row.client,
          generation: row.generation,
          bot: row.bot,
          target: row.target,
          revision: row.targetRevision,
          kind: "PRIVATE",
          revokedAt: null,
          createdAt: { $gt: new Date(Date.now() - day) }
        }))
      )
        return null;
    }
    const c = await Conversation.findOne(filter).select("+chat").lean();
    if (!c?.chat) return null;
    if (
      row.source === "consent" &&
      !(await PrivatePreference.exists({ _id: c.peer, noticeId: row._id, off: { $ne: true } }))
    )
      return null;
    if (
      c.linkedTarget &&
      !(await Target.exists({ _id: c.linkedTarget, kind: "PRIVATE", state: "active", bot: row.bot }))
    )
      return null;
    return asTarget(c);
  }

  return { active, open, close, notice, cancel, unlink, off, privateTarget, asTarget };
});
