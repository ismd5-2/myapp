const test = require("node:test");
const assert = require("node:assert/strict");
const dns = require("node:dns");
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

test("cron interval supports five-second scheduling and legacy minutes", () => {
  const from = new Date("2026-09-27T00:00:00.000Z");
  assert.deepEqual(
    schedule.preview({ type: "interval", intervalSeconds: 5, expiresAt: "2026-09-27T00:00:16.000Z" }, from),
    [
      "2026-09-27T00:00:05.000Z",
      "2026-09-27T00:00:10.000Z",
      "2026-09-27T00:00:15.000Z"
    ]
  );
  assert.deepEqual(
    schedule.preview({ type: "interval", intervalMinutes: 5, expiresAt: "2026-09-27T00:11:00.000Z" }, from),
    ["2026-09-27T00:05:00.000Z", "2026-09-27T00:10:00.000Z"]
  );
  assert.throws(() => schedule.normalizeSchedule({ type: "interval", intervalSeconds: 4 }));
  assert.throws(() => schedule.normalizeSchedule({ type: "weekly", weekdays: [] }));
  assert.throws(() => schedule.normalizeSchedule({ timezone: "Not/A_Zone" }));
});

test("HTTP job accepts public HTTP/HTTPS and up to 300-second timeout", () => {
  const request = http.normalizeRequest({
    url: "http://example.com:8080/webhook",
    method: "POST",
    timeoutSeconds: 300,
    headers: { Authorization: "Bearer token" },
    body: "{}"
  });
  assert.equal(request.method, "POST");
  assert.equal(request.timeoutSeconds, 300);
  assert.equal(request.headers.Authorization, "Bearer token");

  assert.doesNotThrow(() => http.normalizeRequest({ url: "http://example.com/" }));
  assert.doesNotThrow(() => http.normalizeRequest({ url: "https://example.com/" }));
  for (const url of ["ftp://example.com/", "https://localhost/", "https://127.0.0.1/"]) {
    assert.throws(() => http.normalizeRequest({ url }));
  }
  assert.throws(() => http.normalizeRequest({ url: "https://example.com", timeoutSeconds: 301 }));
  assert.equal(http.isPublicAddress("10.0.0.1"), false);
  assert.equal(http.isPublicAddress("8.8.8.8"), true);
  assert.throws(() => http.normalizeRequest({ url: "https://example.com", headers: { Host: "localhost" } }));
  assert.throws(() => http.normalizeRequest({ url: "https://example.com", method: "GET", body: "payload" }));
});

test("custom DNS lookup returns the shape requested by modern Node networking", async () => {
  const original = dns.lookup;
  dns.lookup = (_hostname, options, callback) => {
    assert.equal(options.all, true);
    callback(null, [
      { address: "8.8.8.8", family: 4 },
      { address: "2001:4860:4860::8888", family: 6 }
    ]);
  };
  try {
    const all = await new Promise((resolve, reject) => {
      http.publicLookup("example.com", { all: true }, (error, addresses) => {
        if (error) reject(error);
        else resolve(addresses);
      });
    });
    assert.deepEqual(all, [
      { address: "8.8.8.8", family: 4 },
      { address: "2001:4860:4860::8888", family: 6 }
    ]);

    const one = await new Promise((resolve, reject) => {
      http.publicLookup("example.com", { family: 4 }, (error, address, family) => {
        if (error) reject(error);
        else resolve({ address, family });
      });
    });
    assert.deepEqual(one, { address: "8.8.8.8", family: 4 });
  } finally {
    dns.lookup = original;
  }
});
