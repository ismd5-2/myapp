const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const test = require("node:test");
const AppError = require("../../services/appError");
const Delivery = require("../../models/UrlBlocklistDelivery");
const provider = require("../../services/cloudflareDefense");
const cloudflare = require("../../services/urlBlocklistCloudflare");
const edge = require("../../services/urlBlocklistEdge");
const automation = require("../../services/urlBlocklistAutomation");
const { publicDelivery, observedProviders } = require("../../services/urlBlocklistProviderStatus");
const nginx = require("../../services/urlBlocklistNginx");
const manager = require("../../services/nginxManager");
const updates = require("../../services/systemUpdates");
const realtime = require("../../services/realtime");
const permissions = require("../../services/permissionEngine");

test("Cloudflare readback must be valid and at most 30 minutes old even without auto reconciliation", () => {
  const now = Date.UTC(2026, 11, 12);
  const limit = now - 30 * 60000;
  assert.equal(edge.readbackStale(new Date(limit), now), false);
  for (const value of [new Date(limit - 1), null, undefined, "invalid", new Date(now + 1)])
    assert.equal(edge.readbackStale(value, now), true);
});

const host = "www.example.test";
const zone = "1".repeat(32);
const root = "/zones/" + zone;
const ruleset = "2".repeat(32);
const entrypoint = root + "/rulesets/phases/http_request_firewall_custom/entrypoint";
const actor = { user: { _id: "3".repeat(24) } };
const guard = { assert() {} };
const rule = (method, path, layer = "cloudflare") => ({ host, method, path, layers: [layer], enabled: true });
const policy = (_id, ...rules) => ({ _id, rules });
const providerError = status => Object.assign(new Error("fixture error"), { providerStatus: status });

test("delivery status distinguishes previous rules, verified empty targets and uncertain Nginx evidence", () => {
  const row = {
    site: host,
    target: "primary",
    layer: "nginx",
    state: "configured",
    verified: 7,
    observed: { hasRules: false }
  };
  assert.equal(publicDelivery(null, 7), null);
  assert.equal(publicDelivery(row, 7).configEmpty, true);
  assert.equal(publicDelivery({ ...row, pending: { operation: "apply" } }, 7).configEmpty, false);
  const previous = publicDelivery({ ...row, observed: { hasRules: true } }, 8);
  assert.equal(previous.state, "pending");
  assert.equal(previous.previousActive, true);
  assert.equal(previous.configEmpty, false);
  const offline = publicDelivery(row, 7, { nginxVerification: { state: "unavailable" } });
  assert.equal(offline.state, "awaiting_verification");
  assert.equal(offline.error, "nginx_live_unavailable");
  assert.equal(offline.configEmpty, false);
  assert.equal(publicDelivery(row, 8, { nginxVerification: { state: "unavailable" } }).state, "pending");
  const drift = publicDelivery(row, 8, { nginxVerification: { state: "drift" } });
  assert.equal(drift.state, "drift");
  assert.equal(drift.error, "nginx_live_drift");
});

test("Cloudflare status gives zone changes precedence over stale evidence and respects the target revision", t => {
  t.mock.method(provider, "settings", () => ({ zoneId: zone, enabled: true, hasToken: true }));
  const row = {
    layer: "cloudflare",
    site: host,
    target: zone,
    verified: 7,
    state: "configured",
    observed: { rules: [] }
  };
  const intent = { layer: "cloudflare", host, target: zone, revision: 7 };
  const job = { dedupeKey: automation.jobKey(intent), status: "failed" };
  const current = observedProviders(host, 9, [{ ...row, checkedAt: new Date() }], [intent], [job]).cloudflare;
  assert.equal(current.desired, 7);
  assert.equal(current.configEmpty, true);
  assert.equal(current.job, undefined);
  const stale = observedProviders(host, 7, [row]).cloudflare;
  assert.equal(stale.state, "awaiting_verification");
  assert.equal(stale.error, "edge_readback_stale");
  const moved = observedProviders(host, 7, [{ ...row, target: "old-zone" }]).cloudflare;
  assert.equal(moved.state, "drift");
  assert.equal(moved.error, "zone_changed");
  assert.equal(moved.zone, "old-zone");
});

test("provider status keeps jobs and live evidence scoped to their host and target", t => {
  t.mock.method(provider, "settings", () => ({ zoneId: zone }));
  const other = "other.example.test";
  const make = (target, layer = "nginx", site = host) => ({ target, layer, host: site, revision: 8 });
  const intents = [make("a", "nginx", other), make("a"), make("b"), make("c"), make(zone, "cloudflare")];
  const retryAt = new Date(1234);
  const jobs = intents.map((intent, i) => ({
    dedupeKey: automation.jobKey(intent),
    status: ["failed", "retry", "failed", "cancelled", "failed"][i],
    attempts: i,
    maxAttempts: 5,
    runAt: retryAt,
    lastError: i === 2 ? "url_blocklist.provider_busy" : "internal detail"
  }));
  const row = { site: host, layer: "nginx", target: "a", _id: 1, verified: 6, state: "configured" };
  const rows = [{ ...row, site: other }, row, { ...row, target: "d", _id: 2 }];
  const evidence = new Map([[2, { state: "drift" }]]);
  const result = observedProviders(host, 10, rows, intents, jobs, evidence);
  const [a, d, b, c] = result.nginx.nodes;
  assert.deepEqual(
    result.nginx.nodes.map(node => node.target),
    ["a", "d", "b", "c"]
  );
  assert.equal(a.desired, 8);
  assert.equal(a.retryAt, retryAt);
  assert.equal(a.job.status, "retry");
  assert.equal(a.error, "");
  assert.equal(d.desired, 10);
  assert.equal(d.nginxVerification.state, "drift");
  assert.equal(d.job, undefined);
  assert.equal(b.state, "failed");
  assert.equal(b.error, "provider_busy");
  assert.equal(c.state, "failed");
  assert.equal(c.job.status, "cancelled");
  assert.equal(result.cloudflare.state, "failed");
  assert.equal(result.cloudflare.desired, 8);
  assert.equal(result.cloudflare.error, "");
});

test("Cloudflare traffic evidence matches the owned expression, host, path, method and activation time", async t => {
  const docs = store(t);
  const owner = "fixture-owner";
  const primary = rule("GET", "/fixture-evidence");
  const unwanted = rule("POST", "/fixture-evidence");
  const goodId = "a".repeat(32);
  const otherId = "b".repeat(32);
  const active = revision =>
    docs.set("cloudflare:" + host, {
      owner,
      target: zone,
      state: "configured",
      verified: revision,
      observed: {
        rules: cloudflare
          .desiredRules(owner, host, [primary, unwanted])
          .map((spec, i) => ({ ...spec, id: i === 0 ? goodId : otherId }))
      }
    });
  const since = new Date(Date.now() - 10000);
  const sample = {
    action: "block",
    ruleId: goodId,
    clientRequestHTTPHost: host,
    clientRequestPath: primary.path,
    clientRequestHTTPMethodName: primary.method,
    datetime: new Date(Date.now() - 2000).toISOString()
  };
  let events = [
    { ...sample, ruleId: otherId },
    { ...sample, clientRequestHTTPHost: "other.example.test" },
    { ...sample, clientRequestPath: "/wrong" },
    { ...sample, clientRequestHTTPMethodName: "POST" },
    { ...sample, datetime: new Date(since.getTime() - 1000).toISOString() }
  ];
  let reads = 0;
  t.mock.method(provider, "settings", () => ({ zoneId: zone }));
  t.mock.method(provider, "withZoneLock", work => work(guard));
  t.mock.method(provider, "request", async (url, { body }) => {
    assert.equal(url, "/graphql");
    assert.equal(body.variables.path, primary.path);
    reads++;
    return { viewer: { zones: [{ firewallEventsAdaptive: events }] } };
  });
  const intent = { host, target: zone, revision: 91 };
  active(91);
  assert.equal((await cloudflare.evidence(intent, primary, since)).state, "awaiting_event");
  assert.equal(await cloudflare.hasEvidence(intent, primary, since), false);
  assert.equal(reads, 1);
  active(92);
  events = [sample];
  const observed = await cloudflare.evidence({ ...intent, revision: 92 }, primary, since);
  assert.equal(observed.state, "event_observed");
  assert.equal(observed.observedAt, sample.datetime);
  assert.equal(
    (await cloudflare.evidence({ ...intent, revision: 93 }, primary, since)).state,
    "awaiting_configuration"
  );
});

function store(t) {
  const docs = new Map();
  const read = id => structuredClone(docs.get(id) || null);
  const query = work => ({ lean: async () => work() });
  function mutate(filter, update) {
    if (filter["pending.operation"] && docs.get(filter._id)?.pending?.operation !== filter["pending.operation"])
      return null;
    const item = docs.get(filter._id) || { _id: filter._id, verified: null, ...update.$setOnInsert };
    if (filter.owner && filter.owner !== item.owner) return null;
    Object.assign(item, structuredClone(update.$set || {}));
    for (const key of Object.keys(update.$unset || {})) delete item[key];
    docs.set(item._id, item);
    return read(item._id);
  }
  t.mock.method(Delivery, "findById", id => query(() => read(id)));
  t.mock.method(Delivery, "findOneAndUpdate", (filter, update) => query(() => mutate(filter, update)));
  t.mock.method(Delivery, "updateOne", async (filter, update) => mutate(filter, update));
  return docs;
}

function fakeCloudflare(t, rules = []) {
  const docs = store(t);
  let current = structuredClone(rules);
  let intercept = () => {};
  let created = 100;
  let missing = false;
  const writes = [];
  const zoneConfig = { enabled: true, zoneId: zone, hasToken: true };
  t.mock.method(provider, "settings", () => ({ ...zoneConfig }));
  t.mock.method(provider, "withZoneLock", work => work(guard));
  t.mock.method(provider, "request", async (url, { method = "GET", body } = {}) => {
    if (method === "GET") {
      if (url === root) return { name: "example.test", plan: { name: "Free Website" } };
      if (url === root + "/dns_records?name=" + host) return [{ name: host, proxied: true }];
      assert.equal(url, entrypoint);
      if (missing) throw providerError(404);
      return { id: ruleset, rules: structuredClone(current) };
    }
    assert.match(url, new RegExp("^" + root + "/rulesets(?:/" + ruleset + "/rules(?:/[a-f0-9]{32})?)?$"));
    const id = url.endsWith("/rules") || url === root + "/rulesets" ? null : url.split("/").at(-1);
    writes.push({ method, id, body });
    intercept({ method, id, body }, false);
    const assignedId = () => (++created).toString(16).padStart(32, "0");
    if (url === root + "/rulesets") {
      assert.equal(method, "POST");
      assert.equal(body.phase, "http_request_firewall_custom");
      missing = false;
      current = body.rules.map(rule => ({ ...rule, id: assignedId() }));
    } else if (method === "POST") {
      current.push({ ...body, id: assignedId() });
    } else if (method === "PATCH") {
      const index = current.findIndex(rule => rule.id === id);
      assert.notEqual(index, -1);
      current[index] = { id, ...body };
    } else {
      assert.equal(method, "DELETE");
      current = current.filter(rule => rule.id !== id);
    }
    intercept({ method, id, body }, true);
    return { id: ruleset, rules: structuredClone(current) };
  });
  return {
    docs,
    writes,
    zoneConfig,
    rules: () => structuredClone(current),
    modify: work => work(current),
    next: work => {
      intercept = work;
    },
    noRuleset: () => {
      missing = true;
    }
  };
}

const manual = {
  id: "f".repeat(32),
  ref: "operator_rule",
  action: "managed_challenge",
  expression: "(ip.src eq 192.0.2.1)"
};

test("Cloudflare creates and retires only rules in its owned namespace", async t => {
  const fixture = fakeCloudflare(t, [manual]);
  const version = policy(2, rule("GET", "/closed"));
  const applied = await cloudflare.observe(host, version, true);
  assert.equal(applied.verified, 2);
  assert.equal(applied.state, "configured");
  assert.equal(applied.pending, undefined);
  assert.deepEqual(fixture.rules()[0], manual);
  const owned = fixture.rules()[1];
  assert.match(owned.ref, /^qit_url_[a-f0-9]{24}_1$/);
  assert.equal((await cloudflare.observe(host, version, true)).verified, 2);
  assert.equal(fixture.writes.length, 1, "repeating a verified operation produces no provider writes");
  const disabled = await cloudflare.observe(host, policy(3), true);
  assert.equal(disabled.verified, 3);
  assert.deepEqual(fixture.rules(), [manual]);
  assert.equal(fixture.writes[1].id, owned.id);
});

test("Cloudflare recovers a lost response without duplicating the rule or replaying blind", async t => {
  const fixture = fakeCloudflare(t);
  fixture.noRuleset();
  fixture.next((_work, applied) => {
    if (applied) throw new Error("lost response after zone entrypoint creation");
  });
  const wanted = policy(1, rule("*", "/fixture"));
  const uncertain = await cloudflare.observe(host, wanted, true);
  assert.equal(uncertain.state, "unknown");
  assert.equal(uncertain.verified, null);
  assert.equal(fixture.rules().length, 1);
  fixture.next(() => {});
  const observed = await cloudflare.observe(host, wanted, false);
  assert.equal(observed.verified, 1);
  assert.equal(observed.pending, undefined);
  assert.equal(fixture.writes.length, 1);
});

test("Cloudflare records permission errors, rate limit deadlines, and compensates known partial rejection", async t => {
  const fixture = fakeCloudflare(t, [manual]);
  const initial = policy(1, rule("GET", "/old-get"), rule("POST", "/old-post"));
  await cloudflare.observe(host, initial, true);
  const old = fixture.rules();
  const wanted = policy(2, rule("GET", "/new-get"), rule("POST", "/new-post"));
  fixture.next(({ body }, applied) => {
    if (!applied && body.expression.includes("/new-post")) throw providerError(409);
  });
  const restored = await cloudflare.observe(host, wanted, true);
  assert.equal(restored.state, "rolled_back");
  assert.equal(restored.verified, 1);
  assert.equal(restored.pending, undefined);
  assert.deepEqual(fixture.rules(), old);
  fixture.next((_work, applied) => {
    if (!applied) throw Object.assign(providerError(429), { retryAfterMs: 30000 });
  });
  const limited = await cloudflare.observe(host, wanted, true);
  assert.equal(limited.error, "zone_rate_limited");
  assert.ok(limited.retryAt > new Date());
  const count = fixture.writes.length;
  await assert.rejects(cloudflare.observe(host, wanted, true), { statusCode: 429 });
  assert.equal(fixture.writes.length, count);
  fixture.docs.get("cloudflare:" + host).retryAt = new Date(0);
  for (const code of [401, 403]) {
    fixture.next((_work, applied) => {
      if (!applied) throw providerError(code);
    });
    assert.equal((await cloudflare.observe(host, wanted, true)).error, "zone_permission_denied");
  }
  assert.deepEqual(fixture.rules(), old);
});

test("Cloudflare refuses an unknown owner, Skip ordering, quota overflow and zone changes", async t => {
  const fixture = fakeCloudflare(t, [{ ...manual, action: "skip" }]);
  const desired = policy(1, rule("GET", "/closed"));
  assert.equal((await cloudflare.observe(host, desired, true)).error, "zone_skip_active");
  fixture.modify(entries =>
    entries.splice(
      0,
      1,
      ...Array.from({ length: 5 }, (_, n) => ({
        ...manual,
        id: String(n + 4).repeat(32),
        ref: "foreign_" + n
      }))
    )
  );
  assert.equal((await cloudflare.observe(host, desired, true)).error, "zone_quota_exceeded");
  assert.equal(fixture.writes.length, 0);
  fixture.modify(entries => {
    entries.length = 0;
  });
  await cloudflare.observe(host, desired, true);
  fixture.modify(entries => entries.push({ ...manual, ref: entries[0].ref }));
  assert.equal((await cloudflare.observe(host, desired, true)).error, "edge_drift");
  fixture.zoneConfig.zoneId = "9".repeat(32);
  await assert.rejects(cloudflare.observe(host, desired, true), { i18nKey: "url_blocklist.zone_changed" });
  assert.equal(fixture.writes.length, 1);
});

function fixtureNginx(t) {
  t.mock.method(require("../../services/operationLock"), "run", async (_kind, work) => work(guard));
  store(t);
  const baseline = edge.managedNginx(host, [], 0);
  const file = "5".repeat(24);
  const revisions = new Map();
  const hostRevision = content => {
    if (!revisions.has(content)) {
      const helper = `
import json, runpy, sys
module = runpy.run_path("scripts/nginx-manager-host.py")
print(module["digest"](json.load(sys.stdin)))
`;
      const revision = execFileSync("python3", ["-c", helper], { input: JSON.stringify(content), encoding: "utf8" });
      revisions.set(content, revision.trim());
    }
    return revisions.get(content);
  };
  let content = baseline.http;
  let status = "preview";
  let validate = true;
  let detached = false;
  let written;
  let observer;
  let executions = 0;
  t.mock.method(manager, "allowed", () => {});
  t.mock.method(manager, "target", async () => ({ id: "primary" }));
  t.mock.method(manager, "snapshot", async () => ({
    instances: [{ id: "system", kind: "system", state: "active", capabilities: { write: true } }]
  }));
  t.mock.method(manager, "config", async () => ({
    items: [
      { id: file, writable: true, content, revision: hostRevision(content) },
      {
        content: [
          baseline.binding,
          "server_name " + host + ";",
          baseline.server,
          baseline.publicProxy,
          baseline.publicRequest,
          ...baseline.probes,
          ...(detached ? [] : ["access_log /var/log/nginx/access.log combined " + baseline.accessLogCondition + ";"])
        ].join("\n")
      }
    ]
  }));
  t.mock.method(manager, "validate", async (_req, target, input) => {
    assert.equal(target, "primary");
    assert.equal(input.params.file, file);
    assert.equal(input.params.revision, hostRevision(content));
    return { valid: validate };
  });
  t.mock.method(manager, "preview", async (_req, _target, input) => {
    written = input.params.content;
    return { id: "6".repeat(24) };
  });
  t.mock.method(manager, "execute", async (_req, _id, confirmed, complete) => {
    assert.deepEqual(confirmed, { confirmed: true });
    executions++;
    observer = complete;
    status = "queued";
    return { taskId: "7".repeat(24), status };
  });
  t.mock.method(manager, "detail", async () => ({ status, taskId: "7".repeat(24) }));
  t.mock.method(realtime, "emitLocalPermission", () => {});
  return {
    executions: () => executions,
    status: value => {
      status = value;
    },
    detach: () => {
      detached = true;
    },
    attach: () => {
      detached = false;
    },
    failValidation: () => {
      validate = false;
    },
    tamper: () => {
      content += "# externally modified\n";
    },
    async finish(success) {
      if (success) content = written;
      status = success ? "success" : "rolled_back";
      await observer();
    }
  };
}

test("Nginx binds a prepared vhost, validates the candidate, and verifies the exact new file after the manager receipt", async t => {
  const fixture = fixtureNginx(t);
  const desired = policy(2, rule("GET", "/closed", "nginx"));
  const run = (apply, snap = desired) => nginx.sync(actor, host, "primary", snap, apply, guard);
  assert.equal((await run(false)).state, "prepared");
  assert.equal((await run(true)).state, "applying");
  assert.equal((await run(true)).verified, null);
  assert.equal(fixture.executions(), 1);
  fixture.status("unknown");
  assert.equal((await run(true)).state, "unknown");
  assert.equal(fixture.executions(), 1, "an unresolved receipt is not replayed");
  await fixture.finish(true);
  assert.equal((await run(false)).verified, 2);
  const unchanged = policy(3, rule("GET", "/closed", "nginx"));
  fixture.detach();
  assert.equal((await run(false, unchanged)).error, "nginx_binding_missing");
  fixture.attach();
  const reconciled = await run(false, unchanged);
  assert.equal(reconciled.state, "configured");
  assert.equal(reconciled.verified, 3);
  assert.equal(fixture.executions(), 1, "read-only reconciliation reuses the established probe evidence");
  const newer = policy(4);
  await run(true, newer);
  await fixture.finish(false);
  assert.equal((await run(false, newer)).verified, 3);
  fixture.tamper();
  assert.equal((await run(true, newer)).state, "drift");
  assert.equal(fixture.executions(), 2);
});

test("Nginx fails closed if the binding is incomplete or candidate validation fails", async t => {
  const fixture = fixtureNginx(t);
  const run = () => nginx.sync(actor, host, "primary", policy(1), true, guard);
  fixture.failValidation();
  assert.equal((await run()).error, "nginx_preflight_failed");
  assert.equal(fixture.executions(), 0);
  fixture.detach();
  assert.equal((await run()).error, "nginx_binding_missing");
  assert.equal(fixture.executions(), 0);
});

test("Nginx startup waits for the matching primary helper and retries the same release", async t => {
  const release = "a".repeat(40);
  t.mock.method(require("../../services/releaseIdentity"), "current", () => ({
    environment: "production",
    releaseSha: release
  }));
  t.mock.method(updates, "available", async () => true);
  const pause = t.mock.method(require("node:timers/promises"), "setTimeout", async () => {});
  const warn = t.mock.method(require("../../services/logger"), "warn", () => {});
  const request = t.mock.method(updates, "run", async () => ({ status: "present" }));
  request.mock.mockImplementationOnce(async () => {
    throw new AppError(409, "nginx_manager.preflight_failed", { reason: "command_not_allowed" });
  }, 0);
  request.mock.mockImplementationOnce(async () => {
    throw new AppError(409, "nginx_manager.stale", { reason: "host_release_changed" });
  }, 1);
  request.mock.mockImplementationOnce(async () => ({ status: "busy" }), 2);
  await nginx.bootstrap();
  assert.equal(request.mock.callCount(), 4);
  assert.equal(pause.mock.callCount(), 3);
  for (const call of request.mock.calls) {
    assert.deepEqual(call.arguments, ["admin-operations nginx-blocklist-bootstrap", JSON.stringify({ release })]);
  }

  request.mock.mockImplementation(async () => {
    throw new AppError(409, "nginx_manager.preflight_failed", { reason: "configuration_test_failed" });
  });
  await nginx.bootstrap();
  assert.equal(request.mock.callCount(), 5);
  assert.equal(pause.mock.callCount(), 3);
  assert.deepEqual(
    warn.mock.calls.map(call => call.arguments),
    [["url_blocklist.nginx_bootstrap_failed", { reason: "configuration_test_failed" }]]
  );
});

test("Nginx host probes require approved TLS loopback and both the revision header and blocking response", () => {
  const code = `
import importlib.util, json, sys, time
spec=importlib.util.spec_from_file_location("nginx_helper", "scripts/nginx-manager-host.py")
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
content, host=json.load(sys.stdin)
module.policy=lambda: {"probes":[{"url":"https://" + host + "/api/system/ready","resolve":host + ":443:127.0.0.1"}]}
assert module.blocklist_probe(content)[2]=="12"
calls=[]
def command(args, **kwargs):
    calls.append(args)
    assert ["--resolve",host+":443:127.0.0.1"] == args[4:6]
    if args[-1].endswith("/ready"):
        return 0,"HTTP/1.1 200 OK\\nX-URL-Blocklist-Revision: 12\\n200"
    assert args[-1].endswith("/blocked?verify=1")
    return 0,"HTTP/1.1 403 Forbidden\\n403"
module.command=command
module.time.sleep=lambda _dt: None
module.blocklist_postflight(content)
assert len(calls)==6
module.policy=lambda: {"probes":[{"url":"https://other.example.test/api/system/ready","resolve":"other.example.test:443:127.0.0.1"}]}
try:
    module.blocklist_probe(content)
except ValueError as error:
    assert str(error)=="blocklist_probe_target_not_approved"
else:
    raise AssertionError("unapproved probe")
`;
  const input = JSON.stringify([edge.managedNginx(host, [], 12).http, host]);
  execFileSync("python3", ["-c", code], { input });
});

test("edge mutations and reconciliation use security.write", () => {
  for (const path of ["apply", "check"])
    assert.equal(
      permissions.forRequest({ method: "POST", originalUrl: "/api/admin/security-defense/url-blocklist/edge/" + path }),
      "security.write"
    );
});
