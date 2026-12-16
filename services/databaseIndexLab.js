"use strict";
const { randomUUID, createHash } = require("node:crypto");
const { performance } = require("node:perf_hooks");
const mongoose = require("mongoose");
const { serialize } = require("bson");
const Audit = require("../models/AuditLog");
const AppError = require("./appError");
const documents = require("./databaseDocuments");
const advisor = require("./databaseAdvisor");
const wb = require("./databaseWorkbench");
const plan = require("./databaseIndexPlan");
const permissions = require("./permissionEngine");

const LAB = "myapp_db11_lab",
  MAX_DOCUMENTS = 10000,
  MAX_BYTES = 32 * 1024 * 1024,
  MAX_MS = 5000;
const RAW = { promoteValues: false, bsonRegExp: true };
const required = [
  "database.performance.read",
  "database.index.read",
  "database.index.write",
  "database.query.read",
  "database.export"
];
let busy = false;
function check(ok, code = "lab_unsupported", status = 409) {
  if (!ok) throw new AppError(status, "database_trends." + code);
}
function isolated(source, lab) {
  return !!(
    source.setName &&
    lab.setName &&
    source.setName !== lab.setName &&
    source.topologyVersion?.processId &&
    lab.topologyVersion?.processId &&
    String(source.topologyVersion.processId) !== String(lab.topologyVersion.processId) &&
    lab.isWritablePrimary &&
    !lab.arbiterOnly
  );
}
function supported({ indexes, options }) {
  // Do not replay collection hooks, TTL expiry, encrypted or special index options.
  return (
    Object.keys(options).every(k => ["validator", "validationLevel", "validationAction"].includes(k)) &&
    indexes.length <= 16 &&
    indexes.some(i => i.name === "_id_") &&
    indexes.every(
      i =>
        Object.keys(i).every(k => ["key", "name", "v", "unique", "sparse", "hidden", "ns", "background"].includes(k)) &&
        Object.values(i.key).every(d => d === 1 || d === -1)
    )
  );
}
function proposal(input, before) {
  const { operation } = input;
  plan.assertRevision(input.revision, before);
  check(!!input.revision, "plan_changed");
  if (operation === "create") {
    const key = wb.keys(input.keys),
      name = wb.generatedName(key);
    check(!before.indexes.some(i => i.name === name), "plan_changed");
    return { operation, key, name };
  }
  check(
    operation === "drop" &&
      typeof input.name === "string" &&
      wb.managed(before.indexes.find(i => i.name === input.name)),
    "plan_changed"
  );
  return { operation, name: input.name };
}
async function copy(source, destination, session, signal) {
  const hash = createHash("sha256");
  let count = 0,
    bytes = 0,
    batch = [],
    batchBytes = 0;
  const cursor = source.find(
    {},
    { ...RAW, sort: { _id: 1 }, limit: MAX_DOCUMENTS + 1, batchSize: 250, maxTimeMS: MAX_MS, session, signal }
  );
  const flush = async () => {
    if (!destination || !batch.length) return;
    await destination.insertMany(batch, { ordered: true, signal, timeoutMS: MAX_MS });
    batch = [];
    batchBytes = 0;
  };
  for await (const document of cursor) {
    const raw = serialize(document);
    count++;
    bytes += raw.byteLength;
    check(count <= MAX_DOCUMENTS && bytes <= MAX_BYTES, "lab_limit", 413);
    hash.update(raw);
    if (destination) {
      batch.push(document);
      batchBytes += raw.byteLength;
      if (batch.length >= 250 || batchBytes >= 2 * 1024 * 1024) await flush();
    }
  }
  await flush();
  check(count > 0, "lab_empty");
  return { count, bytes, hash: hash.digest("hex") };
}
async function measure(col, { match, options }, signal) {
  const elapsed = [],
    server = [];
  let summary;
  const settings = { ...options, allowDiskUse: false, maxTimeMS: 2000, signal };
  for (let run = 0; run < 3; run++) {
    const start = performance.now();
    const raw = await col.find(match, settings).explain("executionStats");
    elapsed.push(performance.now() - start);
    const stats = raw.executionStats;
    check(stats?.executionSuccess && Number.isFinite(stats.executionTimeMillis), "lab_failed", 503);
    server.push(stats.executionTimeMillis);
    const shape = advisor.inspectPlan(raw.queryPlanner?.winningPlan || {});
    summary = {
      ...shape,
      returned: stats.nReturned,
      documents: stats.totalDocsExamined,
      keys: stats.totalKeysExamined
    };
  }
  const hash = createHash("sha256");
  for await (const row of col.find(match, { ...settings, ...RAW })) hash.update(serialize(row));
  const median = values => values.sort((a, b) => a - b)[1];
  return {
    hash: hash.digest("hex"),
    report: { ...summary, runs: 3, serverMs: median(server), elapsedMs: Math.round(median(elapsed) * 100) / 100 }
  };
}

async function run(req, connection, uri, signal) {
  const { body } = req;
  const scope = advisor.scope({ ...body.query, database: body.database, collection: body.collection });
  const target = await documents.target(scope, connection, true);
  const before = await plan.inspect(target);
  check(supported(before));
  const { operation, name, key } = proposal(body, before);
  const origin = connection.getClient();
  const client = new mongoose.mongo.MongoClient(uri, {
    serverSelectionTimeoutMS: 3000,
    connectTimeoutMS: 3000,
    maxPoolSize: 2
  });
  const db = client.db();
  check(db.databaseName === LAB, "lab_separation", 503);
  const temporary = "trial_" + randomUUID().replaceAll("-", "");
  let created = false,
    createPending = false,
    audit,
    report;
  try {
    const [sourceHello, labHello] = await Promise.all([
      origin.db("admin").command({ hello: 1 }, { timeoutMS: MAX_MS, signal }),
      client.db("admin").command({ hello: 1 }, { timeoutMS: MAX_MS, signal })
    ]);
    check(isolated(sourceHello, labHello), "lab_separation", 503);
    audit = await Audit.create({
      actor: req.user._id,
      requestId: String(req.id || "").slice(0, 160),
      action: "database.index_rehearsal",
      resource: "database",
      target: scope.database + "." + scope.collection,
      metadata: { operation, index: name, revision: before.revision, temporary, status: "requested" }
    });
    signal.throwIfAborted();
    createPending = true;
    const col = await db.createCollection(temporary, { timeoutMS: MAX_MS }).catch(error => {
      if (error.code === 48) createPending = false;
      throw error;
    });
    created = true;
    createPending = false;
    const session = origin.startSession({ snapshot: true });
    let sample;
    try {
      sample = await copy(target.col, col, session, signal);
    } finally {
      await session.endSession();
    }
    check(sample.hash === (await copy(col, null, null, signal)).hash, "lab_mismatch");
    for (const index of before.indexes) {
      if (index.name === "_id_") continue;
      const { key, name, unique, sparse, hidden } = index;
      await col.createIndex(key, {
        name,
        ...(unique ? { unique: true } : {}),
        ...(sparse ? { sparse: true } : {}),
        ...(hidden ? { hidden: true } : {}),
        maxTimeMS: MAX_MS,
        signal
      });
    }
    const labTarget = { col, db, collection: temporary };
    const baseline = await plan.inspect(labTarget);
    const first = await measure(col, scope, signal);
    if (operation === "create") await col.createIndex(key, { name, maxTimeMS: MAX_MS, signal });
    else await col.dropIndex(name, { maxTimeMS: MAX_MS, signal });
    check(plan.matches(baseline, await plan.inspect(labTarget), operation, name, key), "lab_mismatch");
    const next = await measure(col, scope, signal);
    check(first.hash === next.hash && sample.hash === (await copy(col, null, null, signal)).hash, "lab_mismatch");
    plan.assertRevision(before.revision, await plan.inspect(target));
    report = {
      operation,
      name,
      revision: before.revision,
      documents: sample.count,
      bytes: sample.bytes,
      before: first.report,
      after: next.report,
      verified: true
    };
  } finally {
    // Cleanup uses a separate timeout even when the HTTP request was cancelled.
    let cleaned = !created;
    if (created || createPending) {
      try {
        await db.collection(temporary).drop({ timeoutMS: MAX_MS });
        cleaned = true;
      } catch (error) {
        cleaned = error.code === 26;
      }
    }
    await client.close().catch(() => {});
    if (audit) {
      const status = !cleaned ? "cleanup_required" : report ? "completed" : "failed";
      await Audit.updateOne(
        { _id: audit._id },
        { $set: { "metadata.status": status, "metadata.documents": report?.documents || 0 } }
      );
      check(cleaned, "lab_cleanup", 503);
    }
  }
  return report;
}
async function rehearse(req, connection = mongoose.connection, externalSignal) {
  if (!req.user?._id || required.some(grant => !permissions.can(req.user, grant)))
    throw new AppError(403, "errors.forbidden");
  if (
    !req.body ||
    typeof req.body !== "object" ||
    Array.isArray(req.body) ||
    Buffer.byteLength(JSON.stringify(req.body)) > 12000 ||
    !Object.keys(req.body).every(k =>
      ["operation", "query", "revision", "database", "collection", "keys", "name"].includes(k)
    )
  )
    throw new AppError(400, "errors.validation");
  const uri = process.env.DATABASE_INDEX_LAB_URI;
  check(uri, "lab_disabled", 503);
  check(!busy, "lab_busy", 429);
  busy = true;
  try {
    const timeout = AbortSignal.timeout(30000);
    return await run(req, connection, uri, externalSignal ? AbortSignal.any([timeout, externalSignal]) : timeout);
  } catch (error) {
    if (error instanceof AppError) throw error;
    // MongoDB errors may contain document values, endpoints and database names.
    throw new AppError(503, "database_trends.lab_failed");
  } finally {
    busy = false;
  }
}
module.exports = { rehearse, isolated, supported };
