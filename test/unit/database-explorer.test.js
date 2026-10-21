"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const explorer = require("../../services/databaseExplorer");
const permissions = require("../../services/permissionEngine");
const AppError = require("../../services/appError");

function fakeConnection({ allowListing = true, allowStats = true } = {}) {
  const commands = [];
  const db = name => ({
    listCollections: () => ({
      toArray: async () => [{ name: "orders" }, { name: "customers" }, { name: "ordersArchive" }]
    }),
    command: async cmd => {
      commands.push([name, cmd]);
      if (!allowStats) throw Object.assign(new Error("denied"), { code: 13 });
      if (cmd.collStats) return { count: 5, size: 2048, storageSize: 4096, totalIndexSize: 512, nindexes: 2 };
      return { collections: 3, objects: 15, storageSize: 12288, dataSize: 6144 };
    }
  });
  const connection = {
    readyState: 1,
    db: {
      databaseName: "appdb",
      admin: () => ({
        listDatabases: async () => {
          if (!allowListing) throw Object.assign(new Error("denied"), { code: 13 });
          return { databases: [{ name: "appdb", sizeOnDisk: 50 }, { name: "admin" }, { name: "otherdb" }] };
        }
      })
    },
    getClient: () => ({ db })
  };
  return { connection, commands };
}

test("DB1 endpoints are protected by database.read, including delegated readers", () => {
  for (const suffix of ["databases", "collections"]) {
    const request = { method: "GET", originalUrl: "/api/admin/core/database-explorer/" + suffix };
    assert.equal(permissions.forRequest(request), "database.read");
  }
  assert.equal(permissions.can({ role: "user", permissions: { admin: ["database.read"] } }, "database.read"), true);
  assert.equal(permissions.can({ role: "user" }, "database.read"), false);
});

test("DB1 returns only authorized non-system database names", async () => {
  const { connection } = fakeConnection();
  const result = await explorer.databases({ limit: "20" }, connection);
  assert.deepEqual(
    result.items.map(item => item.name),
    ["appdb", "otherdb"]
  );
  assert.equal(result.readOnly, true);
  assert.equal(result.scope, "authorized");
});

test("DB1 falls back to current DB if Mongo denies listDatabases", async () => {
  const { connection } = fakeConnection({ allowListing: false });
  assert.deepEqual(
    (await explorer.databases({}, connection)).items.map(item => item.name),
    ["appdb"]
  );
  await assert.rejects(explorer.collections({ database: "otherdb" }, connection), e => e.statusCode === 403);
});

test("DB1 server pagination and name filters do not read document bodies", async () => {
  const { connection, commands } = fakeConnection();
  const response = await explorer.collections({ database: "appdb", q: "orders", limit: "1" }, connection);
  assert.equal(response.total, 2);
  assert.equal(response.items.length, 1);
  assert.equal(response.nextCursor, "1");
  assert.equal(response.items[0].documents, 5);
  assert.ok(commands.every(([, command]) => !!(command.collStats || command.dbStats)));
  const next = await explorer.collections({ database: "appdb", q: "orders", limit: "1", cursor: "1" }, connection);
  assert.equal(next.items.length, 1);
  assert.equal(next.nextCursor, null);
});

test("DB1 gracefully marks unavailable collection metrics without exposing DB errors", async () => {
  const { connection } = fakeConnection({ allowStats: false });
  const response = await explorer.collections({ database: "appdb" }, connection);
  assert.equal(response.stats, null);
  assert.equal(response.items.length, 3);
  assert.equal(response.items[0].documents, null);
  assert.equal(response.items[0].available, false);
});

test("DB1 rejects offset abuse, system databases and unavailable connections", async () => {
  for (const cursor of ["-1", "2e8", "1000001", "NaN"]) {
    assert.throws(() => explorer.page({ cursor }), AppError);
  }
  for (const db of ["admin", "config", "local", "$where", "bad/name"]) {
    assert.throws(() => explorer.validateDatabase(db), AppError);
  }
  const { connection } = fakeConnection();
  connection.readyState = 0;
  await assert.rejects(explorer.databases({}, connection), e => e.statusCode === 503);
});
