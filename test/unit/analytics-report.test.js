"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const r = require("../../services/analyticsReport");
const jobs = require("../../services/analyticsJobs");
const now = Date.parse("2026-12-16T10:00:00+07:00");
const range = r.windowFor({ period: "custom", from: "2026-12-15T00:00", to: "2026-12-16T10:00", unit: "day" }, now);
const begin = range.start;
const source = { kind: "zalo", campaign: "demo", evidence: "campaign" };
function row(visitorId, sessionId, at, path = "/") {
  return {
    visitorId,
    sessionId,
    createdAt: new Date(at),
    host: "demo.example",
    device: "Mobile",
    statusCode: 200,
    contentPage: true,
    path,
    source
  };
}
test("analytics local windows, comparison, invalid inputs and zero denominator", () => {
  for (let i = 1; i <= 30; i++) assert.equal(require("../../services/analytics").startDate(i).days, i);
  const today = r.windowFor({ period: "1" }, now);
  assert.equal(today.end - today.start, 10 * r.hour);
  assert.equal(today.shift, r.day);
  assert.equal(r.windowFor({ compare: "week" }, now).shift, 7 * r.day);
  assert.equal(r.groups(today.start, today.end, "hour").length, 10);
  assert.throws(() => r.windowFor({ period: "custom", from: "2026-02-30T11:00", to: "2026-03-01T11:00" }, now));
  assert.throws(() => r.windowFor({ device: { $ne: null } }, now));
  assert.throws(() => r.windowFor({ period: "91" }, now));
  assert.deepEqual(r.delta(120, 100, true), { absolute: 20, percent: 20 });
  assert.deepEqual(r.delta(50, 0, true), { absolute: 50, percent: null });
  assert.equal(r.delta(0, 100, false), null);
});
test("analytics distinguishes browsers sharing IP and never sums daily uniques", () => {
  const rows = [
    ["A", "1"],
    ["A", "1"],
    ["A", "1"],
    ["B", "2"],
    ["B", "2"],
    ["A", "3"]
  ].map(([v, s], i) => ({ ...row(v, s, begin + i + (i === 5 ? r.day : 0)), ip: "127.0.0.1" }));
  const first = new Map([
    ["A", begin],
    ["B", begin - 1]
  ]);
  const d = r.aggregate(range, first, new Map(), rows);
  assert.deepEqual(
    d.series.map(b => [b.visitors, b.newVisitors, b.sessions, b.views]),
    [
      [2, 1, 2, 5],
      [1, 0, 1, 1]
    ]
  );
  assert.deepEqual([d.stats.visitors, d.stats.sessions, d.stats.views, d.stats.returning], [2, 3, 6, 1]);
  rows[5].sessionId = "1";
  assert.equal(r.aggregate(range, first, new Map(), rows).stats.sessions, 2);
  assert.equal(
    r.unionMs(
      [
        [1, 6],
        [4, 8],
        [9, 20]
      ],
      2,
      11
    ),
    8
  );
  assert.equal(
    r.unionMs(
      [
        [0, 10],
        [1, 2],
        [2, 5],
        [7, 10]
      ],
      0,
      11
    ),
    10
  );
  assert.equal(
    r.mark(d, range, { since: begin + r.day, measured: begin + r.day, intervals: [] }).series[0].missing,
    true
  );
});
test("analytics funnel uses the first acquisition and ordered successful server confirmations", () => {
  const entries = new Map(),
    rows = [];
  for (let n = 0; n < 100; n++) {
    const id = String(n),
      at = begin + n * 1000;
    entries.set(id, { source, path: "/", at, firstPageAt: at, registeredAt: n < 12 ? at + 10 : at - 1 });
    rows.push(row(id, id, at));
    if (n < 30) rows.push({ ...row(id, id, at + 1, "/auth/register"), source: { kind: "google" } });
    if (!n) rows.push({ ...row(id, id, at + 2, "/auth/register"), source: { kind: "google" } });
  }
  const d = r.aggregate(range, new Map(), entries, rows);
  assert.deepEqual([d.stats.entered, d.stats.opened, d.stats.completed, d.stats.rate], [100, 30, 12, 12]);
  assert.equal(d.channels[0].sessions, 100);
  assert.equal(d.byHit.google, 31);
  assert.equal(
    d.heat.flat().reduce((a, b) => a + b, 0),
    131
  );
  for (const key of ["source", "device", "host", "campaign", "landing", "identity", "path"]) {
    assert.equal(
      r.aggregate(
        { ...range, filters: { ...range.filters, [key]: key === "identity" ? "member" : "none" } },
        new Map(),
        entries,
        rows
      ).stats.requests,
      0
    );
  }
});
test("analytics separates responses, paginates the entire result, marks gaps and redacts CSV", () => {
  const rows = Array.from({ length: 55 }, (_, i) => row("person", "session", begin + i, "/p/" + i));
  const d = r.aggregate(range, new Map(), new Map(), rows);
  assert.equal(r.present(d, { view: "pages", page: 2 }).items.length, 5);
  assert.equal(r.present(d, { view: "pages", search: "/p/54" }).total, 1);
  assert.deepEqual(
    [200, 302, 404, 501].map(statusCode => r.status({ ...rows[0], statusCode })),
    ["views", "redirects", "errors4", "errors5"]
  );
  assert.equal(r.status({ statusCode: 200 }), "legacy");
  const marked = r.mark(d, range, { since: begin, measured: begin, intervals: [begin + 1] });
  assert.equal(marked.complete, false);
  assert.equal(marked.series[1].complete, true);
  const file = jobs.csv(marked);
  assert.doesNotMatch(file, /person|\/p\/|demo[.]example/);
});
test("analytics alert needs two closed intervals and sufficient volume, recording gaps take precedence", () => {
  const s = jobs.defaults;
  assert.equal(jobs.trend([10, 20], [40, 40], s, false), "drop");
  assert.equal(jobs.trend([10, 21], [40, 40], s, false), "normal");
  assert.equal(jobs.trend([1, 1], [29, 40], s, false), "unknown");
  assert.equal(jobs.trend([0, 0], [40, 40], s, true), "gap");
  assert.equal(jobs.normalize(s).notify, false);
  assert.equal(jobs.normalize(s).email, false);
  assert.throws(() => jobs.normalize({ ...s, drop: 101 }));
});
