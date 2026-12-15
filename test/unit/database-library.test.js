"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const wb = require("../../services/databaseWorkbench");
const lib = require("../../services/databaseQueryLibrary");
const permissions = require("../../services/permissionEngine");
const documents = require("../../services/databaseDocuments");
const scope = { database: "db7_lab", collection: "events" };

test("DB7 uses the requested local day including DST, and freezes a running query's date range", () => {
  const at = Date.parse("2026-03-09T02:00:00Z");
  const zone = "America/New_York";
  const range = op => wb.filter([{ field: "time", op }], { clock: { at, zone } }).$and[0].time;
  assert.equal(range("today").$gte.toISOString(), "2026-03-08T05:00:00.000Z");
  for (const [op, days] of [
    ["last24h", 1],
    ["last7d", 7],
    ["last30d", 30]
  ]) {
    assert.equal(+range(op).$gte, at - days * 86400000);
    assert.equal(+range(op).$lte, at);
  }
  assert.throws(() => wb.filter([{ field: "time", op: "today" }], { clock: { zone: "Bad/Zone" } }));
  assert.throws(() => wb.filter([{ field: "time", op: "last24h", value: "not allowed" }]));
});
test("DB7 stores a validated parameterized query without IDs, literals, search terms or timestamps", () => {
  const data = lib.shape({
    ...scope,
    q: "private-id",
    clock: { at: 123 },
    conditions: {
      join: "and",
      conditions: [
        { field: "status", op: "eq", type: "string", value: "error" },
        { field: "time", op: "last24h" },
        {
          join: "or",
          conditions: [
            { field: "email", op: "in", type: "string", value: ["secret@example.invalid"] },
            { field: "owner", op: "eq", type: "objectId", value: "a".repeat(24) }
          ]
        }
      ]
    },
    fields: ["name"],
    sort: [{ field: "time", direction: -1 }]
  });
  assert.doesNotMatch(JSON.stringify(data), /private-id|secret@example|aaaaaa|clock|123/);
  assert.equal(data.conditions.conditions[0].value, "error");
  assert.equal(data.conditions.conditions[2].conditions[1].parameter, "p2");
  assert.throws(() => lib.shape({ ...scope, fields: ["accessToken"] }));
  for (const name of ["databasequerytemplates", "notifyvnfcmconfigs", "notifyvnfcmlogs", "mcpflows"])
    assert.throws(() => documents.safeCollection(name), { statusCode: 403 });
  const url = "/api/admin/core/database-explorer/workbench/";
  for (const route of [
    "library",
    "library/open",
    "library/save",
    "library/copy",
    "library/share",
    "library/delete",
    "library/rename",
    "library/favorite"
  ])
    assert.equal(permissions.forRequest({ method: "POST", originalUrl: url + route }), "database.query.read");
  assert.equal(permissions.forRequest({ method: "POST", originalUrl: url + "export" }), "database.export");
});
