"use strict";

const test = require("node:test");
process.env.JWT_SECRET ||= require("node:crypto").randomBytes(32).toString("hex");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs/promises");
const zlib = require("node:zlib");
const { EJSON } = require("bson");
const clear = require("../../services/databaseCollectionClear");
const documents = require("../../services/databaseDocuments");
const permissions = require("../../services/permissionEngine");
const Audit = require("../../models/AuditLog");
require("../../models/VpsEvent");
require("../../models/User");
require("../../models/ClusterCapacitySample");

test("collection clear has separate read/delete grants, admin guard and core collection denylist", () => {
  const prefix = "/api/admin/core/database-explorer/collection-clear/";
  const grant = (method, suffix) => permissions.forRequest({ method, originalUrl: prefix + suffix });
  assert.equal(grant("GET", "preview"), "database.documents.read");
  assert.equal(grant("POST", "execute"), "database.delete");
  assert.equal(grant("GET", "backup/12345678-1234-1234-1234-123456789abc"), "database.delete");
  assert.equal(clear.eligible("vpsevents"), true);
  for (const name of [
    "users",
    "wallets",
    "auditlogs",
    "operationlocks",
    "clustercapacitysamples",
    "database_collection_clear_locks",
    "system.profile"
  ]) {
    assert.equal(clear.eligible(name), false, name);
  }
  for (const data of [
    { database: "x", collection: "vpsevents", confirmCollection: "other", expectedCount: 2, backup: true },
    { database: "x", collection: "vpsevents", confirmCollection: "vpsevents", expectedCount: 2, backup: false },
    { database: "x", collection: "vpsevents", confirmCollection: "vpsevents", expectedCount: -1, backup: true }
  ])
    assert.throws(
      () => clear.validateConfirmation(data),
      e => e.statusCode === 400
    );
});

test("collection clear preview uses supported MongoDB db.command instead of removed collection.stats", async () => {
  const originalTarget = documents.target;
  const col = {
    find: () => ({
      async *[Symbol.asyncIterator]() {
        for (let i = 0; i < 3; i++) yield { _id: i };
      },
      close: async () => {}
    }),
    countDocuments: async () => 3
    // Deliberately no stats() method: MongoDB Node driver 6+ removed it.
  };
  documents.target = async input => ({ name: input.database, collection: input.collection, col });
  const req = {
    authSessionId: "session-1",
    user: { role: "admin", _id: "507f1f77bcf86cd799439011" },
    query: { database: "testdb", collection: "vpsevents" }
  };
  let size = 300;
  let rejectStats = false;
  const connection = {
    getClient: () => ({
      db: name => {
        assert.equal(name, "testdb");
        return {
          command: async (command, options) => {
            assert.deepEqual(command, { collStats: "vpsevents", scale: 1 });
            assert.equal(options.maxTimeMS, 2500);
            if (rejectStats) throw new Error("collStats is unavailable");
            return { size };
          }
        };
      }
    })
  };
  try {
    let review = await clear.preview(req, connection);
    assert.equal(review.allowed, true);
    assert.equal(review.count, 3);
    assert.equal(review.estimatedDataBytes, 300);
    assert.ok(review.cutoff);

    size = 300 * 1024 * 1024;
    review = await clear.preview(req, connection);
    assert.equal(review.allowed, false);
    assert.equal(review.reason, "too_large");
    assert.equal(review.estimatedDataBytes, size);

    rejectStats = true;
    review = await clear.preview(req, connection);
    assert.equal(review.allowed, true);
    assert.equal(review.estimatedDataBytes, null);
    assert.equal(review.reason, null);

    // The screenshot's protected collection must return a useful 200 payload,
    // never a generic permission-denied toast or an attempted collStats call.
    let statsCalls = 0;
    const protectedConn = {
      getClient: () => ({
        db: () => ({
          command: async () => {
            statsCalls++;
            throw new Error("should not execute");
          }
        })
      })
    };
    const system = await clear.preview(
      { ...req, query: { database: "testdb", collection: "clustercapacitysamples" } },
      protectedConn
    );
    assert.equal(system.allowed, false);
    assert.equal(system.reason, "protected");
    assert.equal(system.count, null);
    assert.equal(statsCalls, 0);

    const restricted = await clear.preview({ ...req, user: { role: "moderator" } }, protectedConn);
    assert.equal(restricted.allowed, false);
    assert.equal(restricted.reason, "admin_only");

    col.countDocuments = async () => 0;
    const empty = await clear.preview(req, connection);
    assert.equal(empty.allowed, false);
    assert.equal(empty.reason, "empty");

    col.countDocuments = async () => 100001;
    const tooMany = await clear.preview(req, connection);
    assert.equal(tooMany.allowed, false);
    assert.equal(tooMany.reason, "too_many");
  } finally {
    documents.target = originalTarget;
  }
});

test("collection clear backs up exact docs, deletes matching IDs, preserves later events and emits audit", async () => {
  const originalTarget = documents.target;
  const originalCreate = Audit.create;
  const originalUpdate = Audit.updateOne;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "db-collection-clear-"));
  let docs = [
    { _id: "a", payload: { key: "sensitive" }, at: new Date("2026-10-01T01:02:03Z") },
    { _id: "b", step: "done" }
  ];
  const audit = [];
  const locks = new Map();
  const col = {
    countDocuments: async () => docs.length,
    stats: async () => ({ size: 250 }),
    find: filter => ({
      async *[Symbol.asyncIterator]() {
        for (const doc of docs.slice()) {
          if (!filter._id?.$in || filter._id.$in.includes(doc._id)) yield doc;
        }
      },
      close: async () => {}
    }),
    deleteMany: async ({ _id: { $in } }) => {
      // Mimic an event inserted concurrently after backup.
      if (!docs.some(doc => doc._id === "new")) docs.push({ _id: "new", step: "new" });
      const before = docs.length;
      docs = docs.filter(doc => !$in.includes(doc._id));
      return { deletedCount: before - docs.length };
    }
  };
  const lockCollection = {
    deleteOne: async ({ _id, token }) => {
      if (!token || locks.get(_id) === token) locks.delete(_id);
    },
    insertOne: async row => {
      if (locks.has(row._id)) throw Object.assign(new Error("busy"), { code: 11000 });
      locks.set(row._id, row.token);
    },
    updateOne: async ({ _id, token }) => ({ matchedCount: Number(locks.get(_id) === token) })
  };
  const connection = {
    getClient: () => ({ db: () => ({ collection: () => lockCollection }) }),
    startSession: async () => ({
      withTransaction: async task => task(),
      endSession: async () => {}
    })
  };
  documents.target = async input => ({ name: input.database, collection: input.collection, col });
  Audit.create = async row => {
    audit.push({ ...row, _id: "test-audit" });
    return { _id: "test-audit" };
  };
  Audit.updateOne = async (_, update) => {
    audit.push(update.$set);
    return { matchedCount: 1 };
  };
  const scope = { database: "testdb", collection: "vpsevents" };
  const req = {
    authSessionId: "session-1",
    user: { role: "admin", _id: "507f1f77bcf86cd799439011" },
    id: "req-db-clear",
    query: scope,
    body: { ...scope, confirmCollection: "vpsevents", expectedCount: 2, cutoff: new Date().toISOString(), backup: true }
  };
  try {
    const review = await clear.preview(req, connection);
    assert.equal(review.allowed, true);
    assert.equal(review.count, 2);
    Object.assign(req.body, { receipt: review.receipt, cutoff: review.cutoff });
    const result = await clear.execute(req, connection, { backupRoot: directory });
    assert.equal(result.deletedCount, 2);
    assert.deepEqual(
      docs.map(doc => doc._id),
      ["new"]
    );
    assert.equal(audit[0].action, "database.collection_clear");
    assert.equal(audit.at(-1)["metadata.status"], "completed");
    const filename = await clear.backupPath(req, result.backupId, { backupRoot: directory });
    const text = zlib.gunzipSync(await fs.readFile(filename)).toString("utf8");
    const lines = text
      .trim()
      .split("\n")
      .map(value => EJSON.parse(value));
    assert.deepEqual(
      lines.map(doc => doc._id),
      ["a", "b"]
    );
    assert.equal(lines[0].payload.key, "sensitive");
    assert.equal(lines[0].at.toISOString(), "2026-10-01T01:02:03.000Z");
    assert.equal((await fs.stat(filename)).mode & 0o777, 0o600);
    await assert.rejects(clear.backupPath(req, "../secret", { backupRoot: directory }));
  } finally {
    documents.target = originalTarget;
    Audit.create = originalCreate;
    Audit.updateOne = originalUpdate;
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("collection clear does not delete when pre-audit fails", async () => {
  const originalTarget = documents.target;
  const originalCreate = Audit.create;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "db-collection-clear-audit-"));
  let deleted = false;
  const col = {
    countDocuments: async () => 1,
    find: () => ({
      async *[Symbol.asyncIterator]() {
        yield { _id: 1 };
      },
      close: async () => {}
    }),
    deleteMany: async () => {
      deleted = true;
      return { deletedCount: 1 };
    }
  };
  const locks = new Map();
  const connection = {
    getClient: () => ({
      db: () => ({
        collection: () => ({
          deleteOne: async ({ _id }) => {
            locks.delete(_id);
          },
          insertOne: async row => {
            locks.set(row._id, row.token);
          }
        })
      })
    })
  };
  documents.target = async input => ({ name: input.database, collection: input.collection, col });
  const identity = { user: { role: "admin", _id: "507f1f77bcf86cd799439011" }, authSessionId: "session-1" };
  const review = await clear.preview(
    { ...identity, query: { database: "testdb", collection: "vpsevents" } },
    connection
  );
  Audit.create = async () => {
    throw new Error("audit unavailable");
  };
  try {
    await assert.rejects(
      clear.execute(
        {
          authSessionId: "session-1",
          user: { role: "admin", _id: "507f1f77bcf86cd799439011" },
          body: {
            database: "testdb",
            collection: "vpsevents",
            confirmCollection: "vpsevents",
            expectedCount: 1,
            cutoff: review.cutoff,
            receipt: review.receipt,
            backup: true
          }
        },
        connection,
        { backupRoot: directory }
      ),
      /audit unavailable/
    );
    assert.equal(deleted, false);
  } finally {
    documents.target = originalTarget;
    Audit.create = originalCreate;
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("clear binds an ordinary collection to the reviewed IDs, BSON values, session and expiration", async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "review-clear-"));
  t.after(() => fs.rm(dir, { force: true, recursive: true }));
  let doc = { _id: 1, v: "initial" },
    deleted = 0;
  const col = {
    countDocuments: async () => 1,
    find: () => ({
      async *[Symbol.asyncIterator]() {
        yield doc;
      },
      close: async () => {}
    }),
    deleteMany: async () => {
      deleted++;
      return { deletedCount: 1 };
    }
  };
  const locks = { insertOne: async () => {}, deleteOne: async () => {}, updateOne: async () => ({ matchedCount: 1 }) };
  const connection = {
    getClient: () => ({ db: () => ({ collection: () => locks }) }),
    startSession: async () => ({ withTransaction: async cb => cb(), endSession: async () => {} })
  };
  const query = { database: "db", collection: "records" };
  t.mock.method(documents, "target", async () => ({ name: "db", collection: "records", col }));
  const used = new Set();
  t.mock.method(Audit, "create", async row => {
    if (used.has(String(row._id))) throw Object.assign(new Error("duplicate"), { code: 11000 });
    used.add(String(row._id));
    return row;
  });
  t.mock.method(Audit, "updateOne", async () => ({ matchedCount: 1 }));
  const req = { user: { role: "admin", _id: "507f1f77bcf86cd799439011" }, authSessionId: "s", query };
  const prepare = async () => {
    const review = await clear.preview(req, connection);
    req.body = { ...query, confirmCollection: "records", expectedCount: 1, backup: true, receipt: review.receipt };
  };
  const execute = () => clear.execute(req, connection, { backupRoot: dir });
  await prepare();
  doc = { _id: 2, v: "initial" };
  await assert.rejects(execute(), { statusCode: 409 });
  await prepare();
  doc.v = "changed";
  await assert.rejects(execute(), { statusCode: 409 });
  await prepare();
  req.authSessionId = "other";
  await assert.rejects(execute(), { statusCode: 409 });
  req.authSessionId = "s";
  const clock = t.mock.method(Date, "now", () => Number(new Date()) + 610000);
  await assert.rejects(execute(), { statusCode: 409 });
  clock.mock.restore();
  assert.equal(deleted, 0);
  await prepare();
  assert.equal((await execute()).deletedCount, 1);
  await assert.rejects(execute(), { statusCode: 409 });
  assert.equal(deleted, 1);
});
