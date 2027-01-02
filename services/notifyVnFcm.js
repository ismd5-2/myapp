"use strict";
const { createHash, randomUUID, randomBytes } = require("node:crypto");
const { z } = require("zod");
const { Config, Log } = require("../models/NotifyVnFcm");
const ApiKey = require("../models/ApiKey");
const crypto = require("./secretCrypto");
const firebase = require("./firebaseMessaging");
const permissions = require("./adminPermissions");
const table = require("./tablePresentation");
const AppError = require("./appError");
const logger = require("./logger");

const id = "notifyvn";
const hash = value => createHash("sha256").update(value).digest("hex");
const conflict = () => new AppError(409, "fcm.conflict");
const invalid = () => new AppError(400, "errors.validation");
const canWrite = req => permissions.can(req.user, "secrets.write");
const active = () => ({
  active: true,
  scopes: "notifyvn.read",
  $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }]
});
const project = c => ({ "fcm.appId": c.appId, "fcm.projectId": c.projectId });
const linked = c => ({ ...active(), ...project(c), "fcm.blocked": false, "fcm.encrypted": { $type: "string" } });
const changed = () => require("./realtime").emitLocalPermission("secrets.read", "fcm:changed", {});
const keyLabel = row => row.name + " · " + String(row._id).slice(-8);
function decode(row) {
  try {
    return JSON.parse(crypto.decrypt(row.encrypted));
  } catch {
    throw new AppError(503, "fcm.decrypt");
  }
}
async function record(c, action, reason, row) {
  await Log.create({
    projectId: c.projectId,
    action,
    ok: reason === "accepted",
    reason,
    device: row ? keyLabel(row) : ""
  });
  changed();
}
async function settings(req) {
  const c = await Config.findById(id).lean();
  return {
    enabled: !!c?.enabled,
    configured: !!c?.projectId,
    revision: c?.revision || "new",
    projectId: c?.projectId || "",
    checkedAt: c?.checkedAt || null,
    checkedOk: c?.checkedOk === true,
    canWrite: canWrite(req),
    devices: c ? await ApiKey.countDocuments(linked(c)) : 0
  };
}
async function list(req, devices) {
  const q = req.query;
  const term = table.pattern(q.q);
  const filter = devices ? { ...active(), "fcm.registeredAt": { $exists: true } } : {};
  if (term) {
    if (devices) filter.$and = [{ $or: [{ name: term }, { "fcm.projectId": term }] }];
    else filter.$or = [{ projectId: term }, { device: term }, { action: term }, { reason: term }];
  }
  if (q.cursor !== undefined) {
    if (typeof q.cursor !== "string" || !/^[a-f0-9]{24}$/.test(q.cursor)) throw invalid();
    filter._id = { $lt: q.cursor };
  }
  const limit = Number(q.limit || 50);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid();
  return table.mongoPage(devices ? ApiKey : Log, filter, q, {
    limit,
    select: devices ? "name lastUsedAt +fcm" : "action device projectId at ok reason",
    serialize: row =>
      devices
        ? {
            id: String(row._id),
            label: keyLabel(row),
            projectId: row.fcm.projectId,
            registeredAt: row.fcm.registeredAt,
            lastUsedAt: row.lastUsedAt,
            blocked: !!row.fcm.blocked,
            connected: !!row.fcm.encrypted
          }
        : row
  });
}

async function change(req, action) {
  if (!canWrite(req)) throw new AppError(403, "errors.forbidden");
  const body = req.body;
  if (!req.is("application/json") || typeof body?.revision !== "string") throw invalid();
  const c = await Config.findById(id).select("+encrypted").lean();
  if ((c?.revision || "new") !== body.revision) throw conflict();
  const revision = randomUUID();
  const match = { _id: id, revision: body.revision };
  if (action === "configure") {
    const config = firebase.credentials(body.android, body.account);
    const { projectId, appId } = config.client;
    let encrypted;
    try {
      encrypted = crypto.encrypt(JSON.stringify(config));
    } catch {
      throw new AppError(503, "fcm.decrypt");
    }
    try {
      const result = await Config.updateOne(
        match,
        { $set: { revision, projectId, appId, encrypted, enabled: false, checkedOk: false, checkedAt: null } },
        { upsert: !c }
      );
      if (!result.matchedCount && !result.upsertedCount) throw conflict();
    } catch (error) {
      if (error.code === 11000) throw conflict();
      throw error;
    }
  } else {
    if (!c) throw conflict();
    if (action === "toggle") {
      if (typeof body.enabled !== "boolean") throw invalid();
      if (body.enabled && !c.checkedOk) throw new AppError(409, "fcm.checkFirst");
      if (!(await Config.updateOne(match, { $set: { enabled: body.enabled, revision } })).matchedCount)
        throw conflict();
    } else if (action === "check") {
      let reason;
      try {
        reason = await firebase.send(decode(c), c.revision);
      } catch {
        reason = "decrypt";
      }
      const result = await Config.updateOne(match, {
        $set: { checkedOk: reason === "accepted", checkedAt: new Date(), revision }
      });
      if (!result.matchedCount) throw conflict();
      await record(c, action, reason);
      if (reason !== "accepted") throw new AppError(502, "fcm." + reason);
    } else {
      const device = req.params.id;
      if (!/^[a-f0-9]{24}$/.test(device)) throw invalid();
      const query = { ...active(), _id: device, "fcm.registeredAt": { $exists: true } };
      if (action === "test") {
        if (!c.enabled) throw new AppError(409, "fcm.offError");
        const row = await ApiKey.findOneAndUpdate(
          { ...query, ...linked(c) },
          {
            $set: {
              "fcm.testId": randomBytes(12).toString("hex"),
              "fcm.testAt": new Date()
            }
          },
          { returnDocument: "after", timestamps: false }
        )
          .select("name +fcm")
          .lean();
        if (!row) throw conflict();
        const reason = await deliver(c, row, "test");
        if (reason !== "accepted") {
          await ApiKey.updateOne(
            { _id: device, "fcm.testId": row.fcm.testId },
            { $unset: { "fcm.testId": 1, "fcm.testAt": 1 } },
            { timestamps: false }
          );
          throw new AppError(502, "fcm." + reason);
        }
      } else {
        if (typeof body.blocked !== "boolean") throw invalid();
        if (
          !(
            await ApiKey.updateOne(
              query,
              { $set: { "fcm.blocked": body.blocked }, $unset: { "fcm.testId": 1, "fcm.testAt": 1 } },
              { timestamps: false }
            )
          ).matchedCount
        )
          throw conflict();
      }
    }
  }
  await require("./audit").record(
    { id: randomUUID(), user: { _id: req.user._id } },
    {
      action: "fcm." + action,
      resource: "fcm",
      target: req.params.id || id,
      metadata: {
        ...(action === "toggle" ? { enabled: body.enabled } : {}),
        ...(action === "block" ? { blocked: body.blocked } : {})
      }
    }
  );
  changed();
  return settings(req);
}

function owner(req) {
  const value = req.get("X-Tool-Key") || req.get("X-API-Key");
  if (!value) throw invalid();
  return { ...active(), _id: req.apiKeyId, user: req.user._id, keyHash: hash(value) };
}
function binding(req) {
  const value = req.get("X-NotifyVN-Binding");
  if (!value || !/^[a-f0-9-]{36}$/.test(value)) throw invalid();
  return hash(value);
}
async function client(req) {
  const [config, row] = await Promise.all([
    Config.findById(id).select("+encrypted").lean(),
    ApiKey.findOne(owner(req)).select("+fcm").lean()
  ]);
  if (!row) throw conflict();
  if (row.fcm?.blocked) return { enabled: false, blocked: true };
  if (!config?.enabled) return { enabled: false };
  return { enabled: true, client: decode(config).client };
}
const input = z.strictObject({ projectId: z.string().max(30), token: z.string().regex(/^[\w:.-]{20,4096}$/) });
async function register(req) {
  const parsed = input.safeParse(req.body);
  if (!parsed.success || !req.is("application/json")) throw invalid();
  const { projectId, token } = parsed.data;
  const c = await Config.findOne({ _id: id, enabled: true, projectId }).lean();
  if (!c) throw conflict();
  const bindingHash = binding(req);
  const tokenHash = hash(token);
  const filter = { ...owner(req), "fcm.blocked": { $ne: true } };
  const row = await ApiKey.findOne(filter).select("+fcm").lean();
  if (!row) throw conflict();
  if (row.fcm?.tokenHash === tokenHash && row.fcm.bindingHash === bindingHash && row.fcm.appId === c.appId)
    return { registered: true };
  const fcm = {
    projectId,
    appId: c.appId,
    bindingHash,
    tokenHash,
    encrypted: crypto.encrypt(token),
    registeredAt: new Date(),
    blocked: false
  };
  try {
    if (!(await ApiKey.updateOne(filter, { $set: { fcm } }, { timestamps: false })).matchedCount) throw conflict();
  } catch (error) {
    if (error.code === 11000) throw conflict();
    throw error;
  }
  changed();
  return { registered: true };
}
async function remove(req) {
  const result = await ApiKey.updateOne(
    { ...owner(req), "fcm.bindingHash": binding(req) },
    {
      $unset: {
        "fcm.encrypted": 1,
        "fcm.tokenHash": 1,
        "fcm.testAt": 1,
        "fcm.testId": 1,
        "fcm.bindingHash": 1
      }
    },
    { timestamps: false }
  );
  if (result.matchedCount) changed();
  return { removed: true };
}
async function snapshot(req) {
  const c = await Config.findOne({ _id: id, enabled: true }).lean();
  if (!c) throw conflict();
  const row = await ApiKey.findOne({ ...owner(req), ...linked(c), "fcm.bindingHash": binding(req) })
    .select("+fcm")
    .lean();
  if (!row) throw conflict();
  const feed = require("./notifyVn");
  const result = await feed.snapshot(req.user, req.lang, feed.resumeHeader(req));
  const { testId, testAt } = row.fcm;
  if (testId && testAt && +testAt >= result.now - 300000)
    result.items.push({
      ...(result.cursor ? { test: true } : {}),
      id: testId,
      at: +testAt,
      title: "Firebase",
      message: require("./i18n").translate(req.lang, "fcm.testText")
    });
  return result;
}

async function deliver(c, row, action) {
  let reason;
  try {
    const config = decode(c);
    const value = crypto.decrypt(row.fcm.encrypted);
    reason = await firebase.send(config, c.revision, value);
  } catch {
    reason = "decrypt";
  }
  if (reason === "unregistered")
    await ApiKey.updateOne(
      { _id: row._id, "fcm.tokenHash": row.fcm.tokenHash },
      { $unset: { "fcm.encrypted": 1, "fcm.tokenHash": 1 } },
      { timestamps: false }
    );
  await record(c, action, reason, row);
  return reason;
}

// Coalesce concurrent writes for each account. Failures never stop the inbox or SSE.
const pending = new Map();
function signal(user) {
  const key = String(user);
  if (pending.has(key)) {
    pending.set(key, true);
    return;
  }
  pending.set(key, false);
  async function flush() {
    do {
      pending.set(key, false);
      const c = await Config.findOne({ _id: id, enabled: true }).select("+encrypted").lean();
      if (!c) return;
      const cursor = ApiKey.find({ ...linked(c), user })
        .select("name +fcm")
        .lean()
        .cursor();
      await cursor.eachAsync(row => deliver(c, row, "sync"), { parallel: 3 });
    } while (pending.get(key));
  }
  flush()
    .catch(() => logger.warn("notifyvn.fcm_failed", {}))
    .finally(() => pending.delete(key));
}
module.exports = { settings, list, change, client, register, remove, snapshot, signal };
