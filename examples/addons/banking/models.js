"use strict";
module.exports = host => {
  const { Schema } = host.mongoose;
  const owner = { type: Schema.Types.ObjectId, required: true, index: true };
  const AccountSchema = new Schema(
    {
      owner,
      bank: { type: String, enum: ["tcb", "mb", "vcb"], required: true },
      name: String,
      username: String,
      accountNumber: String,
      password: { type: String, default: "", select: false },
      session: { type: String, default: "", select: false },
      syncCursor: { type: String, default: "", select: false },
      balance: { type: String, default: "0" },
      currency: { type: String, default: "VND" },
      status: { type: String, default: "disconnected" },
      autoRefresh: { type: Boolean, default: false },
      autoSync: { type: Boolean, default: false },
      interval: { type: Number, default: 300 },
      nextRun: { type: Date, default: Date.now },
      leaseUntil: { type: Date, default: () => new Date(0) },
      leaseToken: { type: String, select: false },
      archived: { type: Boolean, default: false },
      lastSyncAt: Date,
      lastError: String
    },
    { timestamps: true }
  );
  AccountSchema.index(
    { owner: 1, bank: 1, accountNumber: 1 },
    { unique: true, partialFilterExpression: { archived: false } }
  );
  const TransactionSchema = new Schema(
    {
      owner,
      account: { type: Schema.Types.ObjectId, required: true, index: true },
      bank: String,
      transactionId: String,
      amount: String,
      direction: String,
      description: String,
      currency: String,
      occurredAt: Date
    },
    { timestamps: true }
  );
  TransactionSchema.index({ account: 1, transactionId: 1 }, { unique: true });
  TransactionSchema.index({ owner: 1, _id: -1 });
  const TransferSchema = new Schema(
    {
      owner,
      account: { type: Schema.Types.ObjectId, required: true, index: true },
      idempotencyKey: { type: String, required: true, unique: true },
      details: {
        bankCode: String,
        accountNumber: String,
        accountName: String,
        amount: String,
        description: String,
        currency: String
      },
      status: {
        type: String,
        enum: ["preparing", "awaiting_otp", "confirming", "confirmed", "failed", "unknown", "cancelled"],
        default: "preparing"
      },
      protocol: { type: String, default: "connector-v1" },
      reconciliation: String,
      reconciliationNote: String,
      reconciledAt: Date,
      reference: String,
      receipt: String,
      lastError: String
    },
    { timestamps: true }
  );
  TransferSchema.index({ owner: 1, _id: -1 });
  const JobSchema = new Schema(
    {
      owner,
      account: { type: Schema.Types.ObjectId, required: true },
      transfer: Schema.Types.ObjectId,
      kind: { type: String, enum: ["login", "transfer"] },
      type: { type: String, default: "otp" },
      prompt: String,
      image: String,
      context: { type: String, select: false },
      state: {
        type: String,
        enum: ["pending", "submitting", "completed", "cancelled", "expired", "unknown"],
        default: "pending"
      },
      expiresAt: Date
    },
    { timestamps: true }
  );
  JobSchema.index({ owner: 1, state: 1, expiresAt: 1 });
  const ProviderSchema = new Schema(
    {
      _id: { type: String, enum: ["tcb", "mb", "vcb"] },
      mode: String,
      publicKey: String,
      enabled: { type: Boolean, default: false }
    },
    { timestamps: true }
  );
  return {
    Account: host.model("Account", AccountSchema),
    Transaction: host.model("Transaction", TransactionSchema),
    Transfer: host.model("Transfer", TransferSchema),
    Job: host.model("Job", JobSchema),
    Provider: host.model("Provider", ProviderSchema)
  };
};
