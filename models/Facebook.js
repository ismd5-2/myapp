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
    human: Boolean,
    conversationRef: String,
    lastAt: Date,
    firstAt: Date,
    firstReplyAt: Date,
    latest: String,
    epoch: Number,
    group: Boolean,
    typingUntil: Date,
    readThrough: Date,
    deliveredThrough: Date,
    answeredThrough: Date,
    pageStaffAt: Date,
    pageControlAt: Date,
    pageOutgoingAt: Date,
    pageSeen: String,
    pageRead: String,
    pageReadRef: String,
    pageSyncedAt: Date,
    pagePartial: Boolean,
    preference: String,
    expires: Date
  },
  options
);
consent.index({ expires: 1 }, { expireAfterSeconds: 0 });
consent.index({ client: 1, generation: 1 });
consent.index({ client: 1, generation: 1, channel: 1, lastAt: -1, _id: -1 });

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
    revision: { type: Number, default: 1 },
    editedAt: Date,
    editNumber: Number,
    recovered: Boolean,
    historyLimit: Number,
    receivedAt: Date,
    group: Boolean,
    authorRef: String,
    quote: String,
    quotePresent: Boolean,
    intent: String,
    language: String,
    redactionReason: String,
    attachments: [{ _id: false, attachmentRef: String, type: String, bytes: Number }],
    media: String,
    replySource: String,
    replyTarget: String,
    replyContent: String,
    epoch: Number,
    policyRevision: String,
    approved: Boolean,
    replyAt: Date,
    readAt: Date,
    deliveredAt: Date,
    playedAt: Date,
    providerAt: Date,
    removed: Boolean,
    body: String,
    attachmentRefs: { type: [String], default: undefined },
    target: String,
    acknowledged: Boolean,
    wakeAt: Date,
    attempts: Number,
    requestId: String,
    digest: String,
    answerSource: String,
    reply: { type: String, select: false },
    assetRef: String,
    assetUntil: Date,
    deadline: Date,
    claimedAt: Date,
    state: String
  },
  options
);
message.index({ client: 1, generation: 1, contact: 1, sentAt: -1 });
message.index({ replySource: 1 }, { sparse: true });
message.index({ source: 1 }, { unique: true });
message.index({ messageRef: 1 }, { unique: true });
message.index({ requestId: 1 }, { unique: true, sparse: true });
message.index({ client: 1, generation: 1, _id: 1 });
message.index({ channel: 1, state: 1, deadline: 1 });
message.index({ contact: 1, since: 1 });
message.index({ attachmentRefs: 1 }, { sparse: true });
message.index({ assetUntil: 1 }, { sparse: true });
message.index({ wakeAt: 1 }, { sparse: true });
message.index({ expires: 1 }, { expireAfterSeconds: 0 });
const nonce = new Schema({ _id: String, expires: Date }, options);
nonce.index({ expires: 1 }, { expireAfterSeconds: 0 });
module.exports = {
  Consent: model("FacebookConsent", consent),
  Message: model("FacebookMessage", message),
  Nonce: model("FacebookNonce", nonce)
};

// Legacy keys remain valid. Each additional slot owns a distinct registration and worker lease.
const properties = {
  version: String,
  savedAt: Date,
  verifiedAt: Date,
  lastSeenAt: Date,
  run: String,
  state: String,
  lease: String,
  until: Date,
  checkedAt: Date,
  connectionIssue: String,
  goDiagnostic: new Schema({ phase: String, code: String }, { _id: false }),
  monitor: Boolean,
  sessionCheckedAt: Date,
  sessionNextAt: Date,
  sessionIssue: String,
  sessionTicket: String,
  sessionAlert: String,
  probe: Boolean
};
const slot = new Schema({ ...properties, sealed: { type: String, select: false } }, { _id: false });
const extraSlot = new Schema({ ...properties, sealed: String }, { _id: false });
const setup = new Schema(
  {
    _id: String,
    owner: String,
    revision: String,
    page: slot,
    personal: slot,
    extra: { type: Map, of: extraSlot, select: false }
  },
  options
);
module.exports.Setup = model("FacebookSetup", setup);

// Managed bridge commands. OAuth may request only the separately granted recent chat list.
const operation = new Schema(
  {
    _id: String,
    owner: String,
    slot: String,
    version: String,
    lease: String,
    ticket: String,
    phase: String,
    sealed: { type: String, select: false },
    expires: Date
  },
  options
);
operation.index({ expires: 1 }, { expireAfterSeconds: 0 });
module.exports.Operation = model("FacebookOperation", operation);

// Independent of the OAuth grant. Store only a keyed digest for explicit opt-outs.
module.exports.Preference = model(
  "FacebookPreference",
  new Schema({ _id: String, since: Date, off: Boolean }, options)
);
const event = new Schema(
  {
    ...owner,
    contact: String,
    source: String,
    messageRef: String,
    kind: String,
    revision: Number,
    at: Date,
    expires: Date,
    group: Boolean,
    detail: String
  },
  options
);
event.index({ expires: 1 }, { expireAfterSeconds: 0 });
event.index({ client: 1, generation: 1, _id: 1 });
module.exports.Event = model("FacebookEvent", event);
const work = new Schema(
  {
    _id: String,
    ...owner,
    slot: String,
    version: String,
    owner: String,
    contact: String,
    kind: String,
    messageRef: String,
    requestId: String,
    revision: Number,
    draftKey: String,
    stage: String,
    created: Date,
    due: Date,
    expires: Date,
    sealed: { type: String, select: false }
  },
  options
);
work.index({ expires: 1 }, { expireAfterSeconds: 0 });
work.index({ draftKey: 1 }, { unique: true, sparse: true });
work.index({ channel: 1, stage: 1, due: 1 });
work.index({ client: 1, generation: 1, kind: 1 });
module.exports.Work = model("FacebookWork", work);
const agent = new Schema(
  {
    _id: String,
    owner: String,
    revision: String,
    sealed: { type: String, select: false },
    metric: Schema.Types.Mixed,
    last: Date,
    expires: Date
  },
  options
);
agent.index({ expires: 1 }, { expireAfterSeconds: 0 });
module.exports.Agent = model("FacebookAgent", agent);

const segment = new Schema(
  {
    _id: String,
    owner: String,
    collectionRef: String,
    position: Number,
    body: { type: String, select: false },
    expires: Date
  },
  options
);
segment.index({ collectionRef: 1, position: 1 }, { unique: true });
segment.index({ expires: 1 }, { expireAfterSeconds: 0 });
module.exports.Segment = model("FacebookSegment", segment);
