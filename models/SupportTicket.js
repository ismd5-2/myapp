const mongoose = require("mongoose");
const { Schema } = mongoose;
const id = Schema.Types.ObjectId;

const message = new Schema({
  author: id,
  requestKey: String,
  kind: { type: String, enum: ["requester", "staff", "note"], required: true },
  text: { type: String, required: true, maxlength: 10000 },
  html: { type: String, maxlength: 32768 },
  attachments: [{ type: id }],
  at: { type: Date, required: true }
});
const event = new Schema({
  kind: { type: String, required: true },
  at: { type: Date, required: true },
  assignee: id
});
const history = new Schema(
  { action: String, actor: id, at: Date, status: String, priority: String, assignee: id, related: id },
  { _id: false }
);
const schema = new Schema(
  {
    owner: { type: id, ref: "User" },
    guestEmail: { type: String, select: false },
    guestRequest: { type: id, select: false },
    requestKey: { type: String, select: false },
    language: { type: String, enum: ["vi", "en"], default: "vi" },
    subject: { type: String, required: true, maxlength: 160 },
    category: { type: String, required: true },
    status: { type: String, enum: ["new", "working", "waiting", "resolved", "closed"], default: "new" },
    priority: { type: String, enum: ["low", "normal", "high", "urgent"], default: "normal" },
    assignee: { type: id, ref: "User", default: null },
    mergedInto: { type: id, ref: "SupportTicket" },
    firstReplyAt: Date,
    replyDueAt: Date,
    remindAt: Date,
    escalatedAt: Date,
    resolvedAt: Date,
    autoCloseAt: Date,
    rating: { type: Number, min: 1, max: 5 },
    messages: [message],
    history: [history],
    events: { type: [event], select: false, default: [] }
  },
  { timestamps: true, optimisticConcurrency: true }
);
schema.index({ owner: 1, _id: -1 });
schema.index({ assignee: 1, status: 1, _id: -1 });
schema.index({ status: 1, _id: -1 });
schema.index({ category: 1, _id: -1 });
schema.index({ replyDueAt: 1 }, { sparse: true });
schema.index({ remindAt: 1 }, { sparse: true });
schema.index({ autoCloseAt: 1 }, { sparse: true });
schema.index({ "events.at": 1 }, { sparse: true });
schema.index({ guestRequest: 1 }, { unique: true, sparse: true });
schema.index(
  { owner: 1, requestKey: 1 },
  {
    unique: true,
    partialFilterExpression: { requestKey: { $type: "string" } }
  }
);

module.exports = mongoose.model("SupportTicket", schema);
