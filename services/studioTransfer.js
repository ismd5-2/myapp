"use strict";
const crypto = require("node:crypto");
const Transfer = require("../models/StudioTransfer");
const permissions = require("./adminPermissions");
const AppError = require("./appError");

const chunkBytes = 768 * 1024;
const requestBytes = 128 * 1024 * 1024;
const lifespan = 15 * 60 * 1000;
const store = () => Transfer.collection;
const tooLarge = () => new AppError(413, "errors.payload_too_large");
const invalid = () => new AppError(400, "layout.transfer_invalid");

function targetGrant(target) {
  if (["/api/admin/layout/themes/check", "/api/admin/layout/themes/save"].includes(target)) return "layout.write";
  if (target === "/api/admin/layout/components") return "layout.write";
  if (/^\/api\/admin\/layout\/workspaces\/[a-f0-9-]{36}\/save$/.test(target)) return "layout.write";
  const website = /^\/api\/admin\/layout\/(save|preview|format)$/.exec(target);
  if (website) return website[1] === "save" ? "layout.write" : "layout.read";
  const http = /^\/api\/admin\/error-pages\/(?:\d{3}|403-defense)\/(save|preview|import-preview)$/.exec(target);
  if (http) return http[1] === "preview" ? "settings.read" : "settings.write";
  if (target === "/api/admin/document-templates/format") return ["email.read", "settings.read"];
  const document =
    /^\/api\/admin\/document-templates\/(email|http)(?:%3A|:)[a-z_]+\/(save|preview|import-preview|send-test)$/i.exec(
      target
    );
  if (document)
    return (
      (document[1].toLowerCase() === "email" ? "email" : "settings") +
      (document[2].toLowerCase() === "preview" ? ".read" : ".write")
    );
  return null;
}
function authorize(req, target) {
  const grant = targetGrant(target);
  if (!grant) throw invalid();
  if (![grant].flat().some(value => permissions.can(req.user, value)) || !req.authSessionId)
    throw new AppError(403, "errors.forbidden");
}
const owner = req => "session:" + req.user._id + ":" + req.authSessionId;
const active = () => ({ $gt: new Date() });

async function start(req) {
  const { target, bytes } = req.body || {};
  if (typeof target !== "string") throw invalid();
  authorize(req, target);
  if (!Number.isSafeInteger(bytes) || bytes < 1) throw invalid();
  if (bytes > requestBytes) throw tooLarge();
  const transfer = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + lifespan);
  try {
    await store().updateOne(
      { _id: owner(req), expiresAt: { $lte: new Date() } },
      { $set: { transfer, target, bytes, received: 0, expiresAt } },
      { upsert: true }
    );
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "layout.transfer_busy");
    throw error;
  }
  return { transfer, chunkBytes };
}

async function append(req) {
  const { transfer, position, base64 } = req.body || {};
  if (
    typeof transfer !== "string" ||
    !/^[a-f0-9-]{36}$/.test(transfer) ||
    !Number.isSafeInteger(position) ||
    position < 0 ||
    position >= Math.ceil(requestBytes / chunkBytes) ||
    typeof base64 !== "string" ||
    base64.length > (chunkBytes * 4) / 3 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)
  )
    throw invalid();
  const payload = Buffer.from(base64, "base64");
  const id = owner(req);
  await Transfer.db.transaction(async session => {
    const Meta = await store().findOne({ _id: id, transfer, expiresAt: active() }, { session });
    if (!Meta) throw invalid();
    authorize(req, Meta.target);
    const offset = chunkBytes * position;
    if (offset !== Meta.received || payload.length !== Math.min(chunkBytes, Meta.bytes - offset) || !payload.length)
      throw invalid();
    await store().insertOne(
      { _id: transfer + ":" + position, transfer, position, payload, expiresAt: Meta.expiresAt },
      { session }
    );
    await store().updateOne({ _id: id, transfer }, { $inc: { received: payload.length } }, { session });
  });
}

async function cancel(req) {
  if (!req.authSessionId) throw new AppError(403, "errors.forbidden");
  const transfer = req.body?.transfer;
  if (typeof transfer !== "string" || !/^[a-f0-9-]{36}$/.test(transfer)) throw invalid();
  const record = await store().findOneAndDelete({ _id: owner(req), transfer });
  if (record) await store().deleteMany({ transfer, position: { $exists: true } });
}

async function resolve(req, _res, next) {
  const transfer = req.body?.studioTransfer;
  if (transfer === undefined) return next();
  const target = req.originalUrl.split("?")[0];
  if (
    req.method !== "POST" ||
    Object.keys(req.body).length !== 1 ||
    typeof transfer !== "string" ||
    !/^[a-f0-9-]{36}$/.test(transfer)
  )
    throw invalid();
  authorize(req, target);
  const id = owner(req);
  const meta = await store().findOneAndDelete({
    _id: id,
    transfer,
    target,
    expiresAt: active(),
    $expr: { $eq: ["$bytes", "$received"] }
  });
  if (!meta || meta.bytes < 1 || meta.bytes > requestBytes) throw invalid();
  try {
    const result = Buffer.allocUnsafe(meta.bytes);
    let offset = 0;
    for await (const { position, payload } of store().find(
      { transfer, position: { $exists: true } },
      { sort: { position: 1 }, promoteBuffers: true }
    )) {
      if (
        position !== offset / chunkBytes ||
        !payload.length ||
        payload.length !== Math.min(chunkBytes, meta.bytes - offset)
      )
        throw invalid();
      payload.copy(result, offset);
      offset += payload.length;
    }
    if (offset !== result.length) throw invalid();
    try {
      req.body = JSON.parse(result.toString("utf8"));
    } catch {
      throw invalid();
    }
    if (!req.body || Array.isArray(req.body) || typeof req.body !== "object") throw invalid();
  } finally {
    await store().deleteMany({ transfer, position: { $exists: true } });
  }
  return next();
}

module.exports = { start, append, cancel, resolve };
