"use strict";
const tablePresentation = require("./tablePresentation");
const mongoose = require("mongoose");
const os = require("node:os");
const { EJSON } = require("bson");
const Run = require("../models/KeyRotationRun");
const keys = require("./secretKeyring");
const cipher = require("./secretCrypto");
const providers = require("./credentialProviders");
const permissions = require("./adminPermissions");
const audit = require("./audit");
const lock = require("./operationLock");
const lease = require("./asyncLease");
const logger = require("./logger");
const AppError = require("./appError");
const version = require("../package.json").version;
const scopes = [
  ["users", "settings.f2a.secret"],
  ["users", "settings.f2a.pendingSecret"],
  ["zalobots", "token"],
  ["zalobots", "hook"],
  ["zalotargets", "chat"],
  ["zalotargets", "sender"],
  ["zaloinboxes", "body"],
  ["zalodeliveries", "body"],
  ["zalodeliveries", "proof"],
  ["zalodeliveries", "receipt"],
  ["zalodeliveries", "photoReceipt"],
  ["zaloconversations", "chat"],
  ["zaloevents", "body"],
  ["zalocallbacks", "secret"],
  ["zalocallbacks", "url"],
  ["zaloassets", "body"],
  ["zalosegments", "body"],
  ["zaloarchives", "text"],
  ["telegrambots", "token"],
  ["telegrambots", "hook"],
  ["telegramtargets", "chat"],
  ["telegramtargets", "sender"],
  ["telegraminboxes", "body"],
  ["telegramdeliveries", "body"],
  ["telegramdeliveries", "proof"],
  ["telegramdeliveries", "receipt"],
  ["telegramdeliveries", "photoReceipt"],
  ["telegramsegments", "body"],
  ["channelapirecords", "payload"],
  ["telegramapirecords", "payload"],
  ["facebookmessages", "body"],
  ["facebookmessages", "reply"],
  ["facebookmessages", "target"],
  ["telegramconversations", "chat"],
  ["telegramevents", "body"],
  ["telegramcallbacks", "secret"],
  ["telegramcallbacks", "url"],
  ["telegramassets", "body"],
  ["telegramarchives", "text"],
  ["telegramevents", "replyAddress"],
  ["outboundpolicies", "secretEncrypted"],
  ["webhookendpoints", "secretEncrypted"],
  ["webhookendpoints", "urlEncrypted"],
  ["webhookendpoints", "inboundEncrypted"],
  ["realtimeapps", "secretEncrypted"],
  ["emailoutboxes", "payload"],
  ["emailbatchcontents", "payload"],
  ["loginflows", "verifier"],
  ["pushconfigs", "privateKey"],
  ["notifyvnfcmconfigs", "encrypted"],
  ["apikeys", "fcm.encrypted"],
  ["adminassistantprofiles", "apiKey"],
  ["mcpremotes", "encrypted"],
  ["mcpdeskrecords", "secret"],
  ["mcpchatgpts", "secret"],
  ["adminoperationhosts", "keyEncrypted"],
  ["vpsnodes", "connectionEncrypted"],
  ["vpsnodes", "desiredEncrypted"],
  ["vpsoperations", "profileEncrypted"],
  ["androidautomationtriggers", "secretCipher"],
  ["androidnotifications", "ciphertext"],
  ["configplans", "encrypted"],
  ["configchanges", "encrypted"],
  ["configs", "value", { key: { $in: [...providers.keys] } }],
  ["configs", "value.accessKey", { key: "storage_active_target" }],
  ["configs", "value.secretKey", { key: "storage_active_target" }],
  ["outboundprofiles", "secretEncrypted"],
  ["outboundprofiles", "summaryEncrypted"],
  ["outboundroutes", "secretEncrypted"]
];
let timer,
  pending,
  stopping = false;
function authorize(req, write = false) {
  if (!permissions.can(req?.user, write ? "secrets.write" : "secrets.read"))
    throw new AppError(403, "errors.forbidden");
}
const get = (row, field) => field.split(".").reduce((value, key) => value?.[key], row);
const query = ([, field, extra = {}]) => ({ ...extra, [field]: { $type: "string", $regex: "^v[12]\\." } });
function summary(row) {
  return {
    id: String(row._id),
    host: row.host,
    activeId: row.activeId,
    status: row.status,
    counts: row.counts,
    processed: row.processed,
    changed: row.changed,
    failed: row.failed,
    cancelRequested: row.cancelRequested,
    error: row.error,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}
async function inventory() {
  const state = keys.status(),
    counts = [],
    missing = new Set();
  for (const scope of scopes) {
    const [collection, field] = scope;
    let encrypted = 0,
      needsRotation = 0;
    const target = mongoose.connection.db.collection(collection);
    const last = await target
      .find(query(scope), { projection: { _id: 1 } })
      .sort({ _id: -1 })
      .limit(1)
      .next();
    const cutoff = last ? EJSON.stringify(last._id) : null;
    const cursor = target.find(
      { ...query(scope), ...(last ? { _id: { $lte: last._id } } : { _id: { $exists: false } }) },
      { projection: { _id: 1, [field]: 1 }, batchSize: 5 }
    );
    for await (const row of cursor) {
      const value = get(row, field),
        meta = cipher.inspect(value);
      encrypted++;
      if (meta?.needsRotation) needsRotation++;
      if (meta && !state.keys.some(key => key.id === meta.keyId)) missing.add(meta.keyId);
    }
    counts.push({ collection, field, encrypted, needsRotation, cutoff });
  }
  if (keys.status().fingerprint !== state.fingerprint) throw new AppError(409, "layout.conflict");
  return { counts, missingKeyIds: [...missing] };
}
async function overview(req) {
  authorize(req);
  const redact = purpose => {
    try {
      const result = keys.status(purpose);
      delete result.fingerprint;
      return { ...result, available: true };
    } catch {
      return { purpose, available: false };
    }
  };
  return {
    secrets: redact("secrets"),
    backup: redact("backup"),
    legacySigningKeyRequired: true,
    addonCiphertextCovered: false,
    automaticKeyDeletion: false
  };
}
async function preview(req) {
  authorize(req, true);
  const state = keys.status(),
    found = await inventory();
  if (!state.versioned || found.missingKeyIds.length) throw new AppError(409, "nc.keyring_not_ready");
  const row = await Run.create({
    actor: req.user._id,
    host: os.hostname(),
    version,
    keyFingerprint: state.fingerprint,
    activeId: state.activeId,
    counts: found.counts,
    expiresAt: new Date(Date.now() + 300000),
    purgeAt: new Date(Date.now() + 90 * 86400000)
  });
  return summary(row);
}
async function find(req, value) {
  if (!/^[a-f0-9]{24}$/.test(value || "")) throw new AppError(400, "errors.invalid_id");
  const row = await Run.findOne({ _id: value, actor: req.user._id }).lean();
  if (!row) throw new AppError(404, "errors.not_found");
  return row;
}
async function execute(req, value, input) {
  authorize(req, true);
  const row = await find(req, value);
  if (row.status !== "preview") return summary(row);
  if (
    input?.confirmed !== true ||
    row.expiresAt <= new Date() ||
    row.host !== os.hostname() ||
    row.version !== version ||
    row.keyFingerprint !== keys.status().fingerprint
  )
    throw new AppError(409, "layout.conflict");
  return audit.operation(
    req,
    { action: "keyring.reencrypt", resource: "credential", target: value, metadata: { activeId: row.activeId } },
    async () => {
      const changed = await Run.findOneAndUpdate(
        { _id: value, actor: req.user._id, status: "preview", expiresAt: { $gt: new Date() } },
        { $set: { status: "queued" } },
        { returnDocument: "after" }
      );
      void pump().catch(() => logger.warn("keyring.worker_failed"));
      return summary(changed || (await find(req, value)));
    }
  );
}
async function processRun(row) {
  const guard = lease.monitor(Run, row);
  const filter = () => guard.filter();
  let lastUpdate = 0;
  try {
    await lock.run(
      "key-rotation",
      async capacity => {
        if (row.keyFingerprint !== keys.status().fingerprint || row.version !== version)
          throw new Error("keyring_changed");
        for (let index = row.cursor?.scope || 0; index < scopes.length; index++) {
          const scope = scopes[index],
            [collection, field] = scope;
          const target = mongoose.connection.db.collection(collection);
          const approved = row.counts[index]?.cutoff;
          if (!approved) continue;
          const after = index === row.cursor?.scope && row.cursor?.id ? EJSON.parse(row.cursor.id) : null;
          const cursor = target
            .find(
              { ...query(scope), _id: { $lte: EJSON.parse(approved), ...(after ? { $gt: after } : {}) } },
              { projection: { _id: 1, [field]: 1 }, batchSize: 5 }
            )
            .sort({ _id: 1 });
          for await (const current of cursor) {
            guard.assert();
            capacity.assert();
            if (stopping) {
              await Run.updateOne(filter(), { $set: { status: "queued" }, $unset: { leaseUntil: 1 } });
              return;
            }
            if (keys.status().fingerprint !== row.keyFingerprint) throw new Error("keyring_changed");
            const fresh = await Run.findOne(filter()).select("cancelRequested").lean();
            if (!fresh) throw new Error("keyring_lease_lost");
            if (fresh.cancelRequested) {
              await Run.updateOne(filter(), { $set: { status: "cancelled" }, $unset: { leaseUntil: 1 } });
              return;
            }
            const old = get(current, field),
              meta = cipher.inspect(old);
            let changed = 0,
              failed = 0;
            if (meta?.needsRotation) {
              try {
                const replacement = cipher.encrypt(cipher.decrypt(old));
                guard.assert();
                capacity.assert();
                const result = await target.updateOne(
                  { _id: current._id, [field]: old },
                  { $set: { [field]: replacement } }
                );
                if (result.modifiedCount === 1) changed = 1;
                // Concurrent credential edits are retained, never overwritten.
              } catch {
                failed = 1;
              }
            }
            await Run.updateOne(filter(), {
              $set: { cursor: { scope: index, id: EJSON.stringify(current._id) } },
              $inc: { processed: 1, changed, failed }
            });
            row.changed += changed;
            row.failed += failed;
            if (Date.now() - lastUpdate > 1000) {
              lastUpdate = Date.now();
              notify(row._id, { processed: row.processed + 1, changed: row.changed, failed: row.failed });
            }
            if (++row.processed % 10 === 0) await new Promise(resolve => setTimeout(resolve, 5));
          }
          await Run.updateOne(filter(), { $set: { cursor: { scope: index + 1, id: "" } } });
        }
        const fresh = await Run.findOne(filter()).lean();
        if (fresh)
          await Run.updateOne(filter(), {
            $set: { status: fresh.failed ? "partial" : "completed" },
            $unset: { leaseUntil: 1 }
          });
      },
      { key: "secret-rotation" }
    );
  } catch (error) {
    await Run.updateOne(filter(), {
      $set: {
        status: error.statusCode === 409 ? "queued" : "partial",
        error: ["keyring_changed", "keyring_lease_lost"].includes(error.message)
          ? error.message
          : "keyring_worker_failed"
      },
      $unset: { leaseUntil: 1 }
    }).catch(() => {});
  } finally {
    await guard.close();
    try {
      await require("./config").refresh();
      require("./config").notifyCredentials([...providers.keys, "storage_active_target"]);
    } catch {
      logger.warn("keyring.cache_refresh_failed");
    }
    notify(row._id);
  }
}
function notify(id, progress) {
  require("./realtime").emitLocalPermission("secrets.read", "admin:keyring", {
    id: String(id),
    ...(progress ? { progress } : {})
  });
}
async function pump() {
  if (stopping || pending || mongoose.connection.readyState !== 1) return;
  pending = (async () => {
    if (await require("./recoveryDispatch").held()) return;
    const row = await Run.findOneAndUpdate(
      { host: os.hostname(), version, $or: [{ status: "queued" }, { status: "running", ...lease.expired() }] },
      { $set: { status: "running", ...lease.identity() } },
      { returnDocument: "after", sort: { _id: 1 } }
    ).lean();
    if (row) {
      notify(row._id);
      await processRun(row);
    }
  })();
  try {
    await pending;
  } finally {
    pending = null;
  }
}
async function list(req, query = {}) {
  authorize(req);
  if (query.cursor && !/^[a-f0-9]{24}$/.test(query.cursor)) throw new AppError(400, "errors.invalid_id");
  const filter = {
    actor: req.user._id,
    ...(query.cursor ? { _id: { $lt: new mongoose.Types.ObjectId(query.cursor) } } : {})
  };
  const search = tablePresentation.pattern(query.q);
  if (search) filter.$or = ["activeId", "host", "status"].map(field => ({ [field]: search }));
  const limit = require("./validation").integer(query.limit, { min: 1, max: 100, fallback: 10 });
  return tablePresentation.mongoPage(Run, filter, query, { limit, serialize: summary });
}
async function cancel(req, value) {
  authorize(req, true);
  const row = await find(req, value);
  await audit.operation(req, { action: "keyring.cancel", resource: "credential", target: value }, async () => {
    if (["preview", "queued"].includes(row.status))
      await Run.updateOne({ _id: value, actor: req.user._id, status: row.status }, { $set: { status: "cancelled" } });
    else if (row.status === "running")
      await Run.updateOne({ _id: value, actor: req.user._id, status: "running" }, { $set: { cancelRequested: true } });
  });
  notify(value);
  return summary(await find(req, value));
}
function start() {
  stopping = false;
  if (!timer) {
    timer = setInterval(() => void pump().catch(() => logger.warn("keyring.worker_failed")), 5000);
    timer.unref();
    void pump().catch(() => {});
  }
}
async function stop() {
  stopping = true;
  clearInterval(timer);
  timer = null;
  await pending;
}
module.exports = { overview, preview, execute, list, cancel, inventory, pump, start, stop };
