"use strict";
const { Client } = require("../../models/Mcp");

const maxBytes = 10 * 1024 * 1024;
const maxBase64 = Math.ceil(maxBytes / 3) * 4;
const windowMs = 30 * 60 * 1000;
const maxTotal = 10 * maxBytes;
const maxAssets = 20;
const metaHeader = "x-mcp-meta";

// Bound raw buffers, base64 copies and image decoders across all channels and URL sources.
let active = 0;
function acquire() {
  if (active >= 2) return null;
  active++;
  return () => {
    active--;
  };
}
function metadata(header) {
  if (typeof header !== "string" || !/^[A-Za-z0-9_-]{1,1800}$/.test(header)) throw Error("invalid_metadata");
  const data = Buffer.from(header, "base64url");
  if (data.toString("base64url") !== header) throw Error("invalid_metadata");
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
}

// Reserve before reading a raw body. Inline and URL callers reserve after
// resolving their source. Concurrent requests across web nodes share this cap.
// Failed uploads consume their reservation until it ages out.
async function reserve(client, bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > maxBytes) return false;
  const recent = {
    $filter: {
      input: { $ifNull: ["$attachmentBudget", []] },
      as: "item",
      cond: { $gt: ["$$item.at", { $subtract: ["$$NOW", windowMs] }] }
    }
  };
  const total = { $sum: { $map: { input: recent, as: "item", in: "$$item.bytes" } } };
  const result = await Client.updateOne(
    {
      _id: client._id,
      generation: client.generation,
      paused: { $ne: true },
      $expr: { $and: [{ $lt: [{ $size: recent }, maxAssets] }, { $lte: [{ $add: [total, bytes] }, maxTotal] }] }
    },
    [{ $set: { attachmentBudget: { $concatArrays: [recent, [{ at: "$$NOW", bytes }]] } } }],
    { updatePipeline: true, timestamps: false }
  );
  return result.matchedCount === 1;
}
module.exports = { maxBytes, maxBase64, metadata, metaHeader, reserve, acquire };
