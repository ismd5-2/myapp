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

async function perform(id, { directory = path.join(backup.BACKUP_ROOT, id), source = "local" } = {}, lease) {
  const info = await backup.inspectDirectory(directory, id);
  if (!info.restorable) throw new AppError(409, "admin.backup_not_restorable");

  const runtimePaths =
    Array.isArray(info.files?.paths) && info.files.paths.length
      ? info.files.paths
      : ["public/uploads", "public/custom"];

  let sourceArchive = null;
  if (info.sourceRestorable) {
    lease?.assert();
    sourceArchive = await backup.verifyArchive(path.join(directory, "source.tar.gz"), {
      kind: "source",
      extract: true
    });
  }

  let runtimeArchive = null;
  if (info.filesRestorable) {
    lease?.assert();
    runtimeArchive = await backup.verifyArchive(path.join(directory, "files.tar.gz"), {
      kind: "runtime",
      runtimePaths,
      extract: true
    });
  }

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
    recoveryReady: info.recoveryReady,
    sourceArchive,
    runtimeArchive,
    success: false
  };

  try {
    for (const item of info.collections) {
      lease?.assert();
      const reader = readline.createInterface({
        input: fs.createReadStream(path.join(directory, "mongodb", item.name + ".ndjson")),
        crlfDelay: Infinity
      });
      let batch = [];
      for await (const line of reader) {
        if (!line.trim()) continue;
        batch.push(EJSON.parse(line, { relaxed: false }));
        if (batch.length >= 500) {
          await connection.db.collection(item.name).insertMany(batch);
          batch = [];
        }
      }
      if (batch.length) await connection.db.collection(item.name).insertMany(batch);
      const count = await connection.db.collection(item.name).countDocuments();
      if (count !== item.documents) throw new Error("Restore verification count mismatch");
      result.collections++;
      result.documents += count;
    }
    result.success = true;
    await config.set("backup_last_verification", result, "object", "Isolated restore verification");
    return result;
  } finally {
    await connection.dropDatabase().catch(() => {});
    await connection.close().catch(() => {});
  }
}

async function verify(id, options = {}) {
  return operationLock.run("verify", lease => perform(id, options, lease));
}

module.exports = { verify, perform };
