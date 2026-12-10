const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../../services/cloudflareManagerDns");

const zone = "example.com";

test("normalizes relative DNS names, IDNs, proxied TTL and IPv6 records", () => {
  assert.deepEqual(D.normalize({ name: "@", type: "A", content: "192.0.2.1", proxied: true, ttl: 600 }, zone), {
    name: zone,
    type: "A",
    ttl: 1,
    proxied: true,
    content: "192.0.2.1"
  });
  assert.equal(D.normalize({ name: "bücher", type: "AAAA", content: "2001:0db8:0::1" }, zone).content, "2001:db8::1");
  assert.equal(D.recordName("_dmarc", zone), "_dmarc.example.com");
  assert.throws(() => D.recordName("host.notexample.com", zone), { statusCode: 400 });
  assert.throws(() => D.recordName("host.example.com.other", zone), { statusCode: 400 });
});

test("detects conflicting CNAME records without rejecting distinct address records", () => {
  const desired = D.normalize({ type: "A", name: "app", content: "192.0.2.1" }, zone);
  const current = { id: "original", ...desired, content: "192.0.2.2" };
  D.validateConflicts([current], desired);
  assert.throws(() => D.validateConflicts([current], { ...desired, type: "CNAME" }), { statusCode: 409 });
  assert.throws(() => D.validateConflicts([current], current), { statusCode: 409 });
});

test("separates cache keys case-sensitively and excludes unrelated or delegated hostnames", () => {
  assert.deepEqual(
    D.parseUrls(
      ["https://APP.example.com/A?x=%2F", "https://app.example.com/A?x=%2F", "https://app.example.com/a"],
      zone
    ),
    ["https://app.example.com/A?x=%2F", "https://app.example.com/a"]
  );
  for (const url of [
    "https://notexample.com/",
    "https://example.com@other.net/",
    "https://example.com/A#x",
    "https://x.lab.example.com/A"
  ])
    assert.throws(() => D.parseUrls([url], zone, ["lab.example.com"]), { statusCode: 400 });
});

test("keeps TXT and CAA payload shape and verifies provider TXT normalization", () => {
  const txt = D.normalize({ name: "spf", type: "TXT", content: "v=spf1 -all" }, zone);
  assert.equal(D.comparable({ ...txt, content: '"v=spf1 -all"' }, txt), true);
  const caa = D.normalize({ name: "@", type: "CAA", data: { flags: 0, tag: "issue", value: "letsencrypt.org" } }, zone);
  assert.deepEqual(caa.data, { flags: 0, tag: "issue", value: "letsencrypt.org" });
  assert.equal(D.comparable({ ...caa, data: { ...caa.data, flags: 128 } }, caa), false);
  assert.equal(D.comparable({ settings: { ipv6_only: true } }, { settings: { ipv6_only: true } }), true);
  assert.equal(D.comparable({ settings: { ipv6_only: false } }, { settings: { ipv6_only: true } }), false);
});

test("DNS import verification checks added and removed values on the public resolver", () => {
  const previous = { type: "AAAA", content: "2001:db8::1" };
  const current = { type: "AAAA", content: "2001:db8::2" };
  assert.equal(D.verifyAnswers([previous], [current], ["2001:0db8:0::2"]), "dns_observed");
  assert.equal(D.verifyAnswers([previous], [current], ["2001:db8::1", "2001:db8::2"]), "dns_pending");
  assert.equal(D.verifyAnswers([previous], [], []), "dns_observed");
  assert.equal(D.verifyAnswers([], [current], []), "dns_pending");
  assert.equal(D.verifyAnswers([], [{ ...current, proxied: true }], ["2001:db8::1"]), "proxy_configured");
  const txt = { type: "TXT", content: '"firstsecond"' };
  assert.equal(D.verifyAnswers([], [txt], [["first", "second"]]), "dns_observed");
});
