const mongoose = require("mongoose");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const readline = require("readline");
const { EJSON } = require("bson");
const backup = require("./backup");
const config = require("./config");
const operationLock = require("./operationLock");
const AppError = require("./appError");
const secretCrypto = require("./secretCrypto");
const credentialProviders = require("./credentialProviders");

// Only aggregate counts leave the isolated database; plaintext never enters logs or reports.
function checkSecrets(doc, counters, collection = "") {
  const ciphertext = /^v(?:1\.|2\.[A-Za-z0-9_-]{1,40}\.)[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{2,}$/;
  const required = [
    ...(collection === "users" ? [doc.settings?.f2a?.secret, doc.settings?.f2a?.pendingSecret] : []),
    ...(collection === "webhookendpoints" ? [doc.secretEncrypted] : []),
    ...(collection === "emailoutboxes" ? [doc.payload] : []),
    ...(collection === "loginflows" ? [doc.verifier] : []),
    ...(collection === "notifyvnfcmconfigs" ? [doc.encrypted] : []),
    ...(collection === "apikeys" ? [doc.fcm?.encrypted] : []),
    ...(collection === "pushconfigs" ? [doc.privateKey] : [])
  ];
  if (credentialProviders.keys.has(doc.key) && secretCrypto.isEncrypted(doc.value)) required.push(doc.value);
  if (required.some(value => value && !ciphertext.test(value)))
    throw new Error("Recovery credential decryptability failed");
  const visit = value => {
    if (typeof value === "string" && ciphertext.test(value)) {
      try {
        if (!secretCrypto.decrypt(value)) throw new Error("Empty decrypted value");
        counters.encrypted++;
      } catch {
        throw new Error("Recovery credential decryptability failed");
      }
    } else if (value && typeof value === "object" && !ArrayBuffer.isView(value)) {
      // BSON binary payloads contain bytes, never nested credential fields.
      // Enumerating large GridFS buffers creates an array per chunk and delays heartbeats.
      for (const child of Object.values(value)) visit(child);
    }
  };
  visit(doc);
  if (credentialProviders.keys.has(doc.key) && doc.value && !secretCrypto.isEncrypted(doc.value))
    counters.legacyPlaintext++;
}

async function perform(
  id,
  { directory = backup.backupDirectory(id), source = "local", remoteEvidence = null, assertLease = () => {} } = {},
  operation
) {
  const check = () => {
    operation?.assert();
    assertLease();
  };
  check();
  const started = Date.now();
  const info = await backup.inspectDirectory(directory, id);
  if (!info.restorable) throw new AppError(409, "admin.backup_not_restorable");

  const runtimePaths =
    Array.isArray(info.files?.paths) && info.files.paths.length
      ? info.files.paths
      : ["public/uploads", "public/custom"];

  let sourceArchive = null;
  if (info.sourceRestorable) {
    check();
    sourceArchive = await backup.verifyArchive(path.join(directory, "source.tar.gz"), {
      kind: "source",
      extract: true,
      assert: check
    });
  }

  let runtimeArchive = null;
  if (info.filesRestorable) {
    check();
    runtimeArchive = await backup.verifyArchive(path.join(directory, "files.tar.gz"), {
      kind: "runtime",
      runtimePaths,
      extract: true,
      assert: check
    });
  }

  if (info.recoveryReady && sourceArchive.applicationVersion !== info.recovery.application.version)
    throw new Error("Recovery source version mismatch");
  const estimatedDatabaseBytes = info.collections.reduce((sum, row) => sum + (row.bytes || 0), 0) * 2;
  await require("./backupUploadPolicy").databaseSpace(
    mongoose.connection.db,
    Math.max(estimatedDatabaseBytes, 8 * 1024 ** 2)
  );

  const dbName = "app_verify_" + crypto.randomUUID().replace(/-/g, "");
  const connection = await mongoose
    .createConnection(process.env.MONGO_URI, { dbName, serverSelectionTimeoutMS: 10000 })
    .asPromise();
  const result = {
    id,
    source,
    checkedAt: new Date().toISOString(),
    collections: 0,
    documents: 0,
    evidenceVersion: 2,
    ...(source === "offsite" && remoteEvidence ? { remoteEvidence } : {}),
    recoveryReady: info.recoveryReady,
    recoveryCreatedAt: info.createdAt,
    recoveryDigest: info.recoveryReady ? await backup.checksumFile(path.join(directory, "recovery.json")) : null,
    application: info.recovery?.application || null,
    credentials: { encrypted: 0, legacyPlaintext: 0, status: "not_applicable" },
    scope: "isolated-data-files-credentials",
    serviceRecovery: "not_tested",
    sourceArchive,
    runtimeArchive,
    success: false
  };

  try {
    for (const item of info.collections) {
      check();
      await connection.db.createCollection(item.name, EJSON.deserialize(item.options || {}));
      const reader = readline.createInterface({
        input: fs.createReadStream(path.join(directory, "mongodb", item.name + ".ndjson")),
        crlfDelay: Infinity
      });
      let batch = [];
      let batchBytes = 0;
      const flush = async () => {
        if (!batch.length) return;
        check();
        await require("./backupUploadPolicy").databaseSpace(connection.db, Math.max(batchBytes, 8 * 1024 ** 2));
        check();
        await connection.db.collection(item.name).insertMany(batch);
        batch = [];
        batchBytes = 0;
      };
      for await (const line of reader) {
        if (!line.trim()) continue;
        const size = Buffer.byteLength(line);
        if (size > 128 * 1024 ** 2) throw new Error("document_too_large");
        if (batchBytes + size > 8 * 1024 ** 2) await flush();
        batch.push(EJSON.parse(line, { relaxed: false }));
        batchBytes += size;
        if (batch.length >= 500) {
          await flush();
        }
      }
      await flush();
      const count = await connection.db.collection(item.name).countDocuments();
      if (count !== item.documents) throw new Error("Restore verification count mismatch");
      // Re-read the restored BSON, preserving EJSON types and insertion order.
      const digest = crypto.createHash("sha256");
      let bytes = 0;
      let yieldAt = Date.now() + 100;
      for await (const doc of connection.db.collection(item.name).find({}).batchSize(128)) {
        if (Date.now() >= yieldAt) {
          await new Promise(resolve => setImmediate(resolve));
          yieldAt = Date.now() + 100;
        }
        check();
        const line = Buffer.from(EJSON.stringify(doc, { relaxed: false }) + "\n");
        digest.update(line);
        bytes += line.length;
        checkSecrets(doc, result.credentials, item.name);
      }
      if (item.sha256 && (digest.digest("hex") !== item.sha256 || bytes !== item.bytes))
        throw new Error("Restored database content checksum mismatch");
      for (const index of EJSON.deserialize(item.indexes || [])) {
        if (index.name === "_id_") continue;
        const { key, v, ns, ...options } = index;
        await require("./backupUploadPolicy").databaseSpace(connection.db, Math.max(item.bytes || 0, 8 * 1024 ** 2));
        check();
        await connection.db.collection(item.name).createIndex(key, options);
      }
      result.collections++;
      result.documents += count;
    }
    check();
    await require("./backupFinance").verify(connection.db, check);
    check();
    result.credentials.status = result.credentials.encrypted ? "verified" : "not_applicable";
    result.success = true;
    result.checkedAt = new Date().toISOString();
    result.durationMs = Date.now() - started;
    if (source === "local") {
      await require("./backupControl").recordVerification(id, result);
      await config.set("backup_local_last_verification", result, "object", "Last verified local backup");
    }
    await config.set("backup_last_verification", result, "object", "Isolated restore verification");
    if (source === "offsite")
      await config.set("backup_offsite_last_verification", result, "object", "Offsite isolated restore verification");
    require("./realtime").emitLocalPermission("backups.read", "backup:changed", {});
    return result;
  } finally {
    await connection.dropDatabase().catch(() => {});
    await connection.close().catch(() => {});
  }
}

async function verify(id, options = {}) {
  return operationLock.run("verify", async lease => {
    if (options.reuse) {
      const receipt = await require("./backupControl").verification(id);
      if (receipt?.result?.success) return receipt.result;
    }
    return perform(id, options, lease);
  });
}

module.exports = { verify, perform, checkSecrets };
