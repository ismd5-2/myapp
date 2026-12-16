"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Long, Decimal128, ObjectId, Double, serialize } = require("bson");
const { gzipSync } = require("node:zlib");
const yazl = require("yazl");
const codecs = require("../../services/databaseStreamCodecs");
const streams = require("../../services/databaseStreams");
const docs = require("../../services/databaseDocuments");
const permissions = require("../../services/permissionEngine");
const Model = require("../../models/DatabaseTransferPart");

async function collect(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}
const read = (input, format, options = {}) =>
  collect(codecs.records(input, { format, mapping: [], ...options }, "fixture"));
test("DB10 splits UTF-8 and escaped nested JSON across byte boundaries and round trips BSON through JSON and gzip JSONL", async () => {
  const doc = {
    _id: new ObjectId(),
    at: new Date("2026-12-01T00:00:00Z"),
    d: new Double(11),
    big: Long.fromString("9223372036854775807"),
    price: Decimal128.fromString("87.0310"),
    array: [{ label: '⛅ Tiếng Việt • \\"},]' }]
  };
  for (const format of ["json", "jsonl"]) {
    const options = { format, gzip: format === "jsonl" };
    const out = Buffer.concat(await collect(codecs.encode([doc, doc], options)));
    const rows = await read(
      Array.from(out, n => Buffer.from([n])),
      format,
      options
    );
    assert.equal(rows.length, 2);
    for (const { doc: result } of rows) assert.deepEqual(serialize(result), serialize(doc));
  }
  for (const text of ['[{"a":1}', '[{"a":1},]', "[{},,{}]", "[]false", '{"a":1}'])
    await assert.rejects(read([Buffer.from(text)], "json"));
  const bad = await read(
    [
      Buffer.from(
        '{"n":9007199254740999}\n{"n":{"$numberLong":"9223372036854775808"}}\n{"_bsontype":"Long"}\n{"p":{"$gt":0}}\n{"__proto__":{}}\n{"n":1}'
      )
    ],
    "jsonl"
  );
  assert.equal(bad.filter(row => row.error === "type").length, 5);
  assert.equal(bad.at(-1).line, 6);
  await assert.rejects(read([gzipSync("[]").subarray(0, 12)], "json", { gzip: true }));
});
test("DB10 validates column types and headers and handles quoted newlines, CSV formula escaping and Excel text", async () => {
  const mapping = codecs.mapping([
    { from: "ID", to: "_id", type: "objectId" },
    { from: "count", to: "n", type: "long" },
    { from: "label", to: "name", type: "string" },
    { from: "at", to: "time", type: "date" }
  ]);
  const data = {
    ID: new ObjectId().toHexString(),
    count: "9007199254740999",
    label: 'Số, "một"\n& hai',
    at: "2026-12-01T00:00:00Z"
  };
  for (const format of ["csv", "xlsx"]) {
    const output = await collect(
      codecs.encode([data, { ...data, at: "2026-02-31" }], { format, fields: Object.keys(data) })
    );
    const [one, two] = await read(output, format, { mapping });
    assert.equal(one.doc.n.toString(), data.count);
    assert.ok(one.doc.n instanceof Long);
    assert.equal(one.doc._id.toHexString(), data.ID);
    assert.equal(one.doc.name, data.label);
    assert.ok(one.doc.time instanceof Date);
    assert.equal(two.error, "type");
  }
  const output = Buffer.concat(
    await collect(codecs.encode([{ name: " =SUM(1,2)" }], { format: "csv", fields: ["name"] }))
  );
  assert.match(output.toString(), /"' =SUM/);
  assert.throws(() =>
    codecs.mapping([
      { from: "x", to: "a", type: "int" },
      { from: "y", to: "a", type: "string" }
    ])
  );
  assert.throws(() => codecs.mapping([{ from: "x", to: "constructor", type: "string" }]));
  await assert.rejects(read([Buffer.from("a,a\nb,c")], "csv"));
});
test("DB10 bounds the ZIP reader and refuses formula cells, DTDs and invalid maps", async () => {
  async function file(xml) {
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from(xml), "xl/worksheets/sheet1.xml");
    zip.end();
    return collect(zip.outputStream);
  }
  const row = '<row r="1"><c r="A1"><v>name</v></c></row>';
  const sheet =
    "<worksheet><sheetData>" + row + '<row r="2"><c r="A2"><f>SUM(1,2)</f><v>3</v></c></row></sheetData></worksheet>';
  const [formula] = await read(await file(sheet), "xlsx");
  assert.equal(formula.error, "formula");
  await assert.rejects(read(await file("<!DOCTYPE worksheet>" + sheet), "xlsx"));
  await assert.rejects(read(await file(sheet.replace("A2", "ZZZ2")), "xlsx"));
  assert.throws(() => codecs.format({ format: "xlsx", gzip: true }));
});
test("DB10 limits grants, masks exported key/value pairs, isolates staged files and never auto-grants import", async () => {
  const user = {
    _id: new ObjectId(),
    role: "user",
    permissions: { admin: ["database.read", "database.query.read", "database.export"] }
  };
  assert.throws(() => docs.safeCollection(Model.collection.name), { statusCode: 403 });
  for (const [route, grant] of [
    ["open", "import"],
    ["upload", "import"],
    ["apply", "import"],
    ["start", "read"],
    ["download", "read"]
  ]) {
    assert.equal(
      permissions.forRequest({
        originalUrl: "/api/admin/core/database-explorer/streams/" + route,
        method: route === "download" ? "GET" : "POST"
      }),
      "database." + grant
    );
  }
  await assert.rejects(streams.start(user, { op: "copy" }), { statusCode: 403 });
  await assert.rejects(streams.open(user, {}), { statusCode: 403 });
  assert.doesNotMatch(
    JSON.stringify(
      streams.redacted({
        hidden: [{ key: "password", value: "credential-value" }],
        note: "Bearer some-value",
        accessToken: "user-value"
      })
    ),
    /credential-value|user-value|some-value/
  );
});
