"use strict";
const { Schema, model } = require("mongoose");
const secret = { type: String, select: false };
const ttl = { type: Date, expires: 0 };
const fields = {
  _id: String,
  owner: Schema.Types.ObjectId,
  client: String,
  generation: String,
  bot: String,
  kind: String,
  target: String,
  revision: String,
  expires: ttl
};
const options = { timestamps: true, versionKey: false };
// The inbox and its optional notification are one durable write. No outbound
// event containing private data is ever published to the general event bus.
const event = new Schema(
  {
    ...fields,
    sourceKey: String,
    position: Number,
    senderRef: String,
    sentAt: Date,
    body: secret,
    readAt: Date,
    acknowledgedAt: Date,
    revokedAt: Date,
    eventId: String,
    eventType: String,
    endpointRevision: String,
    attempts: { type: Number, default: 0 },
    state: String,
    statusCode: Number,
    nextAt: Date
  },
  options
);
event.index({ client: 1, sourceKey: 1 }, { unique: true });
event.index({ client: 1, generation: 1, kind: 1, position: 1 });
event.index({ client: 1, createdAt: -1 });
event.index({ state: 1, nextAt: 1 });
event.index({ client: 1, generation: 1, target: 1 });
// Private conversation handles are separate from account notification targets.
const conversation = new Schema(
  {
    ...fields,
    chat: secret,
    peer: String,
    startedAt: Date,
    // Old, explicitly activated conversations remain usable until expiry.
    agreedAt: Date,
    linkedTarget: String
  },
  options
);
conversation.index({ client: 1, generation: 1, peer: 1 }, { unique: true });
conversation.index({ bot: 1, peer: 1 });
// No raw chat ID or message body. A stop and a claimed notice survive
// OAuth rotation, unlinking and the 30-day conversation TTL.
const privatePreference = new Schema(
  { _id: String, off: Boolean, since: Date, sequence: Number, noticeId: String },
  options
);
const callback = new Schema(
  {
    _id: String,
    owner: Schema.Types.ObjectId,
    revision: String,
    url: secret,
    secret,
    verified: Boolean,
    enabled: Boolean
  },
  options
);
const offset = new Schema({ _id: String, position: Number, expires: ttl }, options);
module.exports = {
  PrivatePreference: model("ZaloPrivatePreference", privatePreference),
  Conversation: model("ZaloConversation", conversation),
  Event: model("ZaloEvent", event),
  Callback: model("ZaloCallback", callback),
  Offset: model("ZaloOffset", offset)
};
