const test = require("node:test");
const assert = require("node:assert/strict");
const matcher = require("../../services/urlBlocklistMatcher");
const listing = require("../../services/urlBlocklistListing");
const transfer = require("../../services/urlBlocklistTransfer");
const fleet = require("../../services/urlBlocklistFleet");
const expiry = require("../../services/urlBlocklistExpiry");
const { digest } = require("../../services/urlBlocklistRevision");
const { createCounter } = require("../../services/sensitivePathCounter");
const history = require("../../services/urlBlocklistHistory");
const Snapshot = require("../../models/UrlBlocklistSnapshot");
const Delivery = require("../../models/UrlBlocklistDelivery");
const statsWindow = require("../../services/urlBlocklistWindow");

test("Nginx live verification compares the worker and file with the effective revision and receipt digest", async t => {
  const bridge = require("../../services/adminHostBridge");
  const analytics = require("../../services/urlBlocklistEdgeStats");
  const now = Date.now();
  const checkedAt = Math.floor(now / 1000);
  const digest = "a".repeat(64);
  const rows = ["same_rules", "stale_worker", "changed_file", "missing", "old_helper", "bad_probe", "stale"].map(
    target => ({
      _id: target,
      target,
      layer: "nginx",
      site: "verification.example.test",
      state: "configured",
      verified: 11,
      observed: { digest, effectiveRevision: 10 }
    })
  );
  const calls = t.mock.method(bridge, "run", async (target, action, input) => {
    assert.equal(action, "nginx-blocklist-counts");
    assert.equal(input.site, "verification.example.test");
    if (target === "old_helper") return { asOf: checkedAt, hours: {} };
    return {
      configuration: {
        state: target === "missing" ? "missing" : "observed",
        revision: 10,
        digest: target === "changed_file" ? "b".repeat(64) : digest,
        worker: { revision: target === "stale_worker" ? 9 : 10, blocked: target !== "bad_probe" },
        checkedAt: target === "stale" ? checkedAt - 120 : checkedAt
      }
    };
  });
  const evidence = await analytics.nginxVerifications(rows);
  assert.deepEqual(
    [...evidence.values()].map(value => value.state),
    ["verified", "drift", "drift", "drift", "unavailable", "drift", "unavailable"]
  );
  assert.equal(evidence.get("same_rules").workerRevision, 10);
  assert.equal(evidence.get("same_rules").effectiveRevision, 10);
  assert.equal(evidence.get("same_rules").checkedAt.getTime(), checkedAt * 1000);
  await analytics.nginxVerifications(rows);
  assert.equal(calls.mock.callCount(), rows.length);
  const newer = { ...rows[0], checkedAt: new Date(now + 1000) };
  assert.equal((await analytics.nginxVerifications([newer])).get("same_rules").state, "unavailable");
});

const host = "fixture.example.test";
const rule = (id, path, patch = {}) => ({ id, host, path, method: "GET", enabled: true, layers: ["system"], ...patch });

test("prefix, one-segment wildcard and case folding preserve legacy exact semantics and method scope", () => {
  const table = matcher.compile([
    rule("legacy", "/Resource"),
    rule("prefix", "/example", { matchType: "prefix", caseSensitive: false }),
    rule("wildcard", "/example/*/item", { matchType: "wildcard" }),
    rule("exact", "/example/a/item")
  ]);
  assert.equal(matcher.findMatch(host, "GET", "/Resource?query", table)?.id, "legacy");
  assert.equal(matcher.findMatch(host, "GET", "/resource", table), null);
  assert.equal(matcher.findMatch(host, "GET", "/Resource/", table), null);
  assert.equal(matcher.findMatch(host, "GET", "/example/a/item", table)?.id, "exact");
  assert.equal(matcher.findMatch(host, "GET", "/example/b/item", table)?.id, "wildcard");
  assert.equal(matcher.findMatch(host, "GET", "/EXAMPLE/b/item", table)?.id, "prefix");
  assert.equal(matcher.findMatch(host, "GET", "/example/b/c/item", table)?.id, "prefix");
  assert.equal(matcher.findMatch(host, "POST", "/example/b/item", table), null);
  assert.equal(matcher.findMatch(host, "GET", "/example-other", table), null);
  assert.equal(matcher.findMatch(host, "GET", "/example//other", table), null);
  assert.equal(matcher.findMatch(host, "GET", "/example/../example", table), null);
  assert.equal(matcher.findMatch(host, "GET", "http://another.test/example", table), null);
  assert.equal(matcher.validRulePath("/example/**", "wildcard"), false);
  assert.equal(matcher.validRulePath("/example/*/*", "wildcard"), false);
  assert.equal(matcher.validRulePath("/example", "regex"), false);
});

test("a scoped star matches one or more literal-path characters within a single segment", () => {
  const wildcard = { matchType: "wildcard" };
  const table = matcher.compile(
    [
      rule("php", "/wp-*.php", wildcard),
      rule("folded", "/files/Report-*.JSON/raw", { ...wildcard, caseSensitive: false }),
      rule("whole", "/files/*/raw", wildcard),
      rule("suffix", "/files/*.json/raw", wildcard),
      rule("literal", "/files/report-one.json/raw"),
      rule("protected", "/check*out", wildcard)
    ],
    [rule("exception", "/wp-public.php")]
  );
  assert.equal(
    matcher.findMatch(host, "GET", "https://FIXTURE.EXAMPLE.TEST:443/wp-login.php?sample=1", table)?.id,
    "php"
  );
  assert.equal(matcher.findMatch(host, "GET", "/files/report-one.json/raw", table)?.id, "literal");
  assert.equal(matcher.findMatch(host, "GET", "/FILES/REPORT-TWO.JSON/RAW", table)?.id, "folded");
  assert.equal(matcher.findMatch(host, "GET", "/files/other.json/raw", table)?.id, "suffix");
  assert.equal(matcher.findMatch(host, "GET", "/files/other.txt/raw", table)?.id, "whole");
  for (const path of [
    "/wp-.php",
    "/wp-one/two.php",
    "/wp-one.php/",
    "/wp-one.php//",
    "/wp-%6fne.php",
    "/wp-é.php",
    "/wp-public.php",
    "/checkout"
  ]) {
    assert.equal(matcher.findMatch(host, "GET", path, table), null, path);
  }
  assert.equal(matcher.findMatch(host, "POST", "/wp-login.php", table), null);
  for (const path of ["/*", "/*/file", "/files/t**.php", "/files/t*.*/raw", "/files/a*%20", "//wp-*.php"])
    assert.equal(matcher.validRulePath(path, "wildcard"), false, path);
  assert.equal(matcher.edgeCompatible(rule("unsupported", "/wp-*.php", wildcard)), false);
  assert.equal(matcher.partialWildcard(rule("legacy", "/files/*/raw", wildcard)), false);
  assert.equal(matcher.validRulePath("/" + "a".repeat(502) + "/*", "wildcard"), true);
  assert.equal(matcher.validRulePath("/" + "a".repeat(503) + "/*", "wildcard"), false);
});

test("temporary rules stop matching on the millisecond boundary and whitelist scope is exact", () => {
  const expiresAt = "2026-01-01T00:00:00.123Z";
  const ruleDate = Date.parse(expiresAt);
  const table = matcher.compile(
    [
      rule("temporary", "/example", { matchType: "prefix", expiresAt, method: "*" }),
      rule("protected", "/api", { matchType: "prefix" }),
      rule("wildcard", "/.well-known/*", { matchType: "wildcard" })
    ],
    [rule("allowed", "/example/allowed", { method: "POST" })]
  );
  assert.equal(matcher.matches(host, "GET", "/api/system/ready", table), false);
  assert.equal(matcher.matches(host, "GET", "/.well-known/url-blocklist-probe", table), false);
  assert.equal(matcher.findMatch(host, "GET", "/example/allowed", table, ruleDate - 1)?.id, "temporary");
  assert.equal(matcher.findMatch(host, "POST", "/example/allowed", table, ruleDate - 1), null);
  assert.equal(matcher.findMatch(host, "POST", "/example/allowed/", table, ruleDate - 1)?.id, "temporary");
  assert.equal(matcher.findMatch(host, "GET", "/example", table, ruleDate), null);
});

test("DataTables paging searches the whole snapshot, reports accurate counts and validates request parameters", () => {
  const snapshot = {
    _id: 7,
    rules: Array.from({ length: 101 }, (_, index) =>
      rule(String(index), "/fixture-" + String(index).padStart(3, "0"), {
        note: index > 50 ? "Custom label" : "",
        layers: index > 70 ? ["nginx"] : ["system"]
      })
    )
  };
  const page = listing.list(snapshot, { draw: "4", start: "25", length: "10", q: "custom", sort: "path" });
  assert.equal(page.draw, 4);
  assert.equal(page.recordsTotal, 101);
  assert.equal(page.recordsFiltered, 50);
  assert.equal(page.data[0].path, "/fixture-076");
  assert.equal(page.data.length, 10);
  assert.equal(listing.list(snapshot, { layer: "nginx", q: "fixture" }).recordsFiltered, 30);
  for (const invalid of [{ length: "-1" }, { start: "1e2" }, { sort: "$where" }, { "search[regex]": "true" }])
    assert.throws(() => listing.list(snapshot, invalid), /validation/);
});

test("expiry cleanup retains the rule and its expiry, is idempotent and respects a renewal", () => {
  const now = Date.now();
  const expired = rule("expired", "/fixture-expired", { expiresAt: new Date(now), source: "automatic" });
  const edge = rule("edge", "/fixture-edge", { expiresAt: new Date(now - 100), layers: ["nginx"] });
  const renewed = rule("renewed", "/fixture-renewed", { expiresAt: new Date(now + 1000) });
  assert.equal(expiry.next([expired, edge, renewed]), now - 100);
  const changed = expiry.apply([expired, edge, renewed], now);
  assert.deepEqual(changed.expired, ["expired", "edge"]);
  assert.equal(changed.rules[0].enabled, false);
  assert.deepEqual(changed.rules[0].expiredAt, expired.expiresAt);
  assert.equal(changed.rules[1].enabled, false);
  assert.equal(expiry.pendingForTarget([edge, renewed], host, "nginx", now), true);
  assert.equal(expiry.pendingForTarget(changed.rules, host, "nginx", now), false);
  assert.equal(changed.rules[2], renewed);
  assert.deepEqual(expiry.apply(changed.rules, now).expired, []);
  assert.deepEqual(listing.summarize([changed.rules[0], renewed], now).total, {
    total: 2,
    active: 1,
    disabled: 0,
    expired: 1,
    automatic: 1,
    manual: 1
  });
});

test("CSV round-trip escapes formula cells and export omits unrelated fields", () => {
  for (const note of [" leading text", "\t=SUM(1)", "=1+1", "@name", "'literal", 'line, "quoted"\nsecond']) {
    const item = rule("fixture", "/csv", { note, privateCredential: "local-fixture" });
    const csv = transfer.encode("csv", [item]).data;
    assert.doesNotMatch(csv, /privateCredential|local-fixture/);
    assert.equal(transfer.decode({ format: "csv", content: csv }).rows[0].value.note, note);
    if (note === "=1+1") assert.match(csv, /"'=1\+1"/);
  }
  assert.equal(transfer.decode({ format: "csv", content: "broken" }).errors[0].row, 1);
  assert.equal(transfer.decode({ format: "json", content: '[{"credential":"fictional"}]' }).errors[0].row, 1);
  assert.throws(() => transfer.decode({ format: "txt", content: "x".repeat(transfer.LIMIT + 1) }), /validation/);
});

test("Fleet requires a nonempty membership and rejects old, stale or divergent heartbeats", () => {
  const local = { ready: true, verified: 2, digest: "abc", capability: 2 };
  const fresh = { lastSeenAt: new Date(), urlBlocklist: local };
  assert.equal(fleet.observed([], 2, "abc", local).state, "inventory_unconfirmed");
  assert.equal(fleet.observed([fresh], 2, "abc", local).state, "observed_in_sync");
  for (const node of [
    { ...fresh, lastSeenAt: new Date(Date.now() - 60000) },
    { ...fresh, urlBlocklist: { ...local, capability: 1 } },
    { ...fresh, urlBlocklist: { ...local, digest: "stale" } }
  ])
    assert.equal(fleet.observed([fresh, node], 2, "abc", local).state, "pending");
  assert.equal(
    digest({ _id: 1, rules: [{ id: "a", path: "/x" }] }),
    digest({ _id: 1, rules: [{ path: "/x", id: "a" }] })
  );
});

test("Redis outage counter is bounded, claims on hit 11 and starts fresh after expiry and recovery", async () => {
  let now = 10000;
  let healthy = false;
  const counter = createCounter({
    localLimit: 1,
    deadlineMs: 50,
    clock: () => now,
    execute: async (_namespace, _script, _keys, _args, options) => {
      assert.equal(options.deadlineMs, 50);
      if (!healthy) throw new Error("fixture unavailable");
      return 1;
    }
  });
  for (let n = 0; n < 10; n++) assert.equal(await counter.hit("192.0.2.1"), false);
  assert.equal(await counter.hit("192.0.2.2"), false);
  assert.equal(await counter.hit("192.0.2.1"), true);
  assert.equal(await counter.hit("192.0.2.1"), false);
  assert.equal(counter.status().dropped, 1);
  assert.equal(counter.status().source, "local");
  assert.equal(counter.status().redisErrors, 1);
  assert.ok(counter.status().localHits > 0);
  now += 600000;
  assert.equal(await counter.hit("192.0.2.2"), false);
  healthy = true;
  now += 1001;
  assert.equal(await counter.hit("192.0.2.2"), false);
  assert.equal(counter.status().source, "redis");
  assert.equal(counter.status().localWindows, 0);
});

test("a brief Redis timeout uses a bounded single recovery probe", async () => {
  let now = 1000;
  const outcomes = [];
  const counter = createCounter({
    clock: () => now,
    execute: (_namespace, _script, _keys, _args, options) =>
      new Promise((resolve, reject) => outcomes.push({ resolve, reject, deadlineMs: options.deadlineMs }))
  });
  const first = counter.hit("192.0.2.1");
  assert.equal(outcomes[0].deadlineMs, 200);
  outcomes[0].reject(Object.assign(new Error("fixture redis timeout"), { code: "CACHE_REDIS_TIMEOUT" }));
  assert.equal(await first, false);
  now += 49;
  assert.equal(await counter.hit("192.0.2.2"), false);
  assert.equal(outcomes.length, 1);
  now++;
  const recovery = counter.hit("192.0.2.1");
  assert.equal(await counter.hit("192.0.2.2"), false);
  assert.equal(outcomes.length, 2);
  outcomes[1].resolve(2);
  assert.equal(await recovery, true);
  assert.equal(counter.status().source, "redis");
  assert.equal(counter.status().redisTimeouts, 1);
  assert.equal(counter.status().localWindows, 0);
});

test("history deletion revalidates the selected revisions and preserves pins and references", async t => {
  const previous = process.env.URL_BLOCKLIST_V2_RETENTION_DELETE;
  t.after(() => {
    if (previous === undefined) delete process.env.URL_BLOCKLIST_V2_RETENTION_DELETE;
    else process.env.URL_BLOCKLIST_V2_RETENTION_DELETE = previous;
  });
  const current = { _id: 1010, restoredFrom: 10, intents: [{ revision: 20 }] };
  const now = Date.parse("2026-12-08T00:00:00Z");
  const old = new Date(Date.parse("2026-01-01T00:00:00Z"));
  const query = rows => {
    const chain = {
      select: () => chain,
      sort: () => chain,
      limit: () => chain,
      lean: () => chain,
      maxTimeMS: async () => rows
    };
    return chain;
  };
  t.mock.method(Delivery, "find", () => query([{ desired: 30, verified: 40 }]));
  t.mock.method(Snapshot, "find", filter => {
    if (!filter)
      return query([
        { _id: 1010, restoredFrom: 10 },
        { _id: 1009, restoredFrom: 45 }
      ]);
    if ("restoredFrom" in filter) return query([{ restoredFrom: 50 }]);
    assert.equal(filter.pinnedAt, null);
    assert.ok(filter.createdAt.$lt.getTime() < now);
    for (const protectedId of [10, 20, 30, 40, 45, 50, 1009, 1010]) assert.ok(filter._id.$nin.includes(protectedId));
    return query([{ _id: 60, createdAt: old }]);
  });
  process.env.URL_BLOCKLIST_V2_RETENTION_DELETE = "false";
  await assert.rejects(history.planDeletion(current, [60], now), /retention_disabled/);
  process.env.URL_BLOCKLIST_V2_RETENTION_DELETE = "true";
  await assert.rejects(history.planDeletion(current, [60, 60], now), /validation/);
  await assert.rejects(history.planDeletion(current, [10, 60], now), /conflict/);
  const filter = await history.planDeletion(current, [60], now);
  assert.deepEqual(filter._id.$in, [60]);
  assert.equal(filter.pinnedAt, null);
  await assert.rejects(history.planDeletion({ ...current, holds: [{}] }, [60], now), /conflict/);
});

test("capacity reports account and snapshot byte limits independently of rule count", () => {
  const capacity = require("../../services/urlBlocklistCapacity");
  const text = "Đ".repeat(128);
  const record = { _id: 8, rules: [rule("fixture", "/fixture", { note: text })] };
  const budget = capacity.snapshotBudget(record);
  assert.equal(budget.used, require("bson").calculateObjectSize(record));
  assert.equal(budget.limit, 8 * 1024 * 1024);
  assert.equal(budget.remaining, budget.limit - budget.used);
  assert.equal(
    capacity.snapshotBudget({ ...record, rules: [rule("fixture", "/fixture", { note: "D".repeat(128) })] }).used,
    budget.used - 128
  );
  const oversized = { note: "x".repeat(budget.limit) };
  assert.ok(capacity.snapshotBudget(oversized).remaining < 0);
  const policy = { total: 10, hosts: [{ host, autoLimit: 0 }] };
  const report = capacity.report(Array(9).fill(record.rules[0]), policy, [host]);
  assert.equal(report.total.percent, 90);
  assert.equal(report.hosts[0].limit, 10);
  assert.equal(report.hosts[0].autoLimit, 0);
});

test("capacity has no default rule ceiling and keeps configured quotas", () => {
  const capacity = require("../../services/urlBlocklistCapacity");
  const rules = Array.from({ length: 1200 }, (_, index) => rule(String(index), "/bulk/" + index));
  assert.deepEqual(capacity.report(rules).total, { used: 1200, limit: null, percent: null });
  assert.doesNotThrow(() => capacity.validate(rules));
  const explicit = capacity.configure({ total: 1500, hosts: [{ host, limit: null, autoLimit: 0 }] }, [host]);
  assert.equal(capacity.report(rules, explicit).hosts[0].limit, 1500);
  assert.throws(
    () => capacity.validate([...rules, { ...rules[0], source: "automatic" }], explicit),
    /capacity_exhausted/
  );
  assert.throws(() => capacity.validate(rules, { total: 250 }), /capacity_exhausted/);
  const csv = transfer.encode("csv", rules).data;
  assert.equal(transfer.decode({ format: "csv", content: csv }).rows.length, rules.length);
});

test("blocklist bins follow the website calendar unless a whole-hour source crosses midnight", () => {
  const now = Date.parse("2026-11-02T19:30:00Z");
  const utc = statsWindow(now, "7d");
  const vietnam = statsWindow(now, "7d", "Asia/Ho_Chi_Minh");
  assert.equal(utc.days.at(-1).day, "2026-11-02");
  assert.equal(vietnam.days.at(-1).day, "2026-11-03");
  assert.equal(vietnam.days.at(-1).start, Date.parse("2026-11-02T17:00:00Z"));
  const newYork = statsWindow(now, "7d", "America/New_York");
  const sunday = newYork.days.at(-2);
  assert.equal(sunday.day, "2026-11-01");
  assert.equal(sunday.end - sunday.start, 25 * 3600000);
  assert.deepEqual(statsWindow(now, "7d", "Asia/Kathmandu"), utc);
  assert.deepEqual(statsWindow(now, "24h", "America/New_York").bins, statsWindow(now, "24h").bins);
});

test("blocklist site totals use hourly counters, keeping legacy UTC day and rule totals", async t => {
  const policy = require("../../services/urlBlocklist");
  const edges = require("../../services/urlBlocklistEdgeStats");
  const cache = require("../../services/cache");
  const now = Date.parse("2026-12-31T17:30:00Z");
  const hour = Math.floor(now / 3600000);
  const day = Math.floor(hour / 24);
  t.mock.timers.enable({ apis: ["Date"], now });
  const previous = globalThis.configs;
  const enabled = process.env.URL_BLOCKLIST_V2_STATS;
  t.after(() => {
    globalThis.configs = previous;
    if (enabled === undefined) delete process.env.URL_BLOCKLIST_V2_STATS;
    else process.env.URL_BLOCKLIST_V2_STATS = enabled;
  });
  globalThis.configs = { site_time_zone: "Asia/Ho_Chi_Minh", site_url: "https://" + host };
  process.env.URL_BLOCKLIST_V2_STATS = "true";
  for (const name of ["cloudflare", "nginx"]) t.mock.method(edges, name, async () => ({ state: "unavailable" }));
  t.mock.method(cache, "redisStatus", () => ({ connected: true }));
  t.mock.method(cache, "runSharedScript", async (_namespace, _script, keys) =>
    keys.map(key => {
      if (key === day) return [JSON.stringify([host, "rule", "GET"]), "9"];
      if (key === "hours-" + day)
        return [
          JSON.stringify([host, hour - 1]),
          "2",
          JSON.stringify([host, hour]),
          "7",
          JSON.stringify(["other.test", hour]),
          "10"
        ];
      return [];
    })
  );
  const utc = await policy.stats({ host });
  const local = await policy.stats({ host, calendar: "site", period: "24h" });
  assert.equal(utc.dailyTimeZone, "UTC");
  assert.equal(utc.system.series.at(-1).count, 9);
  assert.equal(local.dailyTimeZone, "Asia/Ho_Chi_Minh");
  assert.deepEqual(
    local.system.series.slice(-3).map(point => point.count),
    [null, 2, 7]
  );
  assert.deepEqual(
    local.system.hourly.slice(-2).map(point => point.count),
    [2, 7]
  );
  assert.deepEqual(local.system.top, utc.system.top);
});

test("Cloudflare aggregates only owned block IDs and aligns 24h and 7d buckets", async t => {
  const provider = require("../../services/cloudflareDefense");
  const analytics = require("../../services/urlBlocklistEdgeStats");
  const zoneId = "a".repeat(32);
  const id = "b".repeat(32);
  const ignore = "c".repeat(32);
  const now = Date.parse("2026-12-09T04:00:00.000Z") + 500;
  const row = {
    _id: "cloudflare:" + host,
    state: "configured",
    target: zoneId,
    owner: "managed",
    observed: {
      analyticsSince: new Date("2026-12-09T02:00:00Z"),
      rules: [
        { id, ref: "managed_1", action: "block" },
        { id: ignore, ref: "manual", action: "block" }
      ]
    }
  };
  t.mock.method(provider, "settings", () => ({ enabled: true, hasToken: true, zoneId }));
  t.mock.method(Delivery, "find", () => ({
    select() {
      return this;
    },
    lean() {
      return this;
    },
    async maxTimeMS() {
      return [row];
    }
  }));
  const request = t.mock.method(provider, "request", async (path, { body }) => {
    assert.equal(path, "/graphql");
    assert.ok(body.query.includes("firewallEventsAdaptiveByTimeGroups"));
    assert.ok(body.query.includes("clientRequestHTTPHost:" + JSON.stringify(host)));
    assert.ok(body.query.includes('action:"block"'));
    assert.ok(body.query.includes(JSON.stringify([id])));
    assert.ok(!body.query.includes(ignore));
    return {
      viewer: {
        zones: [
          {
            firewallEventsAdaptiveByTimeGroups: [
              { count: 6, dimensions: { datetimeHour: "2026-12-09T03:00:00Z" } },
              { count: 5, dimensions: { datetimeHour: "2026-12-09T04:00:00Z" } }
            ]
          }
        ]
      }
    };
  });
  const hourly = await analytics.cloudflare([host], now, "24h");
  assert.equal(hourly.estimated, true);
  assert.equal(hourly.hourly.length, 24);
  assert.deepEqual(
    hourly.hourly.slice(-3).map(point => point.count),
    [0, 6, 5]
  );
  assert.equal(hourly.hourly.at(-4).count, null);
  assert.equal(hourly.hourly.at(-3).coverage, "complete");
  assert.equal(hourly.hourly.at(-1).coverage, "partial");
  await analytics.cloudflare([host], now + 1000, "24h");
  assert.equal(request.mock.callCount(), 1);
  const daily = await analytics.cloudflare([host], now, "7d");
  assert.equal(daily.series.length, 7);
  assert.equal(daily.series.at(-1).count, 11);
  const local = await analytics.cloudflare([host], now, "7d", statsWindow(now, "7d", "America/Caracas"));
  assert.deepEqual(
    local.series.slice(-2).map(point => point.count),
    [6, 5]
  );
  const combined = await analytics.cloudflare([host, "offline.example.test"], now, "24h");
  assert.equal(combined.hourly.at(-3).count, null);
  assert.equal(combined.hourly.at(-2).count, 6);
  assert.equal(combined.hourly.at(-2).coverage, "partial");
  assert.equal(combined.expectedSources, 2);
  delete row.observed.analyticsSince;
  const olderReceipt = await analytics.cloudflare([host], now, "24h");
  assert.equal(olderReceipt.hourly.at(-3).count, null);
  assert.equal(olderReceipt.hourly.at(-2).coverage, "partial");
  row.pending = { revision: 2 };
  assert.deepEqual(await analytics.cloudflare([host], now, "24h"), {
    state: "unavailable",
    reason: "edge_readback_missing"
  });
});

test("Nginx fills zeros only for closed intervals with a verified, uninterrupted collector", async t => {
  const analytics = require("../../services/urlBlocklistEdgeStats");
  const bridge = require("../../services/adminHostBridge");
  const now = Date.now();
  const hour = Math.floor(now / 3600000);
  const site = "coverage-nginx.example.test";
  const digest = "d".repeat(64);
  const row = {
    site,
    layer: "nginx",
    target: "coverage-fixture",
    state: "configured",
    verified: 9,
    checkedAt: new Date((hour - 2) * 3600000),
    observed: { digest }
  };
  t.mock.method(Delivery, "find", () => ({
    select() {
      return this;
    },
    limit() {
      return this;
    },
    lean() {
      return this;
    },
    async maxTimeMS() {
      return [row];
    }
  }));
  t.mock.method(bridge, "run", async () => ({
    asOf: Math.floor(now / 1000),
    coverageSince: (hour - 2) * 3600,
    hours: { [hour - 3]: 3 },
    configuration: {
      state: "observed",
      revision: 9,
      digest,
      checkedAt: Math.floor(now / 1000),
      worker: { revision: 9, blocked: true }
    }
  }));
  const result = await analytics.nginx([site], now, "24h");
  assert.deepEqual(
    result.hourly.slice(-5).map(point => [point.count, point.coverage]),
    [
      [null, "unknown"],
      [3, "partial"],
      [0, "complete"],
      [0, "complete"],
      [null, "unknown"]
    ]
  );
  const combined = await analytics.nginx([site, "no-collector.example.test"], now, "24h");
  assert.equal(combined.hourly.at(-2).count, null);
  assert.equal(combined.hourly.at(-4).count, 3);
  assert.equal(combined.availableSources, 1);
  assert.equal(combined.expectedSources, 2);
});
