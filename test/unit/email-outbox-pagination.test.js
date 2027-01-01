"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const validation = require("../../services/validation");
const tablePresentation = require("../../services/tablePresentation");

const source = fs.readFileSync(path.join(__dirname, "../../routers/adminEmail.js"), "utf8");
const start = source.indexOf('router.get("/outbox",');
const end = source.indexOf('router.get("/outbox/:id",', start);
assert.ok(start >= 0 && end > start, "outbox route found");
const routeSource = source.slice(start, end);
const oid = n => n.toString(16).padStart(24, "0");

function fixture(size = 25) {
  const records = Array.from({ length: size }, (_, index) => ({
    _id: oid(index + 1),
    subject: "Mail " + index,
    to: "receiver+" + index + "@example.test"
  }));
  const calls = [];
  let handler;
  const model = {
    find(filter) {
      const call = { filter, sort: null, limit: null };
      calls.push(call);
      return {
        sort(order) {
          call.sort = order;
          return this;
        },
        limit(count) {
          call.limit = count;
          return this;
        },
        async lean() {
          return records
            .filter(item => !filter._id || item._id < filter._id.$lt)
            .filter(
              item =>
                !filter.$or ||
                filter.$or.some(clause =>
                  Object.entries(clause).every(([key, value]) =>
                    value instanceof RegExp ? value.test(item[key]) : value === item[key]
                  )
                )
            )
            .sort((a, b) => b._id.localeCompare(a._id))
            .slice(0, call.limit);
        }
      };
    }
  };
  new Function("router", "require", "validation", "tablePresentation", routeSource)(
    {
      get(_path, fn) {
        handler = fn;
      }
    },
    name => (name.includes("emailBatches") ? { summaries: async items => items } : model),
    validation,
    tablePresentation
  );
  async function request(query) {
    let result;
    await handler(
      { query },
      {
        apiSuccess(value) {
          result = value;
        }
      }
    );
    return result;
  }
  return { request, calls, records };
}

test("Outbox cursor returns every record once in 10-row batches", async () => {
  const { request, calls } = fixture();
  const ids = [];
  let cursor;
  do {
    const response = await request({ limit: "10", ...(cursor ? { cursor } : {}) });
    assert.ok(response.items.length <= 10);
    ids.push(...response.items.map(row => row._id));
    cursor = response.nextCursor;
  } while (cursor);
  assert.equal(ids.length, 25);
  assert.equal(new Set(ids).size, 25);
  assert.deepEqual(
    ids,
    Array.from({ length: 25 }, (_, index) => oid(25 - index))
  );
  assert.deepEqual(
    calls.map(call => call.limit),
    [11, 11, 11]
  );
  assert.deepEqual(calls[1].filter, { batchParent: null, _id: { $lt: oid(16) } });
});

test("Newer mail appearing between pages does not duplicate or skip older mail", async () => {
  const store = fixture(21);
  const first = await store.request({ limit: "10" });
  store.records.push({ _id: oid(22), subject: "New" });
  const second = await store.request({ limit: "10", cursor: first.nextCursor });
  assert.deepEqual(
    second.items.map(row => row._id),
    Array.from({ length: 10 }, (_, i) => oid(11 - i))
  );
  assert.equal(second.nextCursor, oid(2));
});

test("Legacy outbox API remains an array and cursor input is validated", async () => {
  const { request, calls } = fixture(150);
  const legacy = await request({});
  assert.ok(Array.isArray(legacy));
  assert.equal(legacy.length, 100);
  assert.equal(calls[0].limit, 100);
  await assert.rejects(
    () => request({ limit: "10", cursor: "invalid" }),
    error => error.status === 400 || error.statusCode === 400
  );
});

test("Outbox search filters the full query before cursor paging and treats metacharacters literally", async () => {
  const { request } = fixture();
  const first = await request({ q: "mail 1", limit: "3" });
  const next = await request({ q: "mail 1", limit: "3", cursor: first.nextCursor });
  assert.deepEqual(
    first.items.map(item => item.subject),
    ["Mail 19", "Mail 18", "Mail 17"]
  );
  assert.deepEqual(
    next.items.map(item => item.subject),
    ["Mail 16", "Mail 15", "Mail 14"]
  );
  assert.equal((await request({ q: "receiver+4@" })).items[0].subject, "Mail 4");
  assert.equal((await request({ q: oid(2) })).items[0].subject, "Mail 1");
  assert.deepEqual((await request({ q: ".*" })).items, []);
  await assert.rejects(
    () => request({ q: ["a", "b"] }),
    error => error.statusCode === 400
  );
});

test("Outbox UI uses shared remote cursor paging with abort and socket reload", () => {
  const ui = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin-operations.js"), "utf8");
  const outbox = ui.slice(ui.indexOf("window.renderEmailOutbox"), ui.indexOf("window.renderOperations"));
  assert.match(outbox, /App\.ui\.remoteTable\(\{/);
  assert.match(outbox, /mode: "cursor"/);
  assert.match(outbox, /limit: 10/);
  assert.match(outbox, /fetchPage: \(\{ cursor, limit, query: filters, signal \}\)/);
  assert.match(outbox, /App\.request\("\/api\/admin\/outbox\?" \+ query, \{ signal \}\)/);
  assert.match(outbox, /infinite\?\.reload\(\{ q: searchQuery \}\)/);
  assert.match(outbox, /infinite\?\.destroy\(\)/);
  assert.doesNotMatch(outbox, /App\.infiniteTable\(/);
  assert.match(outbox, /App\.socket\?\.off\("email:outbox", refresh\)/);
});
