"use strict";
const crypto = require("node:crypto");
const Content = require("../models/EmailBatchContent");
const Outbox = require("../models/EmailOutbox");
const Log = require("../models/EmailLog");
const secret = require("./secretCrypto");
async function remember(id, message) {
  const source = JSON.stringify({ html: String(message.html || ""), text: String(message.text || "") });
  const hash = crypto.createHash("sha256").update(source).digest("hex");
  try {
    await Content.updateOne({ _id: id }, { $setOnInsert: { hash, payload: secret.encrypt(source) } }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  const stored = await Content.findById(id).select("hash").lean();
  if (stored?.hash !== hash) throw new Error("email_batch_content_changed");
}
async function resolve(log) {
  if (!log?.batchId || log.html || log.text) return log;
  const content = await Content.findById(log.batchId).select("+payload").lean();
  if (!content) return { ...log, contentUnavailable: true };
  return { ...log, ...JSON.parse(secret.decrypt(content.payload)) };
}
async function cleanup(before) {
  const rows = await Content.aggregate([
    { $match: { createdAt: { $lt: before } } },
    {
      $lookup: {
        from: Log.collection.name,
        localField: "_id",
        foreignField: "batchId",
        pipeline: [{ $limit: 1 }, { $project: { _id: 1 } }],
        as: "logs"
      }
    },
    {
      $lookup: {
        from: Outbox.collection.name,
        localField: "_id",
        foreignField: "_id",
        pipeline: [{ $limit: 1 }, { $project: { _id: 1 } }],
        as: "parents"
      }
    },
    { $match: { "logs.0": { $exists: false }, "parents.0": { $exists: false } } },
    { $limit: 1000 },
    { $project: { _id: 1 } }
  ]);
  if (!rows.length) return 0;
  const result = await Content.deleteMany({ _id: { $in: rows.map(row => row._id) } });
  return result.deletedCount || 0;
}
module.exports = { remember, resolve, cleanup };
