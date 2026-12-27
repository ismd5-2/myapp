"use strict";
const { Message } = require("../../models/Facebook");
const { config, receiver } = require("./config");
const { active, consented } = require("./inbox");
const { at, packet, outcome } = require("../mcp/chatWebhook");
const transport = require("../egress/transport");

// Wakeups are retriable notifications, separate from the non-retriable reply.
async function dispatch(access, lease) {
  const now = new Date();
  const row = await Message.findOneAndUpdate(
    { wakeAt: { $lte: now }, acknowledged: false, expires: { $gt: now } },
    { $set: { wakeAt: new Date(+now + 60000) }, $inc: { attempts: 1 } },
    { sort: { wakeAt: 1 }, returnDocument: "after" }
  ).lean();
  if (!row) return;
  const match = { _id: row._id, attempts: row.attempts, acknowledged: false };
  const cfg = config(row.channel);
  let result = { cancelled: true };
  if (cfg && row.attempts <= at.length) {
    try {
      const signal = AbortSignal.any([lease.signal, AbortSignal.timeout(5000)]);
      const agent =
        (await transport.agent("webhook", true, signal)) || transport.agentFor(true, [null], "webhook", signal);
      const client = await active(access, cfg);
      const hook = client?.facebookNotify && receiver(client.redirectUri);
      if (
        hook &&
        client._id === row.client &&
        client.generation === row.generation &&
        (await consented(row)) &&
        (await Message.exists({ ...match, expires: { $gt: new Date() } }))
      ) {
        const event = {
          eventId: row.messageRef,
          eventType: "facebook." + row.channel + ".message.received",
          occurredAt: row.sentAt.toISOString(),
          messageRef: row.messageRef
        };
        lease.assertLease();
        const response = await transport.fetchJSON(
          hook.url,
          { method: "POST", signal, ...packet(event, hook.key) },
          agent
        );
        result = { status: response.status, retryAfter: response.headers?.get("retry-after") };
      }
    } catch {
      result = { status: 0 };
    }
  }
  const { nextAt } = outcome({ createdAt: row.sentAt, attempts: row.attempts }, result);
  await Message.updateOne(
    match,
    nextAt && nextAt < row.expires ? { $set: { wakeAt: nextAt } } : { $unset: { wakeAt: 1 } }
  );
}
module.exports = { dispatch };
