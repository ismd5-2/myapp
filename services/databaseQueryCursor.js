"use strict";

const crypto = require("node:crypto");
const { serialize, deserialize } = require("bson");
const AppError = require("./appError");

const PREFIX = "dbq1.";
const TTL_MS = 15 * 60 * 1000;
const MAX_BYTES = 1024;

function cursorKey() {
  const secret = process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) return null;
  return crypto.createHmac("sha256", secret).update("database-query-cursor-v1").digest();
}

function scope(database, collection, match, options, actor, limit) {
  return serialize({
    environment: process.env.APP_URL || "",
    database,
    collection,
    actor: String(actor),
    limit,
    match,
    ...options
  });
}

function issue(anchor, offset, context, key) {
  const payload = serialize({ anchor, offset, until: Date.now() + TTL_MS });
  if (payload.length > MAX_BYTES) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(context);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

function parse(cursor, context, key) {
  try {
    const token = cursor.slice(PREFIX.length);
    if (!key || !/^[A-Za-z0-9_-]+$/.test(token) || token.length > Math.ceil(((MAX_BYTES + 28) * 4) / 3)) {
      throw new Error("Invalid cursor encoding");
    }
    const buffer = Buffer.from(token, "base64url");
    if (buffer.length <= 28 || buffer.toString("base64url") !== token) throw new Error("Invalid cursor encoding");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, buffer.subarray(0, 12));
    decipher.setAAD(context);
    decipher.setAuthTag(buffer.subarray(12, 28));
    const bytes = Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]);
    const payload = deserialize(bytes, { promoteLongs: false, bsonRegExp: true });
    if (
      !Object.hasOwn(payload, "anchor") ||
      !Number.isSafeInteger(payload.offset) ||
      payload.offset < 1 ||
      !Number.isSafeInteger(payload.until) ||
      payload.until < Date.now()
    ) {
      throw new Error("Cursor expired or incomplete");
    }
    return payload;
  } catch {
    throw new AppError(400, "errors.validation");
  }
}

// MongoDB sorts a multikey path by an array element rather than by the
// whole array. Keep offset paging for those paths and for an inconclusive check.
async function supportsSeek(col, filter, sort, signal) {
  const paths = new Set();
  for (const field of Object.keys(sort)) {
    if (field === "_id") continue;
    const pieces = field.split(".");
    for (let i = 1; i <= pieces.length; i++) paths.add(pieces.slice(0, i).join("."));
  }
  if (!paths.size) return true;
  const alternatives = [...paths].map(name => ({ [name]: { $type: "array" } }));
  try {
    const first = await col.findOne(
      { $and: [filter, { $or: alternatives }] },
      { projection: { _id: 1 }, maxTimeMS: 350, signal }
    );
    return !first;
  } catch (error) {
    if (error.code === 50 && !signal?.aborted) return false;
    throw error;
  }
}

// A projected result may omit every sort field. Read a transient tuple from
// MongoDB, remove it before rendering, and bind its encrypted cursor to the
// original projection. No additional path is exposed to the caller.
function keyReader({ sort, projection }) {
  const names = Object.keys(sort);
  if (names.length === 1) return { projection, anchor: row => row._id };
  if (!projection) {
    const paths = names.map(name => name.split("."));
    return {
      projection,
      anchor: row =>
        paths.map(
          path => path.reduce((node, key) => (node != null && Object.hasOwn(node, key) ? node[key] : null), row) ?? null
        )
    };
  }
  let alias = "__db7";
  const roots = new Set(Object.keys(projection).map(key => key.split(".")[0]));
  while (roots.has(alias)) alias += "_";
  return {
    projection: { ...projection, [alias]: names.map(name => ({ $ifNull: ["$" + name, null] })) },
    anchor(row) {
      const values = row[alias];
      delete row[alias];
      return values;
    }
  };
}

function seekExpression(sort, anchor) {
  const pairs = Object.entries(sort);
  if (pairs.length === 1) {
    return { [sort._id === 1 ? "$gt" : "$lt"]: ["$_id", { $literal: anchor }] };
  }
  if (!Array.isArray(anchor) || pairs.length !== anchor.length) throw new AppError(400, "errors.validation");
  const equal = [];
  const branches = pairs.map(([name, direction], i) => {
    const operands = [{ $ifNull: ["$" + name, null] }, { $literal: anchor[i] }];
    const greater = { [direction === 1 ? "$gt" : "$lt"]: operands };
    const branch = equal.length ? { $and: [...equal, greater] } : greater;
    equal.push({ $eq: operands });
    return branch;
  });
  return { $or: branches };
}

module.exports = { PREFIX, cursorKey, scope, issue, parse, supportsSeek, keyReader, seekExpression };
