const test = require("node:test");
const assert = require("node:assert/strict");
const analytics = require("../../services/tasks/analytics");
const SystemTask = require("../../models/SystemTask");

test("bounded duration percentiles use nearest-rank with documented empty behavior", () => {
  assert.equal(analytics.percentile([], 0.95), null);
  assert.equal(analytics.percentile([10, 20, 30, 40], 0.5), 20);
  assert.equal(analytics.percentile([10, 20, 30, 40], 0.95), 40);
});

test("analytics date range cannot exceed the bounded 90 day window", () => {
  const end = new Date("2026-11-25T00:00:00.000Z");
  assert.equal(
    analytics.validateRange({ from: "2026-11-01T00:00:00Z", to: end.toISOString() }).start.toISOString(),
    "2026-11-01T00:00:00.000Z"
  );
  assert.throws(() => analytics.validateRange({ from: "2026-01-01T00:00:00Z", to: end.toISOString() }), /validation/i);
});

test("analytics summarizes scoped category/status counts and bounded duration fixtures", async t => {
  const end = new Date("2026-11-25T00:00:00.000Z");
  const start = new Date(end.getTime() - 7 * 86400000);
  const captured = { countFilters: [] };
  t.mock.method(SystemTask, "aggregate", pipeline => {
    captured.pipeline = pipeline;
    return {
      allowDiskUse(value) {
        captured.allowDiskUse = value;
        return Promise.resolve([
          { _id: { category: "backup", status: "success" }, count: 7 },
          { _id: { category: "backup", status: "failed" }, count: 2 }
        ]);
      }
    };
  });
  t.mock.method(SystemTask, "find", filter => {
    captured.durationFilter = filter;
    return {
      select(fields) {
        captured.fields = fields;
        return this;
      },
      sort(value) {
        captured.sort = value;
        return this;
      },
      limit(value) {
        captured.limit = value;
        return this;
      },
      async lean() {
        return [
          { startedAt: new Date(0), finishedAt: new Date(10), attempt: 1 },
          { startedAt: new Date(0), finishedAt: new Date(20), attempt: 2 },
          { startedAt: new Date(0), finishedAt: new Date(30), attempt: 3 }
        ];
      }
    };
  });
  t.mock.method(SystemTask, "countDocuments", filter => {
    captured.countFilters.push(filter);
    return Promise.resolve(filter.parentTaskId === null ? 2 : 9);
  });

  const result = await analytics.summarize({
    from: start.toISOString(),
    to: end.toISOString(),
    filter: { category: "backup" },
    sampleLimit: 100_000
  });
  assert.equal(captured.allowDiskUse, false);
  assert.deepEqual(captured.pipeline[0].$match.category, "backup");
  assert.equal(captured.limit, 10_000);
  assert.deepEqual(captured.sort, { finishedAt: -1 });
  assert.deepEqual(captured.durationFilter.category, "backup");
  assert.equal(captured.countFilters.length, 2);
  assert.equal(result.total, 9);
  assert.equal(result.roots, 2);
  assert.equal(result.children, 7);
  assert.equal(result.durationSampleCount, 3);
  assert.deepEqual(result.durationMs, { p50: 20, p95: 30, max: 30 });
  assert.equal(result.attemptCount, 6);
  assert.deepEqual(result.countsByCategoryAndStatus.backup, { success: 7, failed: 2 });
  assert.match(result.methodology, /max 10,000/);
});
