"use strict";
const { Message } = require("../../models/Facebook");
const { hash, kind } = require("./config");
const { live, active, consented } = require("./inbox");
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
  return receipt(await Message.findOne({ ...live(client), requestId }).lean());
}
async function preview(client, { replyToMessageRef, text }) {
  const row = await Message.findOne({ ...live(client), messageRef: replyToMessageRef }).lean();
  if (!row || row.requestId || !(await consented(row))) unavailable();
  return {
    replyToMessageRef,
    text,
    channel: kind(client.facebookChannel),
    expiresAt: row.expires.toISOString(),
    canSend: client.facebookReply === true
  };
}
async function enqueue(client, { replyToMessageRef, text, eventId }, beforeSend) {
  const requestId = hash(client._id, client.generation, eventId);
  const digest = hash(requestId, replyToMessageRef, text);
  const filter = { ...live(client), messageRef: replyToMessageRef };
  const row = await Message.findOne(filter).lean();
  if (!client.facebookReply || !row || !(await consented(row)) || !(await beforeSend())) unavailable();
  const deadline = new Date(Math.min(Date.now() + 300000, +row.expires));
  // Both a single atomic reservation per source and the unique event key protect against concurrent calls.
  const saved = await Message.findOneAndUpdate(
    { ...filter, requestId: { $exists: false } },
    { $set: { requestId, digest, reply: wrap(text), state: "queued", deadline } },
    { returnDocument: "after" }
  ).lean();
  const result = saved || (await Message.findOne({ ...filter, requestId, digest }).lean());
  if (!result || result.digest !== digest) unavailable();
  return receipt(result);
}
async function finish(channel, requestId, state) {
  await Message.updateOne(
    { channel, requestId, state: "sending" },
    { $set: { state }, $unset: { reply: 1, target: 1 } }
  );
}
async function claim(access, cfg, mode) {
  const now = new Date();
  const row = await Message.findOneAndUpdate(
    { channel: cfg.slot || cfg.channel, state: "queued", deadline: { $gt: now }, ...(mode && { mode }) },
    { $set: { state: "sending", claimedAt: now } },
    { sort: { deadline: 1 }, returnDocument: "after" }
  ).lean();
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
  return { requestId: row.requestId, ...unwrap(row.target), text: unwrap(row.reply), deadline: +row.deadline };
}
async function sendPage(cfg, job, agent, signal) {
  if (signal.aborted || job.deadline <= Date.now()) return "expired";
  const body = Buffer.from(
    JSON.stringify({ recipient: { id: job.peer }, messaging_type: "RESPONSE", message: { text: job.text } })
  );
  try {
    const response = await transport.fetchJSON(
      new URL("https://graph.facebook.com/v27.0/" + cfg.account + "/messages"),
      {
        method: "POST",
        signal,
        headers: {
          Authorization: "Bearer " + cfg.token,
          "content-type": "application/json",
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
module.exports = { status, preview, enqueue, claim, finish, sendPage };
