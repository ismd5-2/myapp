"use strict";
const { Schema, model } = require("mongoose");
const options = { versionKey: false };
const owner = { client: String, generation: String, channel: String };
const consent = new Schema(
  {
    _id: String,
    ...owner,
    since: Date,
    enabled: Boolean,
    expires: Date
  },
  options
);
consent.index({ expires: 1 }, { expireAfterSeconds: 0 });
consent.index({ client: 1, generation: 1 });

// One document per inbound message also reserves its only possible reply.
// Never re-lease a claimed send, even if the provider did not return a receipt.
const message = new Schema(
  {
    ...owner,
    contact: String,
    mode: String,
    since: Date,
    messageRef: String,
    source: String,
    sentAt: Date,
    expires: Date,
    body: String,
    target: String,
    acknowledged: Boolean,
    wakeAt: Date,
    attempts: Number,
    requestId: String,
    digest: String,
    reply: String,
    deadline: Date,
    claimedAt: Date,
    state: String
  },
  options
);
message.index({ source: 1 }, { unique: true });
message.index({ messageRef: 1 }, { unique: true });
message.index({ requestId: 1 }, { unique: true, sparse: true });
message.index({ client: 1, generation: 1, _id: 1 });
message.index({ channel: 1, state: 1, deadline: 1 });
message.index({ contact: 1, since: 1 });
message.index({ wakeAt: 1 }, { sparse: true });
message.index({ expires: 1 }, { expireAfterSeconds: 0 });
const nonce = new Schema({ _id: String, expires: Date }, options);
nonce.index({ expires: 1 }, { expireAfterSeconds: 0 });
module.exports = {
  Consent: model("FacebookConsent", consent),
  Message: model("FacebookMessage", message),
  Nonce: model("FacebookNonce", nonce)
};

// Installation-wide channel slots match the unique MCP registration per channel.
const slot = new Schema(
  {
    version: String,
    sealed: { type: String, select: false },
    savedAt: Date,
    verifiedAt: Date,
    lastSeenAt: Date
  },
  { _id: false }
);
const setup = new Schema(
  {
    _id: String,
    owner: String,
    revision: String,
    page: slot,
    personal: slot
  },
  options
);
module.exports.Setup = model("FacebookSetup", setup);
