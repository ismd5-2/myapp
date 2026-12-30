"use strict";
const { Message } = require("../../models/Facebook");
const { hash, kind } = require("./config");
const { live, active, consented } = require("./inbox");
const { wrap, unwrap, id, message } = require("../zaloBot/common");
const media = require("./media");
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
  return receipt(await Message.findOne({ ...live(client), requestId }).lean());
}
function photos(client) {
  return kind(client.facebookChannel) === "page" && client.facebookPhotos === true && client.facebookReply === true;
}
async function stage(client, { replyToMessageRef, base64 }, guard) {
  if (!photos(client)) unavailable();
  const filter = { ...live(client), mode: "page", messageRef: replyToMessageRef, requestId: { $exists: false } };
  const row = await Message.findOne(filter).lean();
  if (!row || !(await consented(row))) unavailable();
  const photo = await media.normalize({ base64 });
  if (!(await guard()) || !(await consented(row))) unavailable();
  const assetRef = id();
  const assetUntil = new Date(Math.min(Date.now() + 1800000, +row.expires));
  if (assetUntil <= new Date()) unavailable();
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
async function preview(client, args) {
  const { replyToMessageRef, text, assetRef } = args;
  await payload(client, args);
  const row = await Message.findOne({
    ...live(client),
    messageRef: replyToMessageRef,
    ...(assetRef && { assetRef, assetUntil: { $gt: new Date() } })
  }).lean();
  if (!row || row.requestId || !(await consented(row))) unavailable();
  return {
    replyToMessageRef,
    ...(text && { text }),
    ...(assetRef && { assetRef }),
    channel: kind(client.facebookChannel),
    expiresAt: (assetRef ? row.assetUntil : row.expires).toISOString(),
    canSend: client.facebookReply === true
  };
}
async function enqueue(client, args, beforeSend) {
  const { replyToMessageRef, assetRef, eventId } = args;
  const requestId = hash(client._id, client.generation, eventId);
  const content = await payload(client, args);
  const digest = hash(requestId, replyToMessageRef, content);
  const filter = { ...live(client), messageRef: replyToMessageRef };
  const row = await Message.findOne(filter).lean();
  if (!client.facebookReply || !row || !(await consented(row)) || !(await beforeSend())) unavailable();
  // A retry may arrive after the worker has already erased the image.
  if (row.requestId) return row.requestId === requestId && row.digest === digest ? receipt(row) : unavailable();
  if (assetRef && (row.assetRef !== assetRef || !row.assetUntil)) unavailable();
  const deadline = new Date(Math.min(Date.now() + 300000, +(assetRef ? row.assetUntil : row.expires)));
  if (deadline <= new Date()) unavailable();
  // Commit the exact staged image and the single response reservation atomically.
  const saved = await Message.findOneAndUpdate(
    {
      ...filter,
      _id: row._id,
      requestId: { $exists: false },
      ...(assetRef && { assetRef, assetUntil: { $gt: new Date() } })
    },
    {
      $set: {
        requestId,
        digest,
        state: "queued",
        deadline,
        ...(!assetRef && { reply: wrap(content.photo ? { ...content, replyToMessageRef } : content) })
      },
      ...(!assetRef && { $unset: { assetRef: 1, assetUntil: 1 } })
    },
    { returnDocument: "after" }
  ).lean();
  const result = saved || (await Message.findOne({ ...filter, requestId, digest }).lean());
  if (!result || result.digest !== digest) unavailable();
  return receipt(result);
}
async function finish(channel, requestId, state) {
  await Message.updateOne(
    { channel, requestId, state: "sending" },
    { $set: { state }, $unset: { reply: 1, target: 1, assetRef: 1, assetUntil: 1 } }
  );
}
async function claim(access, cfg, mode) {
  const now = new Date();
  const row = await Message.findOneAndUpdate(
    { channel: cfg.slot || cfg.channel, state: "queued", deadline: { $gt: now }, ...(mode && { mode }) },
    { $set: { state: "sending", claimedAt: now } },
    { sort: { deadline: 1 }, returnDocument: "after" }
  )
    .select("+reply")
    .lean();
  if (!row) return null;
  const client = await active(access, cfg);
  if (
    !client?.facebookReply ||
    client._id !== row.client ||
    client.generation !== row.generation ||
    !(await consented(row)) ||
    row.deadline <= new Date() ||
    !(await Message.exists({ _id: row._id, state: "sending" }))
  ) {
    await finish(cfg.slot || cfg.channel, row.requestId, "cancelled");
    return null;
  }
  const content = unwrap(row.reply);
  if (
    typeof content !== "string" &&
    (!photos(client) ||
      row.mode !== "page" ||
      !content?.photo ||
      content.replyToMessageRef !== row.messageRef ||
      content.assetRef !== row.assetRef)
  ) {
    await finish(cfg.slot || cfg.channel, row.requestId, "cancelled");
    return null;
  }
  return {
    requestId: row.requestId,
    ...unwrap(row.target),
    ...(typeof content === "string" ? { text: content } : { photo: content.photo }),
    deadline: +row.deadline
  };
}
async function sendPage(cfg, job, agent, signal) {
  if (signal.aborted || job.deadline <= Date.now()) return "expired";
  const { body, contentType } = job.photo
    ? media.multipart(job.peer, job.photo)
    : {
        body: Buffer.from(
          JSON.stringify({ recipient: { id: job.peer }, messaging_type: "RESPONSE", message: { text: job.text } })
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
    if (response.ok && result?.recipient_id === job.peer && typeof result.message_id === "string" && result.message_id)
      return "sent";
    if (response.status >= 400 && response.status < 500 && result?.error) return "failed";
  } catch {
    /* The remote side may have accepted the message. Never retry a transmission. */
  }
  return "unknown";
}
module.exports = { status, stage, preview, enqueue, claim, finish, sendPage };
