"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("../../services/cronHttp");
const { lookup } = require("../../services/analyticsIpInfo");
const permissions = require("../../services/adminPermissions");

test("IP info requires analytics.read and rejects non-public or malformed addresses before any lookup", async t => {
  const request = t.mock.method(http, "runHttp", async () => ({}));
  assert.equal(
    permissions.forRequest({ method: "POST", originalUrl: "/api/admin/analytics/ip-info" }),
    "analytics.read"
  );
  for (const ip of [
    undefined,
    ["8.8.8.8"],
    "8.8.8.8/json?other",
    "127.0.0.1",
    "192.168.0.1",
    "100.64.0.1",
    "203.0.113.1",
    "::1",
    "::ffff:10.0.0.1",
    "fc00::1",
    "2001:0db8::1",
    "2606:4700::1%eth0"
  ])
    await assert.rejects(lookup(ip), { statusCode: 400, i18nKey: "analytics_v2.ip_public_only" });
  assert.equal(request.mock.callCount(), 0);
});

test("IP info sends just the normalized address and returns bounded, allowlisted IPinfo data", async t => {
  const request = t.mock.method(http, "runHttp", async ({ url }) => ({
    response: JSON.stringify({
      ip: new URL(url).pathname.split("/")[1],
      org: "AS123\n Example",
      country: "VN",
      region: { unexpected: true },
      hostname: "a".repeat(400),
      extra: "private"
    })
  }));
  for (const [input, ip] of [
    ["::ffff:8.8.8.8", "8.8.8.8"],
    ["2606:4700:4700:0:0:0:0:1111", "2606:4700:4700::1111"]
  ]) {
    assert.deepEqual(await lookup(input), { ip, org: "AS123 Example", country: "VN", hostname: "a".repeat(255) });
    assert.deepEqual(request.mock.calls.at(-1).arguments[0], {
      url: "https://ipinfo.io/" + ip + "/json",
      headers: { Accept: "application/json" },
      timeoutSeconds: 5
    });
  }
  assert.equal(request.mock.callCount(), 2);
});

test("IP info rejects unexpected addresses, empty results, quota errors and provider failures without retries", async t => {
  const outcomes = [
    '{"ip":"1.1.1.1","city":"Wrong"}',
    '{"ip":"8.8.8.8"}',
    '{"ip":"8.8.8.8","bogon":true}',
    "<html>provider error</html>",
    new Error("timeout"),
    Object.assign(new Error("Too many requests"), { statusCode: 429 })
  ];
  const request = t.mock.method(http, "runHttp", async () => {
    const outcome = outcomes.shift();
    if (outcome instanceof Error) throw outcome;
    return { response: outcome };
  });
  while (outcomes.length > 1)
    await assert.rejects(lookup("8.8.8.8"), { statusCode: 502, i18nKey: "analytics_v2.ip_unavailable" });
  await assert.rejects(lookup("8.8.8.8"), { statusCode: 429, i18nKey: "analytics_v2.ip_quota" });
  assert.equal(request.mock.callCount(), 6);
});
