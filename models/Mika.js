"use strict";
const { Schema, model } = require("mongoose");
const oid = Schema.Types.ObjectId;
const hidden = { type: String, select: false };
function define(name, fields, indexes = []) {
  const schema = new Schema(fields, { timestamps: true, versionKey: false, strict: "throw" });
  for (const [keys, opts] of indexes) schema.index(keys, opts);
  return model("Mika" + name, schema);
}
const binding = {
  owner: { type: oid, required: true },
  device: { type: oid, required: true },
  revision: { type: String, required: true }
};
const ttl = [{ expires: 1 }, { expireAfterSeconds: 0 }];
const Connection = define(
  "Connection",
  {
    ...binding,
    secret: hidden,
    pin: String,
    version: String,
    capabilities: [String],
    mcp: Boolean,
    checked: Date,
    confirmed: Boolean,
    verifiedAt: Date,
    expected: String,
    active: String,
    limitDay: String,
    used: Number,
    disabled: Boolean
  },
  [
    [{ device: 1 }, { unique: true }],
    [{ pin: 1 }, { unique: true }]
  ]
);
const Run = define(
  "Run",
  {
    ...binding,
    uuid: String,
    fingerprint: String,
    request: String,
    source: String,
    template: String,
    expected: String,
    channel: String,
    client: String,
    batch: String,
    parent: String,
    phase: String,
    status: String,
    step: Number,
    stop: Boolean,
    mikaVerified: Boolean,
    interventions: Number,
    waitingSince: Date,
    waitingMs: Number,
    verified: Boolean,
    question: hidden,
    answer: hidden,
    files: hidden,
    conversation: hidden,
    cursor: hidden,
    observed: Date,
    due: Date,
    worker: String,
    version: Number,
    closed: Date,
    expires: Date,
    archived: Boolean,
    control: String,
    reason: String
  },
  [
    [{ owner: 1, device: 1, request: 1 }, { unique: true }],
    [{ uuid: 1 }, { unique: true }],
    [{ closed: 1, due: 1 }, {}],
    [{ owner: 1, device: 1, _id: -1 }, {}],
    ttl
  ]
);
const Schedule = define(
  "Schedule",
  {
    ...binding,
    digest: String,
    adminDevice: oid,
    nonce: String,
    hour: Number,
    enabled: Boolean,
    next: Date,
    until: Date,
    origin: String,
    state: String
  },
  [
    [{ owner: 1, device: 1 }, { unique: true }],
    [{ enabled: 1, next: 1 }, {}]
  ]
);
const Proposal = define(
  "Proposal",
  {
    ...binding,
    client: String,
    generation: String,
    policy: String,
    template: String,
    state: String,
    receipt: String,
    until: Date,
    expires: Date,
    run: String
  },
  [[{ receipt: 1 }, { unique: true }], ttl]
);
const Batch = define(
  "Batch",
  { owner: oid, request: String, targets: [oid], digest: String, admitted: Boolean, expires: Date },
  [[{ owner: 1, request: 1 }, { unique: true }], ttl]
);
module.exports = { Connection, Run, Schedule, Proposal, Batch };
