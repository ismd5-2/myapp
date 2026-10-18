"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const createOsint = require("../../examples/addons/_shared/osint");
const AppError = require("../../services/appError");
const oid = n => n.toString(16).padStart(24, "0");

function app(size = 26) {
  const rows = Array.from({ length: size }, (_, i) => ({
    _id: oid(size - i),
    owner: "alice",
    target: "user" + i,
    status: i === size - 1 ? "running" : "completed",
    jobId: i === size - 1 ? "job-live" : "",
    createdAt: new Date(Date.UTC(2026, 9, 18, 2, 0, -Math.floor(i / 2))),
    result: { private: true }
  }));
  rows.push({ _id: "f".repeat(24), owner: "bob", status: "completed", createdAt: new Date() });
  const queries = [],
    routes = {},
    schemas = {};
  class Schema {
    constructor(definition) {
      this.definition = definition;
      this.indexes = [];
    }
    index(spec, options) {
      this.indexes.push({ spec, options });
      return this;
    }
  }
  Schema.Types = { Mixed: Object };
  const Scan = {
    find(filter) {
      const query = { filter, limit: Infinity, sort: {} };
      queries.push(query);
      return {
        sort(spec) {
          query.sort = spec;
          return this;
        },
        limit(value) {
          query.limit = value;
          return this;
        },
        async lean() {
          const filtered = rows.filter(item => {
            if (item.owner !== filter.owner) return false;
            if (filter.status?.$in && !filter.status.$in.includes(item.status)) return false;
            if (
              filter.$or &&
              !(
                item.createdAt < filter.$or[0].createdAt.$lt ||
                (+item.createdAt === +filter.$or[1].createdAt && item._id < filter.$or[1]._id.$lt)
              )
            )
              return false;
            return true;
          });
          filtered.sort((a, b) => b.createdAt - a.createdAt || b._id.localeCompare(a._id));
          return filtered.slice(0, query.limit).map(({ result, ...item }) => item);
        }
      };
    },
    async exists(filter) {
      return rows.some(row => row.owner === filter.owner && filter.status.$in.includes(row.status));
    }
  };
  const Settings = {
    findById() {
      return {
        select() {
          return this;
        },
        async lean() {
          return null;
        }
      };
    }
  };
  const host = {
    id: "osint-sherlock",
    mongoose: { Schema },
    model(name, schema) {
      schemas[name] = schema;
      return name === "Scan" ? Scan : Settings;
    },
    express: {
      Router() {
        return {
          get(path, ...handlers) {
            routes["GET " + path] = handlers.at(-1);
          },
          post() {},
          put() {},
          delete() {}
        };
      }
    },
    services: { AppError, secrets: {}, realtime: {}, jobs: { state: async () => ({ status: "running" }) }, cron: {} }
  };
  createOsint(host);
  const request = (url, user, query = {}) =>
    new Promise((resolve, reject) => {
      routes["GET " + url]({ user: { _id: user }, query }, { apiSuccess: resolve }, reject);
    });
  return { request, rows, queries, schemas };
}

test("OSINT history cursor yields all 26 scans, no duplicate at tied timestamps", async () => {
  const { request, queries } = app();
  let cursor,
    count = 0,
    pages = 0;
  const ids = [];
  do {
    const data = pages
      ? await request("/scans", "alice", { limit: "10", cursor })
      : await request("/", "alice", { limit: "10" });
    assert.ok(data.items.length <= 10);
    ids.push(...data.items.map(item => item._id));
    cursor = data.nextCursor;
    count += data.items.length;
    pages += 1;
  } while (cursor);
  assert.equal(count, 26);
  assert.equal(new Set(ids).size, 26);
  assert.equal(pages, 3);
  assert.ok(queries.some(q => q.limit === 11 && q.sort.createdAt === -1 && q.sort._id === -1));
});

test("OSINT cursor is owner scoped and resilient to new scans between pages", async () => {
  const { request, rows } = app();
  const first = await request("/", "alice", { limit: "10" });
  rows.push({ _id: oid(27), owner: "alice", status: "completed", createdAt: new Date("2026-10-18T09:00:00Z") });
  const second = await request("/scans", "alice", { limit: "10", cursor: first.nextCursor });
  assert.deepEqual(
    second.items.map(x => x._id),
    Array.from({ length: 10 }, (_, i) => oid(16 - i))
  );
  const other = await request("/", "bob", { limit: "10" });
  assert.equal(other.items.length, 1);
  assert.ok(other.items.every(item => item.owner === "bob"));
});

test("OSINT paging tracks an active scan beyond the first ten, without fetching its result", async () => {
  const { request, schemas } = app();
  const first = await request("/", "alice", { limit: "10" });
  assert.equal(first.items.length, 10);
  assert.equal(first.hasActive, true);
  assert.equal(first.provider, "notConfigured");
  assert.deepEqual(first.types, ["username"]);
  assert.ok(first.items.every(item => !Object.hasOwn(item, "result")));
  assert.equal(schemas.Scan.definition.result.select, false);
  assert.ok(
    schemas.Scan.indexes.some(index => index.spec.owner === 1 && index.spec.createdAt === -1 && index.spec._id === -1)
  );
});

test("OSINT legacy root keeps 30 item limit and old response contract", async () => {
  const { request, queries } = app(37);
  const response = await request("/", "alice");
  assert.equal(response.items.length, 30);
  assert.equal(response.nextCursor, undefined);
  assert.deepEqual(response.types, ["username"]);
  assert.equal(queries.find(query => query.limit === 30).limit, 30);
});

test("OSINT cursor rejects invalid input without performing unbounded queries", async () => {
  const { request } = app();
  for (const query of [
    { limit: "0" },
    { limit: "101" },
    { limit: "not-number" },
    { limit: "1.5" },
    { cursor: "bad+++" },
    { cursor: Buffer.from("null").toString("base64url") },
    { cursor: Buffer.from('{"at":"2026-10-18","id":"bad"}').toString("base64url") }
  ]) {
    await assert.rejects(() => request("/scans", "alice", query), { statusCode: 400 });
  }
});

test("OSINT UI uses shared 80% loader, only first refresh checks provider health", () => {
  const ui = fs.readFileSync(path.join(__dirname, "../../examples/addons/_shared/osint-ui.js"), "utf8");
  assert.match(ui, /request\("\/\?limit=10"\)/);
  assert.match(ui, /request\("\/scans\?limit=10&cursor="/);
  assert.match(ui, /historyInfinite = App\.infiniteTable\(\{/);
  assert.match(ui, /threshold: 0\.8/);
  assert.match(ui, /historyInfinite\?\.destroy\(\)/);
  assert.match(ui, /if \(!force && !refreshForced && historyInfinite && signature === historySignature\) continue;/);
  assert.match(ui, /data\.hasActive === true/);
  assert.doesNotMatch(ui, /setInterval/);
});

test("OSINT example bundle version increases to allow an explicit safe upgrade", async () => {
  const examples = require("../../services/addons/example");
  const pkg = require("../../services/addons/package");
  assert.equal((await examples.manifest("osint")).version, "1.1.0");
  assert.equal((await pkg.inspect(await examples("osint"))).manifest.version, "1.1.0");
  const catalog = await examples.list();
  assert.equal(catalog.find(item => item.id === "osint").version, "1.1.0");
  for (const name of ["osint-sherlock", "osint-spiderfoot", "osint-theharvester", "osint-amass", "osint-epieos"])
    assert.equal(require("../../examples/addons/" + name + "/addon.json").version, "1.1.0");
});
