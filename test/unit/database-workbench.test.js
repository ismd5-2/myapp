"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const workbench = require("../../services/databaseWorkbench");
const permissions = require("../../services/permissionEngine");

test("DB3 query and index privileges are independent from DB2 CRUD", () => {
  const base = "/api/admin/core/database-explorer/workbench/";
  const role = (method, path) => permissions.forRequest({ method, originalUrl: base + path });
  assert.equal(role("POST", "query"), "database.query.read");
  assert.equal(role("POST", "aggregate"), "database.query.read");
  assert.equal(role("GET", "indexes"), "database.index.read");
  assert.equal(role("POST", "index/preview"), "database.index.read");
  assert.equal(role("POST", "index/create"), "database.index.write");
  assert.equal(role("POST", "index/drop"), "database.index.write");
  assert.ok(permissions.grants().includes("database.query.read"));
  assert.ok(permissions.grants().includes("database.index.write"));
  assert.equal(
    permissions.can({ role: "user", permissions: { admin: ["database.read"] } }, "database.query.read"),
    false
  );
});
test("DB3 allowlisted DSL rejects injection, secret-field probing and destructive index options", () => {
  for (const name of ["password", "credentials.token", "a.$where", "__proto__", "meta.constructor", "status..name"]) {
    assert.throws(() => workbench.field(name));
  }
  for (const condition of [
    { field: "status", op: "$where", type: "string", value: "1" },
    { field: "a", op: "regex", type: "string", value: ".*" },
    { field: "a", op: "eq", type: "string", value: { $ne: "x" } },
    { field: "a", op: "in", type: "string", value: Array(11).fill("x") },
    { field: "a", op: "prefix", type: "string", value: "x".repeat(80) },
    { field: "a", op: "eq", type: "date", value: "not-a-date" },
    { field: "a", op: "eq", type: "objectId", value: "bad" }
  ])
    assert.throws(() => workbench.filter([condition]));
  assert.throws(() => workbench.filter(Array(5).fill({ field: "a", op: "eq", type: "number", value: 1 })));
  assert.deepEqual(workbench.filter([{ field: "a", op: "eq", type: "number", value: 3 }]), { $and: [{ a: 3 }] });
  assert.equal(
    workbench.filter([{ field: "a", op: "prefix", type: "string", value: "x.$" }]).$and[0].a.$regex,
    "^x\\.\\$"
  );
  for (const keys of [
    [{ field: "password", direction: 1 }],
    [{ field: "_id", direction: 1 }],
    [{ field: "name", direction: "text" }],
    [
      { field: "a", direction: 1 },
      { field: "a", direction: -1 }
    ],
    [{ field: "a", direction: 1, unique: true }]
  ])
    assert.throws(() => workbench.keys(keys));
  assert.match(workbench.generatedName(workbench.keys([{ field: "name", direction: 1 }])), /^db3_[a-f0-9]{18}$/);
});

test("grouped conditions preserve BSON values and reject invalid types and result paths", () => {
  const input = {
    join: "and",
    conditions: [
      { field: "serial", op: "eq", type: "long", value: "9223372036854775807" },
      {
        join: "or",
        conditions: [
          { field: "deletedAt", op: "is_null" },
          { field: "deletedAt", op: "is_missing" }
        ]
      },
      { field: "amount", op: "gte", type: "decimal128", value: "12.00000000000000001" }
    ]
  };
  const match = workbench.filter(input);
  assert.equal(match.$and[0].serial.toString(), "9223372036854775807");
  assert.equal(match.$and[0].serial._bsontype, "Long");
  assert.equal(match.$and[2].amount.$gte.toString(), "12.00000000000000001");
  assert.deepEqual(match.$and[1].$or[1], { deletedAt: { $exists: false } });
  assert.throws(() => workbench.typed("long", "9223372036854775808"));
  assert.throws(() => workbench.typed("decimal128", "Infinity"));
  assert.throws(() => workbench.filter({ join: "$where", conditions: input.conditions }));
  assert.throws(() => workbench.filter({ join: "or", conditions: Array(13).fill(input.conditions[0]) }));
  assert.throws(() => workbench.filter([{ field: "deletedAt", op: "is_null", value: "not-null" }]));
  assert.throws(() => workbench.queryOptions({ fields: ["profile", "profile.email"] }));
  assert.throws(() => workbench.queryOptions({ fields: ["_id.part"] }));
  assert.throws(() => workbench.queryOptions({ sort: [{ field: "password", direction: -1 }] }));
  assert.deepEqual(workbench.queryOptions({ sort: [{ field: "name", direction: -1 }], fields: ["name"] }), {
    sort: { name: -1, _id: -1 },
    projection: { _id: 1, name: 1 }
  });
});
