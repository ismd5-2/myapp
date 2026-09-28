const test = require("node:test");
const assert = require("node:assert/strict");
const schedule = require("../../services/cronSchedule");
const http = require("../../services/cronHttp");

test("cron preview respects local timezone, weekdays and month days", () => {
  const from = new Date("2026-09-27T00:00:00.000Z");
  assert.deepEqual(schedule.preview({ type: "daily", time: "03:00", timezone: "Asia/Ho_Chi_Minh" }, from, 2), [
    "2026-09-27T20:00:00.000Z",
    "2026-09-28T20:00:00.000Z"
  ]);
  assert.equal(
    schedule.preview({ type: "weekly", time: "09:00", timezone: "UTC", weekdays: [1] }, from, 1)[0],
    "2026-09-28T09:00:00.000Z"
  );
  assert.equal(
    schedule.preview({ type: "monthly", time: "09:00", timezone: "UTC", monthDays: [31] }, from, 1)[0],
    "2026-10-31T09:00:00.000Z"
  );
});

test("cron interval and expiry do not drift", () => {
  const from = new Date("2026-09-27T00:00:00.000Z");
  assert.deepEqual(
    schedule.preview({ type: "interval", intervalMinutes: 5, expiresAt: "2026-09-27T00:11:00.000Z" }, from),
    ["2026-09-27T00:05:00.000Z", "2026-09-27T00:10:00.000Z"]
  );
  assert.throws(() => schedule.normalizeSchedule({ type: "weekly", weekdays: [] }));
  assert.throws(() => schedule.normalizeSchedule({ timezone: "Not/A_Zone" }));
});

test("HTTP job validates public HTTPS and request options", () => {
  const request = http.normalizeRequest({
    url: "https://example.com/webhook",
    method: "POST",
    headers: { Authorization: "Bearer token" },
    body: "{}"
  });
  assert.equal(request.method, "POST");
  assert.equal(request.headers.Authorization, "Bearer token");
  for (const url of ["http://example.com/", "https://localhost/", "https://127.0.0.1/", "https://example.com:8443/"]) {
    assert.throws(() => http.normalizeRequest({ url }));
  }
  assert.equal(http.isPublicAddress("10.0.0.1"), false);
  assert.equal(http.isPublicAddress("8.8.8.8"), true);
  assert.throws(() => http.normalizeRequest({ url: "https://example.com", headers: { Host: "localhost" } }));
  assert.throws(() => http.normalizeRequest({ url: "https://example.com", method: "GET", body: "payload" }));
});
