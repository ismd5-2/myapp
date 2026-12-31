"use strict";
const { randomUUID } = require("node:crypto");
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

function windowFor(field) {
  const recent = {
    $filter: {
      input: { $ifNull: ["$" + field, []] },
      as: "item",
      cond: { $gt: ["$$item.at", { $subtract: ["$$NOW", windowMs] }] }
    }
  };
  const total = { $sum: { $map: { input: recent, as: "item", in: "$$item.bytes" } } };
  return { recent, total };
}

// Reserve before reading a raw body. Inline and URL callers reserve after
// resolving their source. Failed uploads consume their reservation until it ages out.
async function reserve(client, bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > maxBytes) return false;
  const { recent, total } = windowFor("attachmentBudget");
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

// Reserve the remaining allowance (up to one file) before opening any provider
// connection. A unique ticket lets concurrent requests settle independently.
async function claimDownload(client) {
  const { recent, total } = windowFor("downloadBudget");
  const ticket = randomUUID();
  const where = { _id: client._id, generation: client.generation, paused: { $ne: true } };
  const bytes = { $min: [maxBytes, { $subtract: [maxTotal, total] }] };
  const row = await Client.findOneAndUpdate(
    {
      ...where,
      $expr: { $and: [{ $lt: [{ $size: recent }, maxAssets] }, { $lt: [total, maxTotal] }] }
    },
    [{ $set: { downloadBudget: { $concatArrays: [recent, [{ ticket, at: "$$NOW", bytes }]] } } }],
    { updatePipeline: true, timestamps: false, returnDocument: "after" }
  )
    .select("+downloadBudget")
    .lean();
  if (!row) return null;
  const capacity = row.downloadBudget.at(-1).bytes;
  return async length => {
    if (!(length > 0 && length <= capacity)) return false;
    const result = await Client.updateOne(
      { ...where, "downloadBudget.ticket": ticket },
      { $set: { "downloadBudget.$.bytes": length } },
      { timestamps: false }
    );
    return result.matchedCount === 1;
  };
}
module.exports = { claimDownload, maxBytes, maxBase64, metadata, metaHeader, reserve, acquire };
