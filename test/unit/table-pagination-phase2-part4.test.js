"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const AppError = require("../../services/appError");
const validation = require("../../services/validation");
const read = file => fs.readFileSync(path.join(__dirname, "../..", file), "utf8");

function configRoute(records) {
  const file = read("routers/config.js");
  const start = file.indexOf('router.get("/",');
  const end = file.indexOf('router.get("/:key",', start);
  assert.ok(start >= 0 && end > start);
  let handler;
  new Function("router", "Config", "configService", "validation", "AppError", file.slice(start, end))(
    {
      get(_path, fn) {
        handler = fn;
      }
    },
    {
      find(filter = {}) {
        return {
          sort() {
            return this;
          },
          limit(n) {
            this.limitValue = n;
            return this;
          },
          async lean() {
            return records
              .filter(row => !filter.key || row.key > filter.key.$gt)
              .slice(0, this.limitValue || records.length);
          }
        };
      }
    },
    { maskConfig: row => ({ key: row.key, masked: Boolean(row.secret), value: row.secret ? "" : row.value }) },
    validation,
    AppError
  );
  return query =>
    new Promise((resolve, reject) => {
      handler({ query }, { apiSuccess: resolve }, reject);
    });
}

test("Configs return 10 sorted masked records per cursor, preserve legacy array", async () => {
  const records = Array.from({ length: 27 }, (_, i) => ({
    key: "key_" + String(i + 1).padStart(2, "0"),
    secret: i % 2 === 0,
    value: "raw"
  }));
  const request = configRoute(records);
  const legacy = await request({});
  assert.ok(Array.isArray(legacy));
  assert.equal(legacy.length, 27);
  assert.ok(legacy.every(row => !row.masked || row.value === ""));
  const keys = [];
  let cursor;
  do {
    const page = await request({ limit: "10", ...(cursor ? { cursor } : {}) });
    keys.push(...page.items.map(row => row.key));
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(
    keys,
    records.map(row => row.key)
  );
  for (const query of [{ limit: "999" }, { cursor: "" }, { cursor: "x".repeat(201), limit: "10" }])
    await assert.rejects(() => request(query), { statusCode: 400 });
});

function addonRoute(records) {
  const file = read("routers/addons.js");
  const start = file.indexOf('administration.get("/",');
  const end = file.indexOf('administration.get("/compatibility",', start);
  assert.ok(start >= 0 && end > start);
  let handler;
  new Function("administration", "Addon", "manager", "AppError", file.slice(start, end))(
    {
      get(_path, fn) {
        handler = fn;
      }
    },
    {
      find(filter = {}) {
        return {
          sort() {
            return this;
          },
          limit(n) {
            this.limitValue = n;
            return this;
          },
          async lean() {
            return records
              .filter(row => !filter._id || row._id > filter._id.$gt)
              .slice(0, this.limitValue || records.length);
          }
        };
      }
    },
    { adminView: row => ({ _id: row._id, name: row.name, secret: undefined }) },
    AppError
  );
  return async query => {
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
  };
}

test("Addon cursor pages never duplicate and legacy callers remain compatible", async () => {
  const records = Array.from({ length: 24 }, (_, i) => ({ _id: "addon_" + String(i + 1).padStart(2, "0") }));
  const request = addonRoute(records);
  assert.equal((await request({})).length, 24);
  let cursor;
  const ids = [];
  do {
    const result = await request({ limit: "10", ...(cursor ? { cursor } : {}) });
    ids.push(...result.items.map(x => x._id));
    cursor = result.nextCursor;
  } while (cursor);
  assert.deepEqual(
    ids,
    records.map(x => x._id)
  );
  for (const query of [{ limit: "101" }, { cursor: ["a", "b"], limit: "10" }])
    await assert.rejects(() => request(query), { statusCode: 400 });
});

test("Website DataTables and the addon and webhook pagers clean up their owners", () => {
  const website = read("admin-assets/js/admin/config-center.js");
  const addon = read("admin-assets/js/addon-manager.js");
  const addonModule = read("admin-assets/js/admin/addons.js");
  const webhooks = read("admin-assets/js/webhooks.js");
  assert.match(website, /\/api\/admin\/configs\/center/);
  assert.match(website, /itemPager = App\.ui\.dataTable/);
  assert.match(website, /tableId: "admin.configs"/);
  assert.match(website, /itemPager\?\.destroy\(\)/);
  assert.match(addon, /App\.request\("\/api\/admin\/addons\?" \+ query, \{ signal \}\)/);
  assert.match(addon, /listInfinite = App\.ui\.remoteTable/);
  assert.match(addon, /mode: "cursor"/);
  assert.match(addon, /limit: 10/);
  assert.doesNotMatch(addon, /listInfinite = App\.infiniteTable/);
  assert.match(addon, /listInfinite\?\.destroy\(\)/);
  assert.match(addonModule, /addonCleanup\?\.\(\)/);
  assert.match(webhooks, /deliveryInfinite = App\.ui\.dataTable/);
  assert.match(webhooks, /numbered \? \{ page \} : \{ paged: "1"/);
  assert.match(webhooks, /return request\("\/deliveries\?" \+ params, \{ signal \}\)/);
  assert.match(webhooks, /optionGeneration \+= 1/);
  assert.match(webhooks, /deliveryInfinite\?\.destroy\(\)/);
  assert.doesNotMatch(webhooks, /pagination\.append\(prev/);
});

function webhookLogs(records) {
  const source = read("services/webhooks.js");
  const start = source.indexOf("async function logs(query = {}) {");
  const end = source.indexOf("async function detail(id) {", start);
  assert.ok(start >= 0 && end > start);
  const calls = [];
  const Delivery = {
    find(filter) {
      const call = { filter, limit: 100, skip: 0 };
      calls.push(call);
      return {
        sort() {
          return this;
        },
        limit(value) {
          call.limit = value;
          return this;
        },
        skip(value) {
          call.skip = value;
          return this;
        },
        select() {
          return this;
        },
        async lean() {
          return records
            .filter(item => {
              if (filter.status && item.status !== filter.status) return false;
              if (filter.endpoint && item.endpoint !== filter.endpoint) return false;
              if (filter.$or)
                return (
                  item.createdAt < filter.$or[0].createdAt.$lt ||
                  (+item.createdAt === +filter.$or[1].createdAt && item._id < filter.$or[1]._id.$lt)
                );
              return true;
            })
            .sort((a, b) => b.createdAt - a.createdAt || b._id.localeCompare(a._id))
            .slice(call.skip, call.skip + call.limit);
        }
      };
    },
    async countDocuments(filter) {
      return records.filter(item => !filter.status || item.status === filter.status).length;
    }
  };
  const logs = new Function(
    "Delivery",
    "validation",
    "AppError",
    "Buffer",
    "tablePresentation",
    source.slice(start, end) + "return logs;"
  )(Delivery, validation, AppError, Buffer, require("../../services/tablePresentation"));
  return { logs, records, calls };
}

test("Webhook log cursor returns all records with stable timestamp/ID order", async () => {
  const stamp = index => new Date(Date.UTC(2026, 9, 18, 7, 0, -Math.floor(index / 2)));
  const records = Array.from({ length: 25 }, (_, i) => ({
    _id: (25 - i).toString(16).padStart(24, "0"),
    createdAt: stamp(i),
    status: i % 2 ? "delivered" : "failed"
  }));
  const data = webhookLogs(records);
  let cursor;
  const ids = [];
  do {
    const page = await data.logs({ paged: "1", limit: "10", ...(cursor ? { cursor } : {}) });
    ids.push(...page.items.map(item => item._id));
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(
    ids,
    records.map(item => item._id)
  );
  assert.deepEqual(
    data.calls.map(call => call.limit),
    [11, 11, 11]
  );
  const first = await data.logs({ paged: "1", limit: "10", status: "failed" });
  assert.ok(first.items.every(item => item.status === "failed"));
});

test("Webhook cursor ignores newer inserts; legacy page API still returns total", async () => {
  const records = Array.from({ length: 22 }, (_, i) => ({
    _id: (22 - i).toString(16).padStart(24, "0"),
    createdAt: new Date(Date.UTC(2026, 9, 18, 7, 0, -i)),
    status: "delivered"
  }));
  const { logs } = webhookLogs(records);
  const first = await logs({ paged: "1", limit: "10" });
  records.push({ _id: "f".repeat(24), createdAt: new Date("2026-10-18T07:00:01.000Z"), status: "failed" });
  const second = await logs({ paged: "1", limit: "10", cursor: first.nextCursor });
  assert.deepEqual(
    second.items.map(item => item._id),
    records.slice(10, 20).map(item => item._id)
  );
  const legacy = await logs({ page: "2" });
  assert.equal(legacy.page, 2);
  assert.equal(legacy.limit, 20);
  assert.equal(legacy.total, 23);
  assert.equal(legacy.items.length, 3);
  for (const query of [{ limit: "101", paged: "1" }, { paged: "1", cursor: "!!!" }, { page: "-1" }])
    await assert.rejects(() => logs(query), { statusCode: 400 });
});
