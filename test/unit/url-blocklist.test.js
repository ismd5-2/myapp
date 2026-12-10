const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const matcher = require("../../services/urlBlocklistMatcher");
const middleware = require("../../middleware/urlBlocklist");
const securityHeaders = require("../../middleware/securityHeaders");
const policy = require("../../services/urlBlocklist");
const edge = require("../../services/urlBlocklistEdge");
const nginxDelivery = require("../../services/urlBlocklistNginx");
const nginxManager = require("../../services/nginxManager");
const cloudflare = require("../../services/cloudflareDefense");
const permissions = require("../../services/permissionEngine");
const config = require("../../services/config");

const host = "www.example.test";
const xmlrpc = { host, path: "/xmlrpc.php", method: "*", layers: ["system"], enabled: true };
const hello = { ...xmlrpc, path: "/api/hello", method: "POST" };

test("RE2 expressions are scoped, anchored, method-aware and resource bounded", () => {
  const regex = require("../../services/urlBlocklistRegex");
  const source = String.raw`/files/[a-z]+\.zip`;
  const broad = { ...xmlrpc, path: "/files/.+", matchType: "regex" };
  const table = matcher.compile([{ ...xmlrpc, method: "GET", path: source, matchType: "regex", caseSensitive: false }]);
  assert.equal(matcher.matches(host, "GET", "/FILES/demo.ZIP?view=1", table), true);
  for (const path of [
    "/other/demo.zip",
    "/files/sub/demo.zip",
    "/files/demo.zip/",
    "/files/demo.zip.bak",
    "/files/%61.zip"
  ])
    assert.equal(matcher.matches(host, "GET", path, table), false, path);
  assert.equal(matcher.matches(host, "POST", "/files/demo.zip", table), false);
  assert.equal(matcher.matches(host, "GET", "/files/hooks/private", matcher.compile([broad])), false);
  assert.equal(matcher.protectedRule({ ...broad, path: "/share/.+" }), true);
  assert.equal(matcher.protectedRule({ ...xmlrpc, path: "/share/manual" }), false);
  for (const path of [
    "/.*/x",
    "/files/(?=a)a",
    String.raw`/files/(a)\1`,
    "/files/a)|(?:b",
    "/files/(?i)a",
    "/files/a{999}"
  ])
    assert.equal(matcher.validRulePath(path, "regex"), false, path);
  const tooMany = Array.from({ length: 17 }, (_, i) => ({ ...broad, path: `/files/item${i}` }));
  assert.equal(regex.withinLimits(tooMany), false);
  assert.throws(() => matcher.compile(tooMany), /regex_limit/);
});

test("exact paths preserve case, escapes and trailing slashes; ports and DNS case are normalized", () => {
  const table = matcher.compile([xmlrpc, hello]);
  for (const target of ["/xmlrpc.php", "/xmlrpc.php?query=1", "http://WWW.EXAMPLE.TEST/xmlrpc.php?q=1"])
    assert.equal(matcher.matches("WWW.EXAMPLE.TEST.:443", "GET", target, table), true, target);
  for (const target of ["/XMLRPC.php", "/xmlrpc.php/", "/xmlrpc.php.bak", "/%78mlrpc.php", "//xmlrpc.php"])
    assert.equal(matcher.matches(host, "GET", target, table), false, target);
  assert.equal(matcher.matches("other.example.test", "GET", xmlrpc.path, table), false);
  assert.equal(matcher.matches(host, "GET", "http://other.example.test/xmlrpc.php", table), false);
  assert.equal(matcher.matches(host, "POST", hello.path, table), true);
  assert.equal(matcher.matches(host, "HEAD", hello.path, table), false);
  for (const path of [
    "/",
    "/api/admin/security-defense/url-blocklist",
    "/API/SYSTEM/READY/",
    "/auth/login",
    "/socket.io/"
  ])
    assert.equal(matcher.protectedRoute(path), true, path);
  for (const path of ["//resource", "/a/../b", "/a?q=1", "/a#top", "/%78", "/a\n", "/a;{}", "https://a.example"])
    assert.equal(matcher.validPath(path), false, path);
});

test("HTTP block terminates before downstream middleware and retains security headers", async () => {
  matcher.install(matcher.compile([xmlrpc, hello]));
  const app = express();
  let downstream = 0;
  app.use(securityHeaders, middleware, express.json(), (_req, res) => {
    downstream++;
    res.send("OK");
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => server.once("listening", resolve).once("error", reject));
  function request(path, method, body = "") {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: server.address().port,
          path,
          method,
          headers: { host, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
        },
        async res => {
          const chunks = [];
          for await (const chunk of res) chunks.push(chunk);
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() });
        }
      );
      req.on("error", reject);
      req.end(body);
    });
  }
  try {
    const blocked = await request("/xmlrpc.php?token=ignored", "GET");
    assert.equal(blocked.status, 403);
    assert.equal(blocked.headers["cache-control"], "no-store");
    assert.equal(blocked.headers["x-content-type-options"], "nosniff");
    assert.doesNotMatch(blocked.body, /token/);
    const api = await request(hello.path, "POST", "{");
    assert.equal(api.status, 403, "blocklist precedes the body parser");
    assert.equal(JSON.parse(api.body).messageKey, "url_blocklist.blocked");
    assert.equal(api.headers["x-origin-url-blocklist"], undefined);
    assert.equal((await request(xmlrpc.path, "HEAD")).body, "");
    assert.equal(downstream, 0);
    assert.equal((await request("/XMLRPC.php", "GET")).status, 200);
    assert.equal(downstream, 1);
  } finally {
    matcher.install(new Map());
    await new Promise(resolve => server.close(resolve));
  }
});

test("generated edge rules scope raw paths to the hostname and split Cloudflare groups at 4096 characters", () => {
  const nginx = edge.nginx(host, [xmlrpc, hello], 9);
  assert.match(nginx.http, /\$host:\$request_method:\$request_uri/);
  assert.match(nginx.http, /www\[\.\]example\[\.\]test:\[\^:\]\+:\/xmlrpc\[\.\]php/);
  assert.match(nginx.server, /return 403/);
  assert.match(nginx.accessLogCondition, /^if=\$url_block_/);
  const paths = Array.from({ length: 40 }, (_value, index) => ({ ...hello, path: "/" + index + "x".repeat(500) }));
  const rules = edge.expressions(host, [...paths, xmlrpc]);
  assert.ok(rules.length > 3);
  for (const { action, expression } of rules) {
    assert.equal(action, "block");
    assert.match(expression, /http\.host eq "www\.example\.test"/);
    assert.match(expression, /raw\.http\.request\.uri\.path in/);
    assert.ok(expression.length <= 4096);
  }
  for (const path of paths)
    assert.equal(rules.filter(rule => rule.expression.includes(JSON.stringify(path.path))).length, 1);
});

test("Admin permission routing grants simulations to readers and protects mutations", () => {
  const base = "/api/admin/security-defense/url-blocklist";
  for (const path of ["", "/edge"])
    assert.equal(permissions.forRequest({ originalUrl: base + path, method: "GET" }), "security.read");
  for (const path of ["/preview", "/edge/inspect/", "/whitelist/preview", "/suggestions/preview"])
    assert.equal(permissions.forRequest({ originalUrl: base + path, method: "POST" }), "security.read");
  for (const path of ["/rules", "/restore", "/retry", "/suggestions/apply"])
    assert.equal(permissions.forRequest({ originalUrl: base + path, method: "POST" }), "security.write");
});

test("Nginx ownership requires the proxy to clear an inbound Blocklist marker", () => {
  const baseline = edge.managedNginx(host, [], 0);
  const slot = { content: baseline.http, writable: true, revision: nginxManager.digest(baseline.http) };
  const vhost = [
    baseline.binding,
    "server_name " + host + ";",
    baseline.server,
    baseline.publicProxy,
    ...baseline.probes,
    "access_log /tmp/fixture-access.log " + baseline.accessLogCondition + ";"
  ];
  assert.throws(() => nginxDelivery.selectedSlot([slot, { content: vhost.join("\n") }], host), /nginx_binding_missing/);
  vhost.push(baseline.publicRequest);
  assert.equal(nginxDelivery.selectedSlot([slot, { content: vhost.join("\n") }], host), slot);
});

test("Cloudflare discovery checks hostname, DNS proxy, quota and Skip rules without writing", async t => {
  const zone = "1".repeat(32);
  t.mock.method(cloudflare, "settings", () => ({ enabled: true, zoneId: zone, hasToken: true }));
  t.mock.method(cloudflare, "withZoneLock", work => work({ assert() {} }));
  let failure;
  const result = {
    ["/zones/" + zone]: { name: "example.test", plan: { name: "Free Website" } },
    ["/zones/" + zone + "/dns_records?name=" + host]: [{ name: host, proxied: true }],
    ["/zones/" + zone + "/rulesets/phases/http_request_firewall_custom/entrypoint"]: {
      rules: [{ action: "block" }, { action: "skip" }, { action: "skip", enabled: false }]
    }
  };
  t.mock.method(cloudflare, "request", (path, options) => {
    assert.equal(options, undefined);
    if (failure) throw Object.assign(new Error("provider fixture"), { providerStatus: failure });
    return Promise.resolve(result[path]);
  });
  const inspected = await edge.inspect(host);
  assert.equal(inspected.proxied, true);
  assert.equal(inspected.quota, 5);
  assert.equal(inspected.used, 3);
  assert.equal(inspected.skipRules, 1);
  assert.equal(inspected.verified, null);
  assert.equal((await edge.inspect("unrelated.test")).error, "zone_hostname_mismatch");
  for (const code of [401, 403, 429, 502]) {
    failure = code;
    assert.equal(
      (await edge.inspect(host)).error,
      code === 429 ? "zone_rate_limited" : code === 502 ? "zone_check_failed" : "zone_permission_denied"
    );
  }
});

test("sample validation rejects unmanaged hostnames before reading the policy", async t => {
  t.mock.method(config, "get", () => "https://" + host);
  await assert.rejects(policy.preview({ path: "https://unrelated.test/xmlrpc.php" }), {
    i18nKey: "url_blocklist.host_invalid"
  });
  await assert.rejects(policy.preview({ host, path: "/xmlrpc.php#fragment" }), { i18nKey: "errors.validation" });
});

test("preview names the System rule that matches a sample and reports overlap for that sample", async t => {
  const Snapshot = require("../../models/UrlBlocklistSnapshot");
  const Delivery = require("../../models/UrlBlocklistDelivery");
  const existing = { id: "existing", host, path: "/wp-login.php", layers: ["system"], method: "GET", enabled: true };
  t.mock.method(config, "get", () => "https://" + host);
  t.mock.method(Snapshot, "findOne", () => ({
    sort: () => ({ lean: () => ({ maxTimeMS: async () => ({ _id: 5, rules: [existing] }) }) })
  }));
  t.mock.method(Delivery, "find", () => ({ sort: () => ({ lean: async () => [] }) }));
  const wildcard = { host, path: "/wp-*.php", method: "GET", matchType: "wildcard", enabled: true, layers: ["system"] };
  const shared = await policy.preview({ host, path: "/wp-login.php?t=ok", rule: wildcard });
  assert.equal(shared.systemRule, existing.path);
  assert.equal(shared.sampleOverlap, existing.path);
  const independent = await policy.preview({ host, path: "/wp-setting.php", rule: wildcard });
  assert.equal(independent.systemRule, wildcard.path);
  assert.equal(independent.sampleOverlap, null);
  const protectedSample = await policy.preview({
    host,
    path: "/checkout",
    rule: { ...wildcard, path: "/check*out" }
  });
  assert.equal(protectedSample.protected, true);
  assert.equal(protectedSample.systemRule, null);
});

{
  const plan = require("../../services/urlBlocklistAutomation");

  const automationHost = "blocklist.example.test";
  const automationActor = "1".repeat(24);
  const automationZone = "a".repeat(32);
  const item = layers => ({ host: automationHost, path: "/closed", method: "*", enabled: true, layers });
  const settings = [{ host: automationHost, nginx: ["primary"], zone: automationZone }];

  test("changes produce one stable intent per edge and retain a cleanup intent even with no active rules", () => {
    const initial = { _id: 1, rules: [], automation: settings };
    const next = { _id: 2, rules: [item(["system", "nginx", "cloudflare"])], automation: settings };
    const added = plan.planIntents({ current: initial, next, actor: automationActor });
    assert.deepEqual(
      added.changed.map(value => value.layer),
      ["nginx", "cloudflare"]
    );
    assert.equal(new Set(added.changed.map(plan.jobKey)).size, 2);
    const unchanged = plan.planIntents({
      current: { ...next, intents: added.intents },
      next: { ...next, _id: 3, rules: [{ ...next.rules[0], note: "new note" }] },
      actor: automationActor
    });
    assert.equal(unchanged.changed.length, 0);
    assert.deepEqual(unchanged.intents, added.intents);
    const cleared = plan.planIntents({
      current: { ...next, intents: added.intents },
      next: { ...next, _id: 4, rules: [] },
      actor: automationActor
    });
    assert.deepEqual(
      cleared.changed.map(value => [value.layer, value.revision]),
      [
        ["nginx", 4],
        ["cloudflare", 4]
      ]
    );
  });

  test("moving the same URL holds the old layer until replacement verification and deletion releases the hold", () => {
    const before = [item(["system", "nginx"])];
    const after = [item(["cloudflare"])];
    const holds = plan.transitionHolds(before, after, [], automationActor);
    assert.deepEqual(holds[0].layers, ["system", "nginx"]);
    assert.deepEqual(holds[0].replacement, ["cloudflare"]);
    assert.deepEqual(plan.effectiveRules(after, holds)[0].layers, ["cloudflare", "system", "nginx"]);
    assert.deepEqual(plan.transitionHolds(after, [], holds, automationActor), []);
    assert.deepEqual(plan.transitionHolds(before, [item(["system"])], [], automationActor), []);
  });

  test("automatic admission accepts detected probes or approved unmatched paths and respects exclusions", () => {
    const rule = { ...item(["system"]), reason: "approved_unmatched_path" };
    const policy = { sensitiveEnabled: true, catalog: [rule.path] };
    assert.equal(plan.candidateAllowed(rule, policy, [], []), true);
    assert.equal(plan.candidateAllowed(rule, { ...policy, paused: true }, [], []), false);
    assert.equal(plan.candidateAllowed({ ...rule, path: "/other" }, policy, [], []), false);
    assert.equal(plan.candidateAllowed(rule, policy, [plan.signature(rule)], []), false);
    assert.equal(plan.candidateAllowed(rule, policy, [], [{ ...rule, enabled: false }]), false);
    const noCatalog = { ...policy, catalog: [] };
    const detected = { ...rule, path: "/.env", reason: "sensitive_probe" };
    assert.equal(plan.candidateAllowed(detected, noCatalog, [], []), true);
    assert.equal(plan.candidateAllowed({ ...detected, path: "/.git/config" }, noCatalog, [], []), true);
    assert.equal(plan.candidateAllowed({ ...detected, path: "/ordinary-404" }, noCatalog, [], []), false);
    assert.equal(plan.candidateAllowed({ ...detected, path: "/api/.env" }, noCatalog, [], []), false);
    assert.equal(plan.candidateAllowed({ ...detected, path: "/admin/.env" }, noCatalog, [], []), false);
    assert.equal(plan.candidateAllowed({ ...detected, reason: "unknown" }, noCatalog, [], []), false);
    assert.equal(plan.candidateAllowed({ ...rule, path: "/xmlrpc.php" }, noCatalog, [], []), true);
    assert.equal(plan.candidateAllowed({ ...rule, path: "/ordinary-404" }, noCatalog, [], []), false);
    assert.equal(plan.candidateAllowed(detected, { ...noCatalog, sensitiveEnabled: false }, [], []), false);
    assert.equal(plan.candidateAllowed(detected, noCatalog, [plan.signature(detected)], []), false);
  });
}
