"use strict";
const { forChannels } = require("./channels");
const { hash, id, day, wrap, message } = require("./common");
const signalsByChannel = require("./signals");

module.exports = forChannels(({ channel, label, models, select }) => {
  const { Target, Delivery } = models;
  const { Conversation, Event } = models;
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
  async function off(bot, m) {
    const peer = peerKey(bot, m);
    await withdraw(await Conversation.find({ bot: bot._id, peer }).lean());
  }
  async function consent(bot, client, m, value, outbox) {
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
    const prev = await Conversation.findOne(filter).select("+chat").lean();
    if (prev && prev.expires <= new Date()) {
      await withdraw([prev]);
      return;
    }
    if (prev?.agreedAt) {
      if (value === "/ai on" || m.date < prev.agreedAt.getTime()) return;
      return asTarget(prev);
    }
    if (prev && value === "/ai on") {
      // A user cannot accidentally opt in before the notice is delivered.
      const accepted = await Delivery.exists({
        _id: prev.promptId,
        target: prev._id,
        source: "consent",
        state: "accepted",
        finishedAt: { $lte: new Date(m.date) }
      });
      if (accepted)
        await Conversation.updateOne(
          { ...filter, _id: prev._id, agreedAt: null },
          {
            $set: { agreedAt: new Date(), expires: new Date(Date.now() + 30 * day) }
          }
        );
      return;
    }
    if (prev) return;
    const name = client.name;
    if (!message.safeParse(name).success || /[\d]{6}|\/ai\b|@/iu.test(name)) return;
    // One prompt per chat per day and a global cap against budget exhaustion.
    if (!(await outbox.count("ai-prompt." + peer, 1, new Date(Date.now() + day)))) return;
    if (
      !(await outbox.count(
        "ai-prompts." + bot._id + "." + Math.floor(Date.now() / day),
        bot.daily,
        new Date(Date.now() + 2 * day)
      ))
    )
      return;
    const target = id(),
      eventId = id();
    const promptId = hash("consent", target, eventId);
    const row = await Conversation.create({
      ...filter,
      _id: target,
      target,
      bot: bot._id,
      owner: bot.owner,
      kind: "PRIVATE",
      revision: id(),
      promptId,
      linkedTarget: linked?._id,
      chat: wrap(m.chat.id),
      expires: new Date(Date.now() + day)
    });
    const text =
      bot.language === "en"
        ? "Send /ai on to share your next messages with " +
          name +
          " and the bot owner for replies. The service keeps incoming text for up to 48 hours. Avoid sharing secrets. Send /ai off to stop."
        : "Gửi /ai on để chia sẻ tin nhắn tiếp theo với " +
          name +
          " và chủ bot để trả lời. Hệ thống giữ nội dung tin đến tối đa 48 giờ. Không gửi thông tin bí mật. Gửi /ai off để dừng.";
    await outbox.record({
      bot,
      target: asTarget(row),
      source: "consent",
      topic: "consent",
      eventId,
      client,
      payload: {
        text:
          text +
          (client[channel].privatePolicy.incomingTypes?.length
            ? bot.language === "en"
              ? " Includes selected attachments and links."
              : " Bao gồm các tệp và liên kết được phép."
            : "") +
          (client[channel].privatePolicy.transcribe
            ? bot.language === "en"
              ? " Voice can be shared with a transcription service."
              : " Tin thoại có thể được chuyển đến dịch vụ chuyển giọng nói thành chữ."
            : "") +
          (client[channel].privatePolicy.rawWebhook
            ? bot.language === "en"
              ? " This includes " + label + " message JSON with your name, IDs and file metadata."
              : " Chia sẻ cả dữ liệu JSON của tin " + label + ", gồm tên, mã định danh và thông tin tệp."
            : "")
      }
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
      filter.promptId = row._id;
      filter.agreedAt = null;
    } else {
      if (!row.replyToMessageRef || !row.client || !row.generation) return null;
      Object.assign(filter, { client: row.client, generation: row.generation, agreedAt: { $type: "date" } });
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
      c.linkedTarget &&
      !(await Target.exists({ _id: c.linkedTarget, kind: "PRIVATE", state: "active", bot: row.bot }))
    )
      return null;
    return asTarget(c);
  }

  return { consent, cancel, unlink, off, privateTarget, asTarget };
});
