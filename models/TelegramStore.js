"use strict";
const mongoose = require("mongoose");
const { Schema } = mongoose;
const oid = Schema.Types.ObjectId;
const expires = { type: Date, expires: 0 };
const model = (name, fields, indexes = []) => {
  const schema = new Schema(
    { _id: String, bot: { type: String, required: true, index: true }, ...fields },
    { timestamps: true, versionKey: false }
  );
  for (const index of indexes) schema.index(...index);
  return mongoose.model("TelegramStore" + name, schema);
};
const Session = model("Session", { revision: String, target: String, busyUntil: Date, payload: String, expires });
const Event = model("Event", { kind: String, status: String, ref: String, release: Number, expires }, [
  [{ bot: 1, createdAt: -1 }]
]);
const Message = model(
  "Message",
  {
    kind: String,
    revision: String,
    body: String,
    due: Date,
    state: String,
    attempts: Number,
    expires,
    campaign: String
  },
  [[{ state: 1, due: 1 }]]
);
const Payment = model(
  "Payment",
  {
    intent: String,
    target: String,
    user: oid,
    product: oid,
    amount: Number,
    charge: String,
    sender: String,
    evidence: String,
    state: String,
    reason: String,
    order: oid,
    refundedAt: Date
  },
  [[{ bot: 1, state: 1, createdAt: -1 }]]
);
const Intent = model(
  "Intent",
  {
    user: oid,
    product: oid,
    price: Number,
    productRevision: Number,
    release: Number,
    senderKey: String,
    target: String,
    state: String,
    query: String,
    holdUntil: Date,
    expires,
    terms: String
  },
  [[{ bot: 1, user: 1, product: 1 }]]
);
const Thread = model("Thread", { target: String, ticket: oid, cursor: Date, expires }, [[{ ticket: 1 }]]);
const Watch = model("Watch", { target: String, product: oid, expires });
const Campaign = model("Campaign", { text: String, due: Date, state: String, cursor: String, expires });
module.exports = { Session, Event, Message, Payment, Intent, Thread, Watch, Campaign };
