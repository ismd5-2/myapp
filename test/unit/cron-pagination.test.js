"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const validation = require("../../services/validation");
const AppError = require("../../services/appError");
const tablePresentation = require("../../services/tablePresentation");
const read = file => fs.readFileSync(path.join(__dirname, "../..", file), "utf8");
const source = read("routers/adminCron.js");
const start = source.indexOf('router.get("/cron",');
const end = source.indexOf('router.get("/cron/:id/runs",', start);
assert.ok(start >= 0 && end > start);
const route = source.slice(start, end);
const oid = value => value.toString(16).padStart(24, "0");

function fixture(records) {
  let handler;
  const calls = [];
  const model = {
    find(filter) {
      const call = { filter };
      calls.push(call);
      return {
        sort(order) {
          call.sort = order;
          return this;
        },
        limit(limit) {
          call.limit = limit;
          return this;
        },
        async lean() {
          return records
            .filter(row => {
              if (filter.task && row.task !== filter.task) return false;
              if (!filter.$or) return true;
              return (
                row.name > filter.$or[0].name.$gt ||
                (row.name === filter.$or[1].name && row._id > filter.$or[1]._id.$gt)
              );
            })
            .sort((a, b) => a.name.localeCompare(b.name) || a._id.localeCompare(b._id))
            .slice(0, call.limit ?? records.length);
        }
      };
    }
  };
  new Function("router", "CronJob", "validation", "AppError", "CRON_TASKS", "Buffer", "tablePresentation", route)(
    {
      get(_route, fn) {
        handler = fn;
      }
    },
    model,
    validation,
    AppError,
    ["backup_cleanup", "audit_cleanup", "analytics_cleanup", "http"],
    Buffer,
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

const sample = Array.from({ length: 26 }, (_, i) => ({
  _id: oid(i + 1),
  name: "Job " + String(i + 1).padStart(3, "0"),
  task: i % 3 === 0 ? "backup_cleanup" : "http"
}));

test("Cron 10-row cursor is stable and exhausts the full list", async () => {
  const api = fixture([...sample]);
  const names = [];
  let cursor;
  do {
    const result = await api.request({ limit: "10", ...(cursor ? { cursor } : {}) });
    names.push(...result.items.map(item => item.name));
    cursor = result.nextCursor;
  } while (cursor);
  assert.deepEqual(
    names,
    sample.map(item => item.name)
  );
  assert.equal(new Set(names).size, 26);
  assert.deepEqual(
    api.calls.map(call => call.limit),
    [11, 11, 11]
  );
  assert.deepEqual(api.calls[1].sort, { name: 1, _id: 1 });
});

test("Cron cursor excludes newly inserted earlier names without duplication", async () => {
  const api = fixture([...sample]);
  const first = await api.request({ limit: "10" });
  api.records.push({ _id: oid(50), name: "Job 000", task: "http" });
  const second = await api.request({ limit: "10", cursor: first.nextCursor });
  assert.deepEqual(
    second.items.map(item => item.name),
    sample.slice(10, 20).map(item => item.name)
  );
});

test("Cron task selector is server-side and bounded for website settings", async () => {
  const api = fixture([...sample]);
  const result = await api.request({ task: "backup_cleanup", limit: "1" });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].task, "backup_cleanup");
  assert.equal(api.calls[0].limit, 2);
  assert.deepEqual(api.calls[0].filter, { task: "backup_cleanup", archivedAt: null, _trash: { $exists: false } });
});

test("Invalid Cron task/cursor is rejected, legacy route preserves array", async () => {
  const api = fixture([...sample]);
  const legacy = await api.request({});
  assert.ok(Array.isArray(legacy));
  assert.equal(legacy.length, 26);
  await assert.rejects(() => api.request({ task: "unknown", limit: "10" }), { statusCode: 400 });
  await assert.rejects(() => api.request({ cursor: "!!", limit: "10" }), { statusCode: 400 });
  const malicious = Buffer.from(JSON.stringify({ name: { $gt: "" }, id: oid(5) })).toString("base64url");
  await assert.rejects(() => api.request({ cursor: malicious }), { statusCode: 400 });
});

test("Cron admin and website use managed pages and destroy history controllers", () => {
  const system = read("admin-assets/js/admin/system-cron.js");
  const website = read("admin-assets/js/admin/website.js") + read("admin-assets/js/admin/website-settings.js");
  assert.match(system, /cronInfinite = App\.ui\.dataTable\(\{/);
  assert.match(system, /tableId: "admin.cron",\s*target: body,\s*mode: "cursor"/);
  assert.match(system, /fetchPage: \(\{ page, cursor, limit, signal, numbered \}\) =>/);
  assert.match(system, /generation === cronGeneration/);
  assert.match(system, /cronInfinite\?\.destroy\(\)/);
  assert.doesNotMatch(system, /request\("\/api\/admin\/cron"\)/);
  assert.doesNotMatch(website, /siteCronJobs/);
  assert.match(website, /\/admin\?tab=retention/);
  assert.doesNotMatch(website, /request\("\/api\/admin\/cron"\)/);
});

function historyFixture(size = 23) {
  const history = Array.from({ length: size }, (_, i) => ({
    _id: oid(size - i),
    job: oid(100),
    createdAt: new Date(Date.UTC(2026, 9, 17, 12, 0, -Math.floor(i / 2))),
    status: i === 20 ? "interrupted" : "success",
    trigger: i === 20 ? "manual" : "scheduled"
  }));
  let handler;
  const start = source.indexOf('router.get("/cron/:id/runs",');
  const end = source.indexOf('router.post("/cron/preview",', start);
  assert.ok(start >= 0 && end > start);
  new Function(
    "router",
    "CronJob",
    "CronRun",
    "validation",
    "AppError",
    "Buffer",
    "tablePresentation",
    source.slice(start, end)
  )(
    {
      get(_route, fn) {
        handler = fn;
      }
    },
    { exists: async () => true },
    {
      find(filter) {
        return {
          sort() {
            return this;
          },
          limit(count) {
            this.count = count;
            return this;
          },
          async lean() {
            return history
              .filter(item => {
                if (filter.status && filter.status !== item.status) return false;
                if (filter.trigger && filter.trigger !== item.trigger) return false;
                if (!filter.$or) return true;
                const earlier = item.createdAt < filter.$or[0].createdAt.$lt;
                const sameTime = +item.createdAt === +filter.$or[1].createdAt;
                return earlier || (sameTime && item._id < filter.$or[1]._id.$lt);
              })
              .slice(0, this.count);
          }
        };
      }
    },
    validation,
    AppError,
    Buffer,
    tablePresentation
  );
  return async function request(query) {
    let data;
    await handler(
      { params: { id: oid(100) }, query },
      {
        apiSuccess(value) {
          data = value;
        }
      }
    );
    return data;
  };
}

test("Cron run history uses 10-row cursor, deterministic tie breaker and legacy array", async () => {
  const request = historyFixture();
  const filtered = await request({ limit: "10", paged: "1", status: "interrupted", trigger: "manual" });
  assert.deepEqual(
    filtered.items.map(item => item._id),
    [oid(3)]
  );
  assert.equal((await request({ paged: "1", status: "success", trigger: "manual" })).items.length, 0);
  for (const query of [{ status: "idle" }, { trigger: { $ne: "manual" } }])
    await assert.rejects(() => request({ paged: "1", ...query }), { statusCode: 400 });
  const legacy = await request({ limit: "25" });
  assert.ok(Array.isArray(legacy));
  assert.equal(legacy.length, 23);
  let cursor;
  const ids = [];
  do {
    const page = await request({ limit: "10", paged: "1", ...(cursor ? { cursor } : {}) });
    ids.push(...page.items.map(item => item._id));
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(
    ids,
    Array.from({ length: 23 }, (_, i) => oid(23 - i))
  );
  assert.equal(new Set(ids).size, 23);
  await assert.rejects(() => request({ paged: "1", cursor: "broken" }), { statusCode: 400 });
});
