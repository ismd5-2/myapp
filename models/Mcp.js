"use strict";
const mongoose = require("mongoose");
const { randomInt } = require("node:crypto");
const { Schema } = mongoose;
const id = Schema.Types.ObjectId;
const options = { timestamps: true, versionKey: false };

// Every server switch creates a new generation. A later re-enable never
// restores old grants, authorization codes or in-flight consent requests.
const policy = new Schema(
  {
    _id: String,
    halted: Boolean,
    emergencyEpoch: String,
    operationsRevision: String,
    operations: Boolean,
    actions: Schema.Types.Mixed,
    enabled: { type: Boolean, default: false },
    revision: { type: String, required: true }
  },
  options
);

const grant = new Schema(
  {
    revision: String,
    session: id,
    device: id,
    trustVersion: Number,
    accessHash: String,
    accessUntil: Date,
    refreshHash: String,
    refreshUntil: Date,
    usedRefresh: [String],
    codeHash: String,
    // Only explicitly registered read bundles may have parallel sessions.
    ref: String,
    issuedAt: Date,
    renewedAt: Date,
    lastRequestAt: Date,
    absoluteUntil: Date,
    familyKey: String,
    background: Boolean,
    independent: Boolean
  },
  { _id: false }
);

const client = new Schema(
  {
    _id: String,
    owner: { type: id, required: true, ref: "User" },
    // Reserve legacy slots 0–11 and keep the unique owner/slot index without scanning registrations.
    slot: { type: Number, required: true, min: 0, default: () => randomInt(12, 2 ** 48) },
    name: { type: String, required: true, maxlength: 64 },
    origin: { type: String, required: true },
    redirectUri: { type: String, required: true, maxlength: 512 },
    tool: {
      type: String,
      enum: [
        "task_status",
        "system_health",
        "task_watchlist",
        "system_version",
        "notifyvn_send",
        "chatgpt_exchange",
        "zalo_group_send",
        "telegram_group_send",
        "facebook_messages_list",
        "mika_task_propose",
        "task_retry_request",
        "incident_acknowledge_request",
        "task_reconciliation_request",
        "support_triage_request",
        "cache_refresh_request",
        "webhook_retry_request",
        "job_action_request",
        "backup_create_request",
        "backup_check_request",
        "recovery_drill_request",
        "ssl_renewal_request",
        "ci_retry_request",
        "container_restart_request",
        "maintenance_request",
        "dns_change_request",
        "feature_change_request",
        "release_request",
        "addon_report",
        "bundle"
      ],
      required: true
    },
    tools: { type: [String], default: undefined },
    bindings: { type: Map, of: String, select: false },
    durationHours: Number,
    operationsRevision: String,
    validUntil: Date,
    boundary: String,
    targetRef: String,
    parameters: Schema.Types.Mixed,
    actionRevision: String,
    alertRequests: Boolean,
    extension: { type: Schema.Types.Mixed },
    allowedIps: { type: [String], default: undefined },
    perHour: Number,
    perDay: Number,
    quota: { type: Schema.Types.Mixed, select: false },
    sessions: { type: [grant], default: undefined, select: false },
    taskId: id,
    zalo: { type: Schema.Types.Mixed },
    facebookChannel: { type: String, match: /^(page|personal)(?:-[\w-]{24})?$/ },
    facebookConversations: Boolean,
    facebookRecent: Boolean,
    facebookAck: Boolean,
    facebookNotify: Boolean,
    facebookReply: Boolean,
    facebookFeatures: { type: [String], default: undefined },
    facebookAttachments: Boolean,
    facebookPhotos: Boolean,
    zaloVersion: Number,
    waitTimeoutSeconds: { type: Number, min: 2, max: 300, validate: Number.isInteger },
    downloadBudget: { type: [Schema.Types.Mixed], default: undefined, select: false },
    attachmentBudget: { type: [Schema.Types.Mixed], default: undefined, select: false },
    inboxHeartbeat: { type: Date, select: false },
    inboxIncident: { type: Schema.Types.Mixed, select: false },
    facebookWatchUntil: { type: Schema.Types.Mixed, select: false },
    telegramWatchUntil: { type: Schema.Types.Mixed, select: false },
    facebookAllWait: { type: String, select: false },
    facebookWait: { type: String, select: false },
    facebookStatusRequests: { type: [Date], default: undefined, select: false },
    facebookPrivateWait: { type: String, select: false },
    facebookWaitRequests: { type: [Date], default: undefined, select: false },
    telegramAllWait: { type: String, select: false },
    telegramStatusRequests: { type: [Date], default: undefined, select: false },
    telegramPrivateWait: { type: String, select: false },
    telegramWait: { type: String, select: false },
    telegramWaitRequests: { type: [Date], default: undefined, select: false },
    zaloAllWait: { type: String, select: false },
    zaloWatchUntil: { type: Schema.Types.Mixed, select: false },
    zaloStatusRequests: { type: [Date], default: undefined, select: false },
    zaloPrivateWait: { type: String, select: false },
    zaloWait: { type: String, select: false },
    zaloWaitRequests: { type: [Date], default: undefined, select: false },
    zaloRoutes: { type: [String], default: undefined, select: false },
    telegram: { type: Schema.Types.Mixed },
    telegramVersion: Number,
    telegramRoutes: { type: [String], default: undefined, select: false },
    mikaDevice: { type: id },
    taskIds: { type: [id], default: undefined },
    paused: { type: Boolean, default: false },
    perMinute: { type: Number, min: 1, max: 30, default: 30 },
    lastPreviewAt: { type: Date, select: false },
    binding: { type: String, select: false },
    generation: { type: String, required: true },
    grant: { type: grant, select: false },
    requests: { type: [Date], default: [], select: false },
    lastUsedAt: Date,
    calls: { type: Number, default: 0 }
  },
  options
);
client.index({ owner: 1, slot: 1 }, { unique: true });
client.index(
  { facebookChannel: 1 },
  { unique: true, partialFilterExpression: { facebookChannel: { $type: "string" } } }
);
client.index({ zaloRoutes: 1 }, { unique: true, partialFilterExpression: { "zaloRoutes.0": { $exists: true } } });
client.index(
  { telegramRoutes: 1 },
  { unique: true, partialFilterExpression: { "telegramRoutes.0": { $exists: true } } }
);

client.index({ "grant.accessHash": 1 }, { unique: true, sparse: true });

client.index({ "sessions.accessHash": 1 }, { sparse: true });

// The browser receives only an opaque, single-use request handle. Never
// persist a bearer token, authorization code, verifier or browser cookie.
const flow = new Schema(
  {
    _id: String,
    client: { type: String, required: true, index: true },
    generation: String,
    revision: String,
    state: { type: String, select: false },
    challenge: String,
    codeHash: { type: String, select: false },
    session: id,
    device: id,
    trustVersion: Number,
    independent: Boolean,
    expiresAt: { type: Date, required: true }
  },
  options
);
flow.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
flow.index({ client: 1, codeHash: 1 });
const approval = new Schema(
  {
    _id: String,
    owner: { type: id, required: true },
    client: String,
    generation: String,
    revision: String,
    taskId: id,
    snapshot: String,
    tool: String,
    preview: Schema.Types.Mixed,
    state: {
      type: String,
      enum: ["pending", "declined", "expired", "running", "done", "reviewed", "unknown", "invalid"]
    },
    notified: Boolean,
    expiresAt: Date,
    retainUntil: { type: Date, expires: 0 }
  },
  options
);
approval.index({ owner: 1, createdAt: -1 });
approval.index({ client: 1, generation: 1 }, { unique: true, partialFilterExpression: { state: "pending" } });
const remote = new Schema(
  {
    owner: { type: id, required: true },
    emergencyEpoch: String,
    provider: { type: String, enum: ["docs", "github", "github_review"], required: true },
    operationsRevision: String,
    encrypted: { type: String, select: false },
    binding: { type: String, select: false },
    revision: String,
    lastUsedAt: Date,
    ok: Boolean,
    calls: { type: Number, default: 0 }
  },
  options
);
remote.index({ owner: 1, provider: 1 }, { unique: true });
// One independently revocable background rule per owner and report kind.
// Only typed aggregates and finite status codes survive a run.
const agent = new Schema(
  {
    owner: { type: id, required: true },
    emergencyEpoch: String,
    operationsRevision: String,
    kind: { type: String, required: true },
    started: Date,
    flowVersion: Number,
    config: Schema.Types.Mixed,
    signalState: Schema.Types.Mixed,
    revision: { type: String, required: true },
    enabled: { type: Boolean, default: false },
    device: { type: id, select: false },
    origin: String,
    profile: String,
    profileRevision: Number,
    notify: Boolean,
    lang: String,
    hour: Number,
    interval: Number,
    nextAt: Date,
    lastAt: Date,
    lastManual: Date,
    runRef: { type: String, select: false },
    leaseUntil: Date,
    state: String,
    lastAlert: String,
    history: { type: [Schema.Types.Mixed], default: [] }
  },
  options
);
agent.index({ owner: 1, kind: 1 }, { unique: true });
agent.index({ enabled: 1, nextAt: 1 });
module.exports = {
  Agent: mongoose.model("McpAgent", agent),
  Remote: mongoose.model("McpRemote", remote),
  Approval: mongoose.model("McpApproval", approval),
  Policy: mongoose.model("McpPolicy", policy),
  Client: mongoose.model("McpClient", client),
  Flow: mongoose.model("McpFlow", flow)
};
