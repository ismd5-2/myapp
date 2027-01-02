"use strict";
const { Message, Consent, Work } = require("../../models/Facebook");
const { settings, has, visible, check, hours, meter, evidence } = require("./agentPolicy");
const accounts = require("./accounts");
const pilot = require("./pagePilot");
const { hash, kind } = require("./config");
const { live, active, consented, one, sourceKey, publish } = require("./inbox");
const { wrap, unwrap } = require("../zaloBot/common");
const transport = require("../egress/transport");
const unavailable = () => {
  throw new Error("unavailable");
};
function receipt(row) {
  if (!row?.requestId) unavailable();
  let state = row.state;
  if (state === "queued" && row.deadline <= new Date()) state = "expired";
  if (state === "sending" && Date.now() - row.claimedAt.getTime() > 30000) state = "unknown";
  return { requestId: row.requestId, state };
}

async function status(client, requestId) {
  const row = await Message.findOne({ ...live(client), requestId }).lean();
  const result = receipt(row);
  if (has(client, "events")) {
    const chat = await Consent.findById(row.contact).lean();
    for (const key of ["deliveredAt", "readAt", "playedAt"]) if (row[key]) result[key] = row[key].toISOString();
    if (chat?.readThrough) result.readThrough = chat.readThrough.toISOString();
    if (row.mode === "page" && row.state === "sent" && row.providerAt) {
      if (chat?.deliveredThrough) result.deliveredThrough = chat.deliveredThrough.toISOString();
      if (!result.deliveredAt && +chat?.deliveredThrough >= +row.providerAt)
        result.deliveredAt = result.deliveredThrough;
      if (!result.readAt && +chat?.readThrough >= +row.providerAt) result.readAt = result.readThrough;
    }
  }
  return result;
}
const media = require("./media");
const limits = require("../mcp/attachmentLimits");
const segments = require("./segments");
const { id, message } = require("../zaloBot/common");
function photos(client) {
  return kind(client.facebookChannel) === "page" && client.facebookPhotos === true && client.facebookReply === true;
}
async function stage(client, { replyToMessageRef, ...file }, guard, reserved = false) {
  if (!photos(client)) unavailable();
  const filter = { ...live(client), mode: "page", messageRef: replyToMessageRef, requestId: { $exists: false } };
  const row = await Message.findOne(filter).lean();
  if (!row || !(await consented(row))) unavailable();
  if (!reserved && !(await limits.reserve(client, Buffer.byteLength(file.base64, "base64")))) unavailable();
  const clean = await media.normalize(file);
  if (!(await guard()) || !(await consented(row))) unavailable();
  const assetRef = id();
  const assetUntil = new Date(Math.min(Date.now() + 1800000, +row.expires));
  if (assetUntil <= new Date()) unavailable();
  const photo = await segments.persist(client._id, assetUntil, clean);
  if (!(await guard()) || !(await consented(row))) unavailable();
  const result = await Message.updateOne(
    { ...filter, _id: row._id },
    { $set: { assetRef, assetUntil, reply: wrap({ photo, replyToMessageRef, assetRef }) } }
  );
  if (!result.matchedCount) unavailable();
  return { assetRef, format: photo.format, expiresAt: assetUntil.toISOString() };
}
async function payload(client, { text, assetRef, photo }) {
  if ([text, assetRef, photo].filter(v => v !== undefined).length !== 1) unavailable();
  if (text !== undefined) return message.parse(text);
  if (!photos(client)) unavailable();
  // Only the Admin preview and confirmation can supply inline image bytes.
  if (photo) return { photo: await media.normalize(photo, true) };
  if (!assetRef) unavailable();
  return { assetRef };
}
async function assetFor(cfg, row, ref) {
  if (!ref) return;
  check(cfg.session);
  const entry = await Work.findOne({ ...visible(cfg), _id: ref, kind: "asset", expires: { $gt: new Date() } })
    .select("+sealed")
    .lean();
  check(entry);
  const asset = unwrap(entry.sealed);
  check(row.mode === "e2ee" || ["Image", "Document"].includes(asset.kind));
  if (asset.file.collectionRef) {
    const { base64, ...meta } = await segments.read(cfg.owner, asset.file);
    asset.file = { ...meta, data: base64 };
  }
  check(Buffer.byteLength(asset.file.data, "base64") <= limits.maxBytes);
  return asset;
}
async function validate(client, args, approved = false) {
  const page = kind(client.facebookChannel) === "page";
  const row = await one(client, args.replyToMessageRef, page);
  const cfg = await accounts.get(client.facebookChannel),
    p = await settings(cfg, client);
  const chat = await Consent.findById(row.contact).lean();
  check(!row.requestId && !!row.group === !!args.group && (page || !args.assetRef || has(client, "assets")));
  if (args.expectedRevision !== undefined) check(row.revision === args.expectedRevision);
  if ((row.revision || 1) > 1) check(args.expectedRevision === row.revision);
  if (row.group) check(has(client, "groups") && p.groupIds.includes(unwrap(row.target).peer));
  evidence(p, client, row, args.sourceRef);
  const content = page ? await payload(client, args) : null;
  if (page && args.assetRef) check(row.assetRef === args.assetRef && row.assetUntil > new Date());
  const asset = !page && (await assetFor(cfg, row, args.assetRef));
  check(content || args.text || asset);
  if (asset && row.mode === "e2ee" && !["Image", "Video"].includes(asset.kind)) check(!args.text);
  const history = page && has(client, "pageHistory");
  const canSend =
    (!history ||
      (!row.acknowledged &&
        !(chat.answeredThrough >= row.sentAt) &&
        !(chat.pageOutgoingAt >= row.sentAt) &&
        (approved || args.faq === true))) &&
    (row.group ? has(client, "groupSend") : client.facebookReply === true) &&
    !chat.human &&
    p.mode !== "read" &&
    (approved ||
      (p.mode === "auto" &&
        hours(p) &&
        (!has(client, "context") ||
          (Date.now() >= +chat.lastAt + p.delay * 1000 && !(chat.typingUntil > new Date()))))) &&
    (!has(client, "context") || chat.latest === row.messageRef);
  return { row, cfg, p, chat, canSend, content };
}
async function preview(client, args) {
  const { row, canSend } = await validate(client, args);
  const { photo, ...safe } = args;
  return {
    ...safe,
    channel: kind(client.facebookChannel),
    expiresAt: (row.mode === "page" && args.assetRef ? row.assetUntil : row.expires).toISOString(),
    canSend
  };
}
async function enqueue(client, args, beforeSend, approved = false) {
  const { replyToMessageRef, text = "", eventId, assetRef } = args;
  const requestId = hash(client._id, client.generation, eventId);
  const page = kind(client.facebookChannel) === "page";
  const staged = page && assetRef;
  const digest =
    page && !args.expectedRevision && !args.sourceRef
      ? hash(requestId, replyToMessageRef, await payload(client, args))
      : hash(
          requestId,
          replyToMessageRef,
          text,
          assetRef,
          args.expectedRevision,
          !!args.group,
          args.sourceRef,
          args.photo
        );
  const filter = { ...live(client), messageRef: replyToMessageRef };
  const retry = async () => receipt(await Message.findOne({ ...filter, requestId, digest }).lean());
  if (await Message.exists({ ...filter, requestId, digest })) return retry();
  let validated;
  try {
    validated = await validate(client, args, approved);
  } catch {
    return retry();
  }
  const { cfg, chat, row, canSend, p, content } = validated;
  check(canSend && (await beforeSend()));
  let historyLimit;
  if (page && has(client, "pageHistory")) {
    if (!approved) {
      check(args.faq === true && args.expectedRevision === row.revision && !assetRef);
      await pilot.allowed(cfg, client, p, chat, row, args.sourceRef, text);
    }
    historyLimit = await pilot.current(cfg, client, row, beforeSend, args.limit, !approved);
    check(await beforeSend());
  }
  const deadline = new Date(Math.min(Date.now() + 300000, +(staged ? row.assetUntil : row.expires)));
  const saved = await Message.findOneAndUpdate(
    {
      ...filter,
      revision: row.revision,
      removed: { $ne: true },
      ...((!page || has(client, "pageHistory")) && { acknowledged: false }),
      ...(staged && { assetRef, assetUntil: { $gt: new Date() } }),
      requestId: { $exists: false }
    },
    {
      $set: {
        requestId,
        digest,
        ...(!staged && {
          reply: wrap(
            content?.photo
              ? { photo: content.photo, replyToMessageRef, sourceRef: args.sourceRef }
              : { text, assetRef, sourceRef: args.sourceRef }
          )
        }),
        answerSource: args.sourceRef,
        approved,
        epoch: chat.epoch || 0,
        policyRevision: p.revision,
        ...(historyLimit && { historyLimit }),
        state: "queued",
        deadline
      },
      ...(!staged && { $unset: { assetRef: 1, assetUntil: 1 } })
    },
    { returnDocument: "after" }
  ).lean();
  if (!saved) return retry();
  return receipt(saved);
}
async function finish(cfg, requestId, state, provider = {}) {
  const row = await Message.findOne({ channel: cfg.slot || cfg.channel, requestId, state: "sending" })
    .select("+reply")
    .lean();
  if (!row) return;
  const set = { state };
  if (state === "sent") {
    const target = unwrap(row.target);
    const when = new Date();
    set.replyAt = when;
    if (provider.providerId) {
      set.replySource = sourceKey(cfg, target.peer, row.mode, provider.providerId);
      set.replyTarget = wrap({ ...target, mid: provider.providerId });
      set.providerAt = new Date(provider.providerAt || +when);
    }
    if ((await settings(cfg)).retain && row.reply) set.replyContent = wrap(unwrap(row.reply).text || "");
  }
  const saved = await Message.updateOne(
    { _id: row._id, state: "sending" },
    { $set: set, $unset: { reply: 1, target: 1, assetRef: 1, assetUntil: 1 } }
  );
  if (!saved.modifiedCount) return;
  await recordOutcome(cfg, row, state, set.replyAt);
}
async function recordOutcome(cfg, row, state, replyAt) {
  await meter(cfg, state);
  if (replyAt) {
    if (row.mode === "page")
      await Consent.updateOne(
        { _id: row.contact, enabled: true, since: row.since },
        { $max: { answeredThrough: row.sentAt } }
      );
    await meter(cfg, "latency", Math.max(0, +replyAt - row.sentAt));
    if (!row.approved) await meter(cfg, "autoSent");
    const first = await Consent.findOneAndUpdate(
      {
        _id: row.contact,
        enabled: true,
        since: row.since,
        firstAt: { $exists: true },
        firstReplyAt: { $exists: false }
      },
      { $set: { firstReplyAt: replyAt } }
    ).lean();
    if (first) {
      await meter(cfg, "firstReplies");
      await meter(cfg, "firstLatency", Math.max(0, +replyAt - first.firstAt));
    }
  }
  if (row.client)
    await publish({ _id: row.client, facebookChannel: row.channel, generation: row.generation }, row, state);
}
async function claim(access, cfg, mode) {
  const now = new Date();
  const row = await Message.findOneAndUpdate(
    {
      channel: cfg.slot || cfg.channel,
      state: "queued",
      deadline: { $gt: now },
      ...(mode && { mode: cfg.session?.e2ee && mode === "e2ee" ? { $in: ["standard", "e2ee"] } : mode })
    },
    { $set: { state: "sending", claimedAt: now } },
    { sort: { deadline: 1 }, returnDocument: "after" }
  )
    .select("+reply")
    .lean();
  if (!row) return null;
  try {
    const client = await active(access, cfg),
      chat = await Consent.findById(row.contact).lean(),
      p = await settings(cfg, client);
    check(
      client &&
        client._id === row.client &&
        client.generation === row.generation &&
        (row.group ? has(client, "groupSend") : client.facebookReply) &&
        !chat?.human &&
        (chat?.epoch || 0) === (row.epoch || 0) &&
        (!has(client, "context") || chat.latest === row.messageRef) &&
        (!row.policyRevision || row.policyRevision === p.revision) &&
        p.mode !== "read" &&
        (row.approved || (p.mode === "auto" && hours(p))) &&
        (await consented(row))
    );
    const target = unwrap(row.target);
    if (row.group) check(p.groupIds.includes(target.peer) && has(client, "groups"));
    const payload = unwrap(row.reply);
    evidence(p, client, row, row.answerSource || payload.sourceRef);
    let photo = payload.photo;
    if (photo)
      check(
        photos(client) &&
          row.mode === "page" &&
          payload.replyToMessageRef === row.messageRef &&
          payload.assetRef === row.assetRef
      );
    if (photo?.collectionRef) photo = await segments.read(client._id, photo);
    const text = typeof payload === "string" ? payload : payload.text;
    const asset = !photo && (await assetFor(cfg, row, payload.assetRef));
    if (row.mode === "page" && has(client, "pageHistory")) {
      if (!row.approved) {
        check(row.historyLimit && !photo);
        await pilot.allowed(cfg, client, p, chat, row, row.answerSource, text);
      }
      const guard = async () => {
        const latest = await accounts.get(client.facebookChannel);
        const current = latest && (await active(access, latest));
        return (
          current?._id === client._id &&
          current.generation === client.generation &&
          (await settings(latest, current)).revision === row.policyRevision
        );
      };
      await pilot.current(cfg, client, row, guard, row.historyLimit, !row.approved);
      check(await guard());
    }
    check(
      row.deadline > new Date() &&
        (await Message.exists({
          _id: row._id,
          state: "sending",
          revision: row.revision,
          removed: { $ne: true },
          ...(has(client, "pageHistory") && { acknowledged: false })
        }))
    );
    if (row.mode === "page" && has(client, "pageHistory")) {
      const latest = await Consent.findOne({
        _id: row.contact,
        enabled: true,
        since: row.since,
        epoch: row.epoch,
        latest: row.messageRef,
        human: { $ne: true }
      }).lean();
      check(
        latest && !row.acknowledged && !(latest.answeredThrough >= row.sentAt) && !(latest.pageOutgoingAt >= row.sentAt)
      );
    }
    if (!row.approved) await meter(cfg, "auto", 1, p.daily);
    return {
      requestId: row.requestId,
      ...target,
      ...(photo ? { photo } : { text }),
      deadline: +row.deadline,
      ...(asset && { asset })
    };
  } catch {
    await finish(cfg, row.requestId, "cancelled");
    return null;
  }
}
async function sendPage(cfg, job, agent, signal) {
  if (signal.aborted || job.deadline <= Date.now()) return "expired";
  const metadata = cfg.appId && job.requestId ? "qit." + job.requestId : undefined;
  const { body, contentType } = job.photo
    ? media.multipart(job.peer, job.photo, metadata)
    : {
        body: Buffer.from(
          JSON.stringify({
            recipient: { id: job.peer },
            messaging_type: "RESPONSE",
            message: { text: job.text, metadata }
          })
        ),
        contentType: "application/json"
      };
  try {
    const response = await transport.fetchJSON(
      new URL("https://graph.facebook.com/v27.0/" + cfg.account + "/messages"),
      {
        method: "POST",
        signal,
        headers: {
          Authorization: "Bearer " + cfg.token,
          "content-type": contentType,
          "content-length": body.length
        },
        body
      },
      agent
    );
    const result = await response.json();
    if (
      response.ok &&
      result?.recipient_id === job.peer &&
      typeof result.message_id === "string" &&
      result.message_id
    ) {
      job.providerId = result.message_id;
      return "sent";
    }
    if (response.status >= 400 && response.status < 500 && result?.error) return "failed";
  } catch {
    /* The remote side may have accepted the message. Never retry a transmission. */
  }
  return "unknown";
}
module.exports = { recordOutcome, stage, assetFor, validate, status, preview, enqueue, claim, finish, sendPage };
