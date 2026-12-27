"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { defenseFixture, cloudflareFixture, flush } = require("../helpers/security-defense-fixture");
test("automatic local actions off observes without throttling; manual quarantine still enforces", async () => {
  const f = defenseFixture({ security_defense_auto_local: false, security_defense_per_ip_rps: 2 });
  for (let i = 0; i < 15; i++) assert.equal(f.request().status, 200);
  assert.equal(f.defense.snapshot().state.mode, "monitor");
  await f.defense.quarantine("203.0.113.25", { mode: "local", source: "manual" });
  assert.equal(f.request().status, 403);
});
test("throttle holds its deadline through rotation, reports remaining time and expires", async () => {
  const f = defenseFixture({ security_defense_per_ip_rps: 2 });
  for (let i = 0; i < 4; i++) f.request();
  assert.equal(f.request().status, 429);
  assert.equal(f.request().headers["Retry-After"], "60");
  f.advance(10001);
  assert.equal(f.request().status, 429);
  assert.equal(f.request().headers["Retry-After"], "50");
  f.advance(50000);
  assert.equal(f.request().status, 200);
  f.config.values.set("security_defense_auto_local", false);
  for (let i = 0; i < 15; i++) assert.equal(f.request().status, 200);
});
test("critical completed sample survives exact window boundary, then ages out", async () => {
  const f = defenseFixture();
  const transitions = [];
  f.zaloSignals.on("alert", event => transitions.push([event.topic, event.active]));
  const window = f.defense.testState.window();
  window.count = 4000;
  window.statuses.blocked = 100;
  for (let i = 0; i < 12; i++) {
    window.ips.add("203.0.113." + i);
    window.attackedIps.add("203.0.113." + i);
  }
  f.advance(9999);
  await f.defense.testState.evaluateGlobal();
  assert.equal(f.defense.snapshot().state.level, "critical");
  f.advance(1);
  await f.defense.testState.evaluateGlobal();
  assert.equal(f.defense.snapshot().state.level, "critical");
  assert.ok(f.defense.snapshot().state.score >= 90);
  f.advance(10000);
  await f.defense.testState.evaluateGlobal();
  assert.equal(f.defense.snapshot().state.level, "normal");
  assert.deepEqual(transitions, [
    ["security", true],
    ["security", false]
  ]);
});
test("late response is attributed to request window and cache refresh cannot overwrite a newer mutation", async () => {
  const f = defenseFixture();
  const old = f.defense.testState.window();
  const response = f.request({ deferred: true, status: 404 });
  f.advance(10001);
  f.request({ ip: "203.0.113.26" });
  response.finish();
  assert.equal(old.statuses.notFound, 1);
  assert.equal(f.defense.testState.window().statuses.notFound, 0);
  let resolve;
  const original = f.Q.find;
  f.Q.find = () => ({
    lean: () =>
      new Promise(r => {
        resolve = r;
      })
  });
  const pending = f.defense.testState.loadQuarantines();
  await f.defense.quarantine("203.0.113.25", { mode: "local" });
  resolve([]);
  await pending;
  assert.equal(f.request().status, 403);
  f.Q.find = original;
});
test("expired automatic release cannot remove renewed quarantine; equivalent IPv6 forms share one IP", async () => {
  const f = defenseFixture();
  await f.defense.quarantine("2001:0db8:0000::1", { mode: "local" });
  assert.equal(f.request({ ip: "2001:db8::1" }).status, 403);
  assert.equal(await f.defense.release("2001:db8::1", { automatic: true }), null);
  assert.equal(f.rows.size, 1);
  await f.defense.release("2001:0db8:0::1");
  assert.equal(f.request({ ip: "2001:db8::1" }).status, 200);
});
test("failed Cloudflare PATCH is not reported as owned Under Attack", async () => {
  const f = cloudflareFixture(async (_url, options) =>
    options.method === "PATCH"
      ? { ok: false, status: 502, json: async () => ({ success: false }) }
      : { ok: true, status: 200, json: async () => ({ success: true, result: { value: "medium" } }) }
  );
  await assert.rejects(f.cf.setUnderAttack(true));
  assert.equal(f.cf.settings().managedUnderAttack, false);
  assert.equal(f.cf.settings().actionStatus, "error");
  assert.equal(f.cf.settings().observedSecurityLevel, "medium");
});
test("body timeout covers JSON read; read-back recovers provider success without duplicate PATCH", async () => {
  let level = "medium",
    patches = 0;
  const f = cloudflareFixture(async (_url, options) => {
    if (options.method === "PATCH") {
      level = "under_attack";
      patches++;
      return { ok: true, status: 200, json: () => new Promise(() => {}) };
    }
    return { ok: true, status: 200, json: async () => ({ success: true, result: { value: level } }) };
  });
  const work = f.cf.setUnderAttack(true);
  await flush();
  f.timeout();
  const result = await work;
  assert.equal(result.confirmed, true);
  assert.equal(f.cf.settings().managedUnderAttack, true);
  assert.equal(f.cf.settings().previousSecurityLevel, "medium");
  assert.equal(patches, 1);
});
test("unconfirmed provider outcome retains durable intent, read-back reconciles, external level is not restored", async () => {
  let level = "medium",
    unavailable = false,
    patches = 0;
  const f = cloudflareFixture(async (_url, options) => {
    if (options.method === "PATCH") {
      level = "under_attack";
      patches++;
      unavailable = true;
      throw Error("fixture disconnect");
    }
    if (unavailable) throw Error("fixture offline");
    return { ok: true, status: 200, json: async () => ({ success: true, result: { value: level } }) };
  });
  await assert.rejects(f.cf.setUnderAttack(true));
  assert.equal(f.cf.settings().actionStatus, "unknown");
  assert.equal(f.cf.settings().managedUnderAttack, false);
  unavailable = false;
  await f.cf.reconcile();
  assert.equal(f.cf.settings().managedUnderAttack, true);
  assert.equal(patches, 1);
  level = "low";
  const result = await f.cf.setUnderAttack(false);
  assert.equal(result.securityLevel, "low");
  assert.equal(patches, 1, "do not overwrite a subsequent external change");
});
test("existing external Under Attack is observed without taking ownership", async () => {
  let patches = 0;
  const f = cloudflareFixture(async (_url, options) => {
    if (options.method === "PATCH") patches++;
    return { ok: true, status: 200, json: async () => ({ success: true, result: { value: "under_attack" } }) };
  });
  const result = await f.cf.setUnderAttack(true);
  assert.equal(result.enabled, true);
  assert.equal(result.managed, false);
  await f.cf.setUnderAttack(false);
  assert.equal(patches, 0);
});

test("high-cardinality pruning preserves an unexpired throttle deadline", () => {
  const f = defenseFixture({ security_defense_per_ip_rps: 2 });
  for (let i = 0; i < 4; i++) f.request();
  assert.equal(f.request().status, 429);
  for (let i = 0; i < 20001; i++)
    f.defense.testState.ipWindows.set("fixture-" + i, { startedAt: 0, throttledUntil: 0 });
  f.advance(50001);
  assert.equal(f.request().status, 429);
  assert.equal(f.request().headers["Retry-After"], "10");
});

test("slow provider does not block independent periodic quarantine convergence", async () => {
  const f = defenseFixture();
  let resume;
  f.cf.reconcile = () =>
    new Promise(resolve => {
      resume = resolve;
    });
  const first = f.defense.testState.tick();
  await flush();
  f.rows.set("203.0.113.25", {
    _id: "poll-fixture",
    ip: "203.0.113.25",
    expiresAt: new Date(1060000),
    revision: 1,
    mode: "local"
  });
  const second = f.defense.testState.tick();
  await flush();
  assert.equal(f.request().status, 403);
  resume();
  await Promise.all([first, second]);
});

test("confirmed ownership lookup also removes duplicate rules from a delayed prior POST", async () => {
  const f = defenseFixture();
  const owned = new Map(),
    removed = [];
  f.cf.settings = () => ({ enabled: true, hasToken: true, zoneId: "f".repeat(32) });
  f.cf.findIpRules = async () => [...owned.values()];
  f.cf.createIpRule = async () => {
    const rule = { id: "first" };
    owned.set(rule.id, rule);
    return rule;
  };
  f.cf.deleteIpRule = async id => {
    removed.push(id);
    owned.delete(id);
  };
  await f.defense.quarantine("203.0.113.25", { mode: "block" });
  owned.set("late-duplicate", { id: "late-duplicate" });
  await f.defense.release("203.0.113.25");
  assert.equal(owned.size, 0);
  assert.deepEqual(removed.sort(), ["first", "late-duplicate"]);
});

test("quarantined HTML and API responses correlate with the stored event", async () => {
  const f = defenseFixture();
  await f.defense.quarantine("203.0.113.25", { mode: "local", reason: "fixture rule" });
  for (const language of ["vi", "en"]) {
    const response = f.request({ language });
    await response.completed;
    assert.equal(response.status, 403);
    assert.ok(Number(response.headers["Retry-After"]) > 0);
    assert.ok(response.body.includes(language === "vi" ? "Sao chép mã yêu cầu" : "Copy request ID"));
    const id = response.body.match(/<code id="request-id">([^<]+)<\/code>/)[1];
    const prior = f.events.length;
    await f.defense.flushQuarantineEvents();
    assert.equal(f.events.length, prior + 1);
    assert.equal(f.events.at(-1).requestId, id);
    assert.equal(f.events.at(-1).metadata.endpointGroup, "web");
  }
  const api = f.request({ path: "/api/fixture" });
  await api.completed;
  await f.defense.flushQuarantineEvents();
  assert.equal(api.body.key, "security.quarantined");
  assert.equal(f.events.at(-1).metadata.endpointGroup, "api");
});

test("Cloudflare connection retains the original zone while URL Blocklist owns rules or an unresolved intent", async () => {
  const fixture = cloudflareFixture(
    () => {
      throw new Error("unneeded provider call");
    },
    { blocklistActive: true }
  );
  for (const input of [{ enabled: false }, { clearToken: true }, { zoneId: "a".repeat(32) }])
    await assert.rejects(fixture.cf.update(input), { i18nKey: "security_defense.release_edge_first" });
});

test("repeat hits promote the current episode and expire its edge rule independently of local quarantine", async () => {
  const f = defenseFixture();
  const ip = "203.0.113.25";
  const zoneId = "a".repeat(32);
  const original = await f.defense.quarantine(ip, { mode: "local", minutes: 60 });
  const group = "quarantine.request:" + original._id + ":" + original.revision + ":" + zoneId;
  let created = 0;
  const deleted = [];
  Object.assign(f.cf, {
    settings: () => ({
      enabled: true,
      hasToken: true,
      zoneId,
      escalateBlockedRequests: true,
      escalationThreshold: 50,
      escalationMinutes: 5
    }),
    findIpRules: async () => [],
    createIpRule: async (_ip, mode) => {
      assert.equal(mode, "block");
      created++;
      return { id: "owned-edge-rule" };
    },
    deleteIpRule: async id => deleted.push(id)
  });
  const { promoteQuarantine, cleanupExpired } = f.defense.testState;
  assert.equal(await promoteQuarantine(ip, group, zoneId, 49), false);
  assert.equal(created, 0);
  assert.equal(await promoteQuarantine(ip, group, zoneId, 50), true);
  assert.equal(await promoteQuarantine(ip, group, zoneId, 51), true);
  assert.equal(created, 1);
  const promoted = f.rows.get(ip);
  assert.equal(promoted.revision, original.revision);
  assert.equal(promoted.mode, "block");
  assert.equal(+promoted.expiresAt, +original.expiresAt);
  f.advance(5 * 60_000);
  await cleanupExpired();
  assert.deepEqual(deleted, ["owned-edge-rule"]);
  assert.equal(f.rows.get(ip).mode, "local");
  await promoteQuarantine(ip, group, zoneId, 52);
  assert.equal(created, 1);
});

test("Cloudflare rate limit preserves Retry-After even when the response body is not JSON", async () => {
  let discarded = false;
  const fixture = cloudflareFixture(async () => ({
    ok: false,
    status: 429,
    headers: new Map([["retry-after", "17"]]),
    body: {
      cancel: async () => {
        discarded = true;
      }
    },
    json: async () => {
      throw new Error("limit page was HTML");
    }
  }));
  await assert.rejects(fixture.cf.request("/fixture"), { providerStatus: 429, retryAfterMs: 17000 });
  assert.equal(discarded, true);
});
