"use strict";
const mongoose = require("mongoose");
const { Schema } = mongoose;
const user = { type: Schema.Types.ObjectId, required: true, ref: "User" };
const secret = { type: String, select: false };
const ttl = { type: Date, expires: 0 };
const doc = fields => new Schema({ _id: String, ...fields }, { versionKey: false, timestamps: true });
const state = { auto: Boolean, links: Boolean, media: Boolean, stopped: Boolean };
const control = doc({
  ...state,
  revision: Number,
  epoch: Number,
  history: [{ _id: false, actor: user, at: Date, before: state, after: state }]
});
const bot = doc({
  owner: user,
  name: String,
  accountName: String,
  accountType: String,
  hookUpdated: Date,
  hookHint: String,
  account: { type: String, unique: true },
  token: secret,
  hook: secret,
  origin: String,
  active: Boolean,
  groups: Boolean,
  verified: Boolean,
  revision: String,
  mcp: Boolean,
  limit: Number,
  groupRate: Number,
  daily: Number,
  diagnostic: String,
  tested: Date,
  actions: [String],
  privateLink: Boolean,
  language: String,
  quietStart: Number,
  quietEnd: Number,
  fallback: String,
  cpu: Number,
  ram: Number,
  disk: Number,
  ask: Boolean
});
bot.index({ owner: 1, active: 1 });
const target = doc({
  owner: user,
  bot: String,
  kind: String,
  alias: String,
  chat: secret,
  sender: secret,
  chatKey: String,
  senderKey: String,
  state: String,
  revision: String,
  botRevision: String,
  expires: ttl,
  proof: secret,
  proofId: String,
  topics: [String],
  agent: String,
  addon: String,
  addonVersion: String,
  verifiedAt: Date
});
target.index({ bot: 1, chatKey: 1 }, { unique: true });
target.index({ owner: 1, bot: 1, kind: 1, state: 1 });
target.index({ bot: 1, owner: 1 }, { unique: true, partialFilterExpression: { kind: "PRIVATE" } });
target.index({ kind: 1, state: 1, topics: 1 });
const pin = doc({
  owner: user,
  bot: String,
  kind: String,
  alias: String,
  revision: String,
  senderKey: String,
  expires: ttl
});
pin.index({ owner: 1, bot: 1, kind: 1 }, { unique: true });
const inbox = doc({ bot: String, revision: String, body: secret, state: String, expires: ttl });
inbox.index({ state: 1, createdAt: 1 });
const delivery = doc({
  controlEpoch: Number,
  owner: user,
  bot: String,
  botRevision: String,
  target: String,
  targetRevision: String,
  source: String,
  topic: String,
  client: String,
  generation: String,
  application: String,
  policyVersion: Number,
  policyHash: String,
  mode: String,
  decision: String,
  decisionReason: String,
  bodyHash: String,
  replyToMessageRef: String,
  privateReply: Boolean,
  assetRef: String,
  assetAlias: String,
  assetHash: String,
  historyDays: Number,
  limits: { perDay: Number, perMinute: Number },
  buckets: { type: [String], default: undefined },
  monthlyReserved: String,
  responseKey: String,
  hash: String,
  body: secret,
  proof: secret,
  state: String,
  reason: String,
  until: Date,
  receipt: secret,
  photoReceipt: secret,
  photoAcceptedAt: Date,
  decidedAt: Date,
  startedAt: Date,
  finishedAt: Date,
  attempts: { type: Number, default: 0 },
  nextAt: Date,
  expires: ttl,
  shared: String
});
delivery.index({ state: 1, nextAt: 1, until: 1 });
delivery.index({ bot: 1, createdAt: -1 });
delivery.index({ owner: 1, client: 1, createdAt: -1 });
delivery.index({ responseKey: 1 }, { unique: true, sparse: true });
delivery.index({ client: 1, target: 1, state: 1, until: 1 });
const asset = doc({
  owner: user,
  bot: String,
  botRevision: String,
  client: String,
  groupRef: String,
  kind: String,
  generation: String,
  bytes: Number,
  generated: Boolean,
  normalized: Boolean,
  targetRevision: String,
  format: String,
  alias: String,
  body: secret,
  digest: String,
  expires: ttl,
  automatic: Boolean
});
asset.index({ owner: 1, bot: 1, expires: 1 });
const archive = doc({ owner: user, text: secret, expires: ttl });
const meter = doc({ count: Number, expires: ttl, delivery: String });
const model = (name, schema) => mongoose.model("Zalo" + name, schema);
const segment = doc({
  temporary: Boolean,
  collectionRef: String,
  owner: user,
  position: Number,
  body: secret,
  expires: ttl
});
segment.index({ collectionRef: 1, position: 1 }, { unique: true });
module.exports = {
  Segment: model("Segment", segment),
  Control: model("Control", control),
  Bot: model("Bot", bot),
  Target: model("Target", target),
  Pin: model("Pin", pin),
  Inbox: model("Inbox", inbox),
  Delivery: model("Delivery", delivery),
  Meter: model("Meter", meter),
  Asset: model("Asset", asset),
  Archive: model("Archive", archive)
};
