const assert = require("node:assert/strict");
const test = require("node:test");
const statistics = require("../../examples/addons/food-order/services/statistics");
const AppError = require("../../services/appError");
test("restaurant days roll over at midnight in Vietnam, independent of server timezone", () => {
  const before = statistics.range(1, new Date("2026-10-01T16:59:59.999Z"));
  const after = statistics.range(1, new Date("2026-10-01T17:00:00.000Z"));
  assert.equal(before.start.toISOString(), "2026-09-30T17:00:00.000Z");
  assert.equal(after.start.toISOString(), "2026-10-01T17:00:00.000Z");
});
test("7/30-day restaurant reports include today and span month boundaries", () => {
  const now = new Date("2026-09-30T18:00:00Z");
  assert.equal(statistics.range(7, now).start.toISOString(), "2026-09-24T17:00:00.000Z");
  assert.equal(statistics.range(30, now).start.toISOString(), "2026-09-01T17:00:00.000Z");
  assert.equal(statistics.range(30, now).end, now);
});
test("statistics rejects unsupported/malformed periods before querying the database", async () => {
  const report = statistics({
    Order: {
      aggregate() {
        assert.fail("Invalid period reached Mongo");
      }
    },
    AppError
  });
  for (const period of ["0", "31", "7days", 7, ["7"], { $gt: 0 }])
    await assert.rejects(report({ period }), error => error.statusCode === 400);
});
