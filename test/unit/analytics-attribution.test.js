const test = require("node:test"),
  assert = require("node:assert/strict"),
  source = require("../../services/analyticsAttribution"),
  analytics = require("../../services/analytics"),
  ids = require("../../middleware/analyticsIds");
test("traffic sources use exact referrer hosts, bounded campaign tags and retain uncertain direct evidence", () => {
  for (const [referer, kind] of [
    ["https://www.google.com/search?q=private", "google"],
    ["https://l.facebook.com/l.php?u=private", "facebook"],
    ["https://facebook.com.evil.test/", "other"],
    ["https://example.test/google.com", "other"],
    ["https://zalo.me/", "zalo"]
  ])
    assert.equal(source.classify({ referer }).kind, kind);
  assert.equal(
    source.classify({ query: { utm_source: "facebook", utm_campaign: "x".repeat(300) } }).campaign.length,
    160
  );
  assert.equal(source.classify({ query: { utm_source: ["google"] } }).kind, "direct");
  assert.equal(source.classify({ query: { gclid: "marker" } }).evidence, "click_id");
  assert.equal(source.classify({ fetchSite: "none" }).evidence, "navigation_without_referer");
  assert.equal(
    source.sanitizeReferer("https://user:password@example.test/path?token=private#secret"),
    "https://example.test/path"
  );
});
test("session acquisition keeps internal navigation and affiliate redirects separate from fresh arrivals", () => {
  const previous = { kind: "google", observedAt: new Date(), entryPath: "/" };
  assert.equal(
    source.acquire(source.classify({ referer: "https://site.test/profile", host: "site.test" }), previous, {}),
    previous
  );
  assert.equal(source.acquire(source.classify({ fetchSite: "none" }), previous, { fetchSite: "none" }).kind, "direct");
  assert.equal(
    source.acquire({ kind: "facebook" }, { kind: "affiliate", observedAt: new Date() }, { path: "/auth/register" })
      .kind,
    "affiliate"
  );
  assert.equal(source.historical({ referer: "", host: "site.test" }).kind, "unknown");
  assert.equal(source.historical({ referer: "https://site.test/profile", host: "site.test" }).kind, "unknown");
});
test("analytics cookies rotate malformed identifiers without throwing and keep valid browser IDs", () => {
  const valid = "12345678-1234-1234-1234-123456789abc",
    jar = {},
    res = { cookie: (k, v) => (jar[k] = v) };
  const req = { headers: { cookie: "visitor_id=%; session_id=forged" } };
  assert.doesNotThrow(() => ids.getVisitorId(req, res));
  ids.getSessionId(req, res);
  assert.match(jar.visitor_id, /^[a-f0-9-]{36}$/);
  assert.match(jar.session_id, /^[a-f0-9-]{36}$/);
  assert.equal(ids.getVisitorId({ headers: { cookie: "visitor_id=" + valid } }, res), valid);
});
test("visitor presence clears authenticated identity when the browser becomes a guest", () => {
  analytics.clearPresence();
  const user = { _id: "0123456789abcdef01234567", name: "Owner", passwordHash: "never-export" };
  analytics.connectPresence({ socketId: "one", visitorId: "browser", userId: user._id, user });
  assert.equal(analytics.onlineSnapshot().items[0].user.name, "Owner");
  assert.equal(JSON.stringify(analytics.exportPresence()).includes("never-export"), false);
  analytics.touchPresence({ socketId: "one", visitorId: "browser", userId: null, user: null });
  assert.equal(analytics.onlineSnapshot().items[0].userId, null);
  assert.equal(analytics.onlineSnapshot().items[0].user, null);
  analytics.clearPresence();
});

test("stale remote presence cannot replace a fresh authenticated identity", () => {
  analytics.clearPresence();
  const user = { _id: "0123456789abcdef01234567", name: "Current" };
  analytics.touchPresence({
    socketId: "local",
    visitorId: "browser",
    sessionId: "current",
    userId: user._id,
    user,
    path: "/profile"
  });
  analytics.importPresence([
    {
      socketId: "stale",
      visitorId: "browser",
      sessionId: "old",
      userId: null,
      path: "/old",
      source: { kind: "facebook" },
      lastActivity: Date.now() - 120000
    }
  ]);
  const current = analytics.onlineSnapshot().items[0];
  assert.equal(current.user.name, "Current");
  assert.equal(current.path, "/profile");
  assert.equal(current.sessionId, "current");
  analytics.clearPresence();
});
