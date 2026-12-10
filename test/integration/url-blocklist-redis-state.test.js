const assert = require("node:assert/strict");
const test = require("node:test");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");

const redisUrl = process.env.URL_BLOCKLIST_TEST_REDIS;
if (redisUrl) assert.match(redisUrl, /^redis:\/\/127\.0\.0\.1:\d+$/);

test(
  "Redis revision publication and signal leases stay monotonic under concurrent workers",
  {
    skip: !redisUrl && "requires URL_BLOCKLIST_TEST_REDIS",
    timeout: 15000
  },
  async t => {
    process.env.CACHE_DRIVER = "redis";
    process.env.REDIS_URL = redisUrl;
    process.env.REDIS_PREFIX = "url_blocklist_state_" + randomUUID();
    const cache = require("../../services/cache");
    const revisions = require("../../services/urlBlocklistRevision");
    const { createQueue } = require("../../services/urlBlocklistSignals");
    await cache.init();
    t.after(() => cache.stop());
    assert.equal(cache.redisStatus().connected, true);

    await t.test(
      "uses the runtime statistics flag, buffers during a Redis outage and honors an env override",
      async () => {
        const stats = require("../../services/urlBlocklistStats");
        const original = process.env.URL_BLOCKLIST_V2_STATS;
        const key = "url_blocklist.statistics";
        const rule = { host: "rollout.example.test", id: "rule-rollout" };
        const now = Date.parse("2026-12-08T12:10:00Z");
        try {
          delete process.env.URL_BLOCKLIST_V2_STATS;
          stats.hit(rule, "GET", now);
          assert.equal((await stats.overview(rule.host, now)).system.state, "disabled");
          cache.set("features", key, { enabled: true, rollout: 100 });
          await cache.stop();
          stats.hit(rule, "GET", now);
          await stats.flush();
          const outage = (await stats.overview(rule.host, now)).system;
          assert.equal(outage.state, "unavailable");
          assert.equal(outage.buffered, 1);
          await cache.init();
          await stats.flush();
          assert.equal((await stats.overview(rule.host, now)).system.series.at(-1).count, 1);
          process.env.URL_BLOCKLIST_V2_STATS = "false";
          stats.hit(rule, "GET", now);
          assert.equal((await stats.overview(rule.host, now)).system.state, "disabled");
          delete process.env.URL_BLOCKLIST_V2_STATS;
          await stats.flush();
          assert.equal((await stats.overview(rule.host, now)).system.series.at(-1).count, 1);
        } finally {
          cache.remove("features", key);
          if (original === undefined) delete process.env.URL_BLOCKLIST_V2_STATS;
          else process.env.URL_BLOCKLIST_V2_STATS = original;
        }
      }
    );

    await t.test(
      "aggregates hourly and daily counts across UTC midnight without treating missing data as zero",
      async () => {
        const prev = process.env.URL_BLOCKLIST_V2_STATS;
        process.env.URL_BLOCKLIST_V2_STATS = "true";
        try {
          const stats = require("../../services/urlBlocklistStats");
          const now = Date.parse("2026-12-08T00:10:00Z");
          const host = "fixture.example.test";
          const rule = { host, id: "rule-a" };
          stats.hit(rule, "GET", now - 20 * 60000);
          stats.hit(rule, "GET", now);
          stats.hit(rule, "POST", now);
          stats.hit({ id: rule.id, host: "other.example.test" }, "GET", now);
          await stats.flush();
          const { system } = await stats.overview(host, now, "24h");
          assert.equal(system.state, "observed");
          assert.deepEqual(
            system.series.slice(-2).map(row => row.count),
            [1, 2]
          );
          assert.deepEqual(
            system.hourly.slice(-2).map(row => row.count),
            [1, 2]
          );
          assert.equal(system.hourly[0].sampled, false);
          const absent = await stats.overview("absent.example.test", now, "24h");
          assert.ok(absent.system.series.every(row => !row.sampled));
        } finally {
          if (prev === undefined) delete process.env.URL_BLOCKLIST_V2_STATS;
          else process.env.URL_BLOCKLIST_V2_STATS = prev;
        }
      }
    );

    const row = revision => ({ _id: revision, cacheKey: randomUUID(), rules: [], holds: [] });
    await t.test("older and conflicting writes cannot replace the published revision", async () => {
      const newer = row(3);
      await Promise.all([revisions.publish(row(1)), revisions.publish(newer), revisions.publish(row(2))]);
      assert.equal((await revisions.read()).revision, 3);
      await assert.rejects(revisions.publish(row(3)), /identity_conflict/);
      await revisions.publish(newer);
      assert.equal((await revisions.read()).cacheKey, newer.cacheKey);
    });

    await t.test(
      "deduplicates buffered signals, preserves admitted entries across workers and bounds overflow",
      async () => {
        const producer = createQueue({ localLimit: 3, sharedLimit: 2 });
        const signal = suffix => ({
          host: "fixture.example.test",
          path: "/fixture-" + suffix,
          method: "*",
          reason: "approved_unmatched_path",
          generation: 1
        });
        producer.record(signal("one"));
        producer.record(signal("one"));
        producer.record(signal("two"));
        producer.record(signal("overflow"));
        assert.equal(producer.status().localBuffered, 3);
        await producer.flush();
        assert.equal(producer.status().localBuffered, 0);
        assert.equal(producer.status().localDropped, 1);

        let now = Date.now();
        const first = createQueue({ leaseMs: 200, clock: () => now });
        const next = createQueue({ leaseMs: 5000, clock: () => now });
        const guard = { assert() {} };
        let release, started;
        const wait = new Promise(resolve => {
          release = resolve;
        });
        const claimed = new Promise(resolve => {
          started = resolve;
        });
        const before = await next.snapshot();
        assert.equal(before.backlog, 2);
        assert.equal(before.discarded, 1);
        const abandoned = first.consume(
          async () => {
            started();
            await wait;
            return { dead: { reason: "stale_worker", at: now } };
          },
          guard,
          true
        );
        try {
          await claimed;
          assert.equal((await next.snapshot()).due, 0);
          await delay(230);
          await next.consume(
            async signal => {
              if (signal.path.endsWith("one")) {
                throw Object.assign(new Error("revoked"), { statusCode: 403, i18nKey: "errors.forbidden" });
              }
              throw new Error("retry");
            },
            guard,
            true
          );
        } finally {
          release();
          await abandoned;
        }
        const after = await next.snapshot();
        assert.equal(after.backlog, 1);
        assert.equal(after.due, 0);
        assert.equal(after.deadCount, 1);
        assert.equal(after.failures[0].reason, "errors.forbidden");

        producer.record({ ...signal("two"), generation: 2 });
        await producer.flush();
        const generations = [];
        await next.consume(
          async signal => {
            generations.push(signal.generation);
          },
          guard,
          true
        );
        assert.deepEqual(generations, [2]);
        assert.equal((await next.snapshot()).backlog, 1);
      }
    );
    await t.test("keeps decisions atomic across workers and deduplicates rejected signals", async () => {
      const producer = createQueue();
      const worker = createQueue();
      const guard = { assert() {} };
      const signal = {
        host: "review.example.test",
        path: "/review-fixture",
        method: "*",
        reason: "approved_unmatched_path",
        generation: 7
      };
      producer.record(signal);
      await producer.flush();
      const waitForReview = async item => ({
        next: { ...item, due: item.expiresAt, waitingReview: true }
      });
      await worker.consume(waitForReview, guard, true);
      const generations = { [signal.host]: signal.generation };
      assert.deepEqual(await producer.listReview({ [signal.host]: 6 }), []);
      const [entry] = await producer.listReview(generations);
      assert.equal(entry.path, signal.path);
      const { raw } = await worker.getReview(entry.id);
      assert.equal(await worker.decide(entry.id, raw, "reject", "admin-fixture"), true);
      assert.equal(await producer.decide(entry.id, raw, "approve", "admin-fixture"), false);
      producer.record(signal);
      await producer.flush();
      await worker.consume(waitForReview, guard, true);
      assert.deepEqual(await producer.listReview(generations), []);
    });
  }
);
