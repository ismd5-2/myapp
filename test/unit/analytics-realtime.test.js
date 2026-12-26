const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));
const analytics = require("../../services/analytics");
const analyticsMiddleware = require("../../middleware/analytics");

test("analytics tracks public pages for all accounts but excludes APIs and administration pages", () => {
  const request = (path, user = null) => ({
    method: "GET",
    path,
    user,
    cookies: { qit_cookie_consent: "v1_analytics" }
  });
  assert.equal(analyticsMiddleware.shouldTrack({ method: "GET", path: "/" }), false);
  assert.equal(analyticsMiddleware.shouldTrack(request("/")), true);
  assert.equal(analyticsMiddleware.shouldTrack(request("/profile")), true);
  assert.equal(analyticsMiddleware.shouldTrack(request("/auth/login")), true);
  assert.equal(analyticsMiddleware.shouldTrack(request("/api/system/health")), false);
  assert.equal(analyticsMiddleware.shouldTrack(request("/admin")), false);
  assert.equal(analyticsMiddleware.shouldTrack(request("/", { role: "admin" })), true);
  assert.equal(analyticsMiddleware.shouldTrack(request("/.env")), false);
  assert.equal(analyticsMiddleware.shouldTrack(request("/.env.local")), false);
  assert.equal(analyticsMiddleware.shouldTrack(request("/@fs/.env")), false);
});

test("analytics identifies Googlebot before Chrome and excludes crawler/automation traffic", () => {
  const googlebot =
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/120.0.0.0 Safari/537.36";
  assert.equal(analyticsMiddleware.browserInfo(googlebot).name, "Googlebot");
  assert.equal(analyticsMiddleware.isBot(googlebot), true);
  assert.equal(analyticsMiddleware.isBot("curl/8.5.0"), true);
  assert.equal(
    analyticsMiddleware.shouldTrack({
      method: "GET",
      path: "/",
      user: null,
      get: () => googlebot,
      cookies: { qit_cookie_consent: "v1_analytics" }
    }),
    false
  );
});

test("analytics client metadata is bounded and normalized", () => {
  const value = analytics.normalizeClient({
    screenWidth: 1080,
    screenHeight: 2400,
    viewportWidth: 412,
    viewportHeight: 915,
    pixelRatio: 2.625,
    timezone: "Asia/Ho_Chi_Minh",
    hardwareConcurrency: 8,
    deviceMemory: 8,
    connection: { effectiveType: "4g", downlink: 10, rtt: 50, saveData: false }
  });
  assert.equal(value.viewportWidth, 412);
  assert.equal(value.timezone, "Asia/Ho_Chi_Minh");
  assert.equal(value.connection.effectiveType, "4g");
});

test("presence counts unique visitors and removes disconnected sockets", () => {
  analytics.connectPresence({ socketId: "socket-1", visitorId: "visitor-1", ip: "127.0.0.1" });
  analytics.connectPresence({ socketId: "socket-2", visitorId: "visitor-1", ip: "127.0.0.1" });
  analytics.touchPresence({
    socketId: "socket-1",
    visitorId: "visitor-1",
    path: "/profile",
    client: { platform: "Android" }
  });
  let snapshot = analytics.onlineSnapshot();
  assert.equal(snapshot.visitors, 1);
  assert.equal(snapshot.connections, 2);
  assert.equal(snapshot.items[0].path, "/profile");
  assert.equal(snapshot.items[0].ip, "127.0.0.1");
  analytics.disconnectPresence({ socketId: "socket-1", visitorId: "visitor-1" });
  analytics.disconnectPresence({ socketId: "socket-2", visitorId: "visitor-1" });
  snapshot = analytics.onlineSnapshot();
  assert.equal(snapshot.visitors, 0);
});

test("distributed visitor presence prunes a stale remote socket without dropping an active sibling", () => {
  analytics.clearPresence();
  analytics.connectPresence({ socketId: "local-active", visitorId: "visitor-cluster", ip: "127.0.0.1" });
  analytics.importPresence([
    {
      socketId: "remote-stale",
      visitorId: "visitor-cluster",
      path: "/old-node",
      lastActivity: Date.now() - 120000,
      firstConnectedAt: Date.now() - 180000
    }
  ]);
  const snapshot = analytics.onlineSnapshot();
  assert.equal(snapshot.visitors, 1);
  assert.equal(snapshot.connections, 1);
  analytics.disconnectPresence({ socketId: "local-active", visitorId: "visitor-cluster" });
});

test("Socket.IO and browser runtime wire realtime analytics without exposing admin room to guests", () => {
  const realtime = read("services/realtime.js");
  const scripts = read("public/js/scripts.js");
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");
  assert.match(realtime, /private-admins/);
  assert.match(realtime, /analytics:heartbeat/);
  assert.match(realtime, /analytics:online/);
  assert.match(realtime, /role === "admin"/);
  assert.match(scripts, /setInterval\(\(\) => \{[\s\S]*?socket\.emit\("auth:activity"/);
  assert.match(scripts, /setInterval\(\(\) => \{[\s\S]*?socket\.emit\("analytics:heartbeat"/);
  assert.match(scripts, /setAnalyticsVisitId/);
  assert.match(admin, /addEventListener\("analytics:online"/);
  assert.match(admin, /URL được truy cập nhiều nhất|Top pages/);
});

test("admin visitor list groups identities by IP and keeps grouped history available", () => {
  const service = read("services/analytics.js");
  const routes = read("routers/analytics.js");
  const admin =
    read("admin-assets/js/admin.js") +
    read("admin-assets/js/admin/analytics.js") +
    read("admin-assets/js/admin/users.js") +
    read("admin-assets/js/admin/website.js") +
    read("admin-assets/js/admin/system.js") +
    read("admin-assets/js/admin/addons.js") +
    read("admin-assets/js/admin/security.js");

  assert.match(service, /\$group:\s*\{[\s\S]*\$ip/);
  assert.match(service, /visitorIds:\s*\{ \$addToSet: "\$visitorId" \}/);
  assert.match(service, /visitorCount:\s*\{ \$size: "\$visitorIds" \}/);
  assert.match(service, /async function visitorVisitsByIp/);
  assert.match(routes, /\/ips\/:ip\/visits/);
  assert.match(admin, /Visitor ID/);
  assert.match(admin, /analytics\/ips\//);
});

test("network labels distinguish WARP, proxy edges, VPN, Vietnamese carriers and unclassified IPs", () => {
  const { describe } = require("../../services/analyticsNetwork");
  for (const [ip, kind, provider] of [
    ["2a09:bac5::1", "warp", "Cloudflare"],
    ["2a09:bac7::10", "warp", "Cloudflare"],
    ["2a09:bac8::1", "client"],
    ["104.16.1.1", "edge", "Cloudflare"],
    ["::ffff:172.67.0.1", "edge", "Cloudflare"],
    ["2606:4700::1", "edge", "Cloudflare"],
    ["104.28.0.1", "warp", "Cloudflare"],
    ["104.29.0.1", "client"],
    ["2402:800::1", "client", "Viettel"],
    ["::ffff:116.99.0.1", "client", "Viettel"],
    ["2001:ee0::1", "client", "VNPT"],
    ["2405:4800::1", "client", "FPT Telecom"],
    ["42.1.64.1", "client", "MobiFone"],
    ["45.92.0.1", "vpn", "Mullvad"],
    ["185.159.157.1", "vpn", "Proton VPN"],
    ["82.145.208.1", "proxy", "Opera"],
    ["::ffff:192.168.0.1", "local"],
    ["::1", "local"],
    ["203.0.113.20", "client"],
    ["104.16.0.1, 1.1.1.1", "unknown"],
    [null, "unknown"]
  ]) {
    const network = describe(ip);
    assert.equal(network.kind, kind, ip);
    assert.equal(network.provider, provider, ip);
  }
});

test("analytics alerts only for proxy ranges, without visitor data and at most once every 15 minutes", () => {
  const reports = [];
  const observe = require("../../services/analyticsNetwork").createObserver((...args) => reports.push(args));
  for (const ip of ["2a09:bac5::1", "104.28.0.1", "185.159.157.1", "2402:800::1", "::1", "bogus"])
    assert.equal(observe(ip, 0), false);
  assert.equal(reports.length, 0);
  assert.equal(observe("104.16.1.1", 0), true);
  assert.equal(observe("2606:4700::1", 899999), true);
  assert.equal(reports.length, 1);
  assert.equal(reports[0][1].alert, true);
  assert.doesNotMatch(JSON.stringify(reports), /104\.16|2606:4700/);
  assert.equal(observe("2606:4700::1", 900000), true);
  assert.equal(reports.length, 2);
});

test("analytics accepts complete dual stack Cloudflare feeds and rejects invalid replacements", () => {
  const { parseFeed } = require("../../services/analyticsNetwork");
  const feed = { success: true, result: { ipv4_cidrs: ["104.16.0.0/13"], ipv6_cidrs: ["2606:4700::/32"] } };
  assert.ok(parseFeed(feed).check("104.16.0.1"));
  assert.ok(parseFeed(feed).check("2606:4700::1", "ipv6"));
  assert.throws(() => parseFeed({ ...feed, success: false }));
  for (const invalid of [[], ["127.0.0.1/32"], ["0.0.0.0/0"], ["::/0"], ["10.0.0.0/8"], ["104.16.0.0/33"], ["x"]])
    assert.throws(() => parseFeed({ ...feed, result: { ...feed.result, ipv4_cidrs: invalid } }));
});

function activityClient({ authenticated = true, consent = true, visitId = "a".repeat(24) } = {}) {
  const { EventEmitter } = require("node:events");
  const browser = new EventEmitter(),
    document = new EventEmitter(),
    socket = new EventEmitter();
  const sent = [],
    intervals = new Set(),
    requests = [];
  const App = { request: async path => requests.push(path) };
  const location = { pathname: "/home", origin: "https://example.test" };
  Object.assign(document, {
    cookie: consent ? "qit_cookie_consent=v1_analytics" : "",
    addEventListener: document.on,
    body: { dataset: { appAuthenticated: String(authenticated) } },
    title: "Home",
    querySelector: () => null,
    createElement: () => ({ setAttribute() {} })
  });
  Object.assign(browser, {
    App,
    addEventListener: browser.on,
    dispatchEvent() {},
    innerWidth: 390,
    innerHeight: 800,
    io: () => socket
  });
  socket.timeout = () => socket;
  socket.connect = () => {
    socket.id = String(Number(socket.id || 0) + 1);
    socket.connected = true;
    socket.emit("connect");
    return socket;
  };
  socket.disconnect = () => {
    socket.connected = false;
    socket.emit("disconnect");
    return socket;
  };
  for (const event of [
    "auth:activity",
    "analytics:hello",
    "analytics:heartbeat",
    "analytics:page",
    "analytics:revoke",
    "analytics:leave"
  ])
    socket.on(event, (data, ack) => sent.push({ event, data, ack }));
  const source = fs.readFileSync(path.join(root, "public/js/scripts.js"), "utf8");
  const code = source.slice(source.indexOf("// Shared live connection"), source.indexOf("// Keep the Metronic theme"));
  require("node:vm").runInNewContext(code, {
    App,
    window: browser,
    document,
    Event,
    location,
    URL,
    navigator: { language: "vi" },
    screen: {},
    config: { analytics: { enabled: true, visitId } },
    clearTimeout,
    clearInterval: fn => intervals.delete(fn),
    setInterval(fn, ms) {
      assert.equal(ms, 15000);
      intervals.add(fn);
      return fn;
    }
  });
  socket.connect();
  const tick = () => {
    for (const fn of [...intervals]) fn();
  };
  return { App, browser, document, socket, intervals, requests, tick, sent };
}

test("the shell negotiates activity per connection, preserves old nodes and sends changed device data", () => {
  const { App, browser, socket, intervals, requests, tick, sent } = activityClient();
  const events = () => sent.map(item => item.event);
  assert.deepEqual(events(), ["auth:activity", "analytics:hello"]);
  assert.deepEqual(requests, []);
  const hello = sent[0];
  sent.length = 0;
  tick();
  assert.deepEqual(events(), ["auth:activity", "analytics:heartbeat"]);
  hello.ack(null, { combined: true, initialClient: true });
  sent.length = 0;
  tick();
  assert.deepEqual(events(), ["auth:activity"]);
  assert.equal(sent[0].data.trackVisit, true);
  assert.equal(sent[0].data.useInitialClient, true);
  assert.equal(sent[0].data.client, undefined);
  browser.innerWidth = 1280;
  tick();
  assert.equal(sent[1].data.client.viewportWidth, 1280);
  assert.equal(sent[1].data.useInitialClient, undefined);
  sent.length = 0;
  App.setAnalyticsVisitId("b".repeat(24), "/profile?ignored=1");
  assert.deepEqual(events(), ["analytics:leave", "auth:activity"]);
  assert.equal(sent[1].data.path, "/profile");
  assert.equal(sent[1].data.trackVisit, true);
  socket.disconnect().connect();
  assert.equal(intervals.size, 1);
  hello.ack(null, { combined: true, initialClient: true });
  sent.length = 0;
  tick();
  assert.deepEqual(events(), ["auth:activity", "analytics:heartbeat"]);
  assert.equal(sent[0].data.client.viewportWidth, 1280);
});

test("untracked tabs, consent withdrawal and back/forward cache never queue analytics or duplicate timers", () => {
  const guest = activityClient({ authenticated: false, visitId: "" });
  assert.equal(guest.intervals.size, 0);
  assert.deepEqual(guest.sent, []);
  const tracked = activityClient({ authenticated: false });
  tracked.tick();
  assert.deepEqual(
    tracked.sent.map(item => item.event),
    ["analytics:hello", "analytics:heartbeat"]
  );
  const { browser, document, intervals, sent, tick } = activityClient();
  document.cookie = "qit_cookie_consent=v1_necessary";
  sent.length = 0;
  browser.emit("app:cookie-preference");
  assert.deepEqual(
    sent.map(item => item.event),
    ["analytics:revoke", "auth:activity"]
  );
  browser.emit("pagehide");
  assert.equal(intervals.size, 0);
  browser.emit("pageshow", { persisted: true });
  assert.equal(intervals.size, 1);
  sent.length = 0;
  tick();
  assert.deepEqual(
    sent.map(item => item.event),
    ["auth:activity"]
  );
  assert.equal(sent[0].data.visitId, undefined);
});

test("user presence expires each socket independently and ignores late replicas", t => {
  const users = require("../../services/userPresence");
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now });
  const userId = "presence-test";
  t.after(() => users.invalidate(userId));
  users.applyTouch({ userId, socketId: "mobile", path: "/mobile" });
  t.mock.timers.tick(30000);
  users.applyTouch({ userId, socketId: "desktop", path: "/new" });
  users.applyTouch({ userId, socketId: "mobile", path: "/stale", seenAt: now });
  assert.equal(users.snapshot(userId).path, "/new");
  users.applyTouch({ userId, socketId: "tablet", path: "/latest", userAgent: "tablet" });
  assert.equal(users.snapshot(userId, "desktop").path, "/new");
  users.applyDisconnect({ userId, socketId: "tablet" });
  assert.equal(users.snapshot(userId).path, "/new");
  assert.equal(users.exportState().find(item => item.userId === userId && item.socketId === "desktop").userAgent, "");
  t.mock.timers.tick(15001);
  assert.deepEqual(
    users
      .exportState()
      .filter(item => item.userId === userId)
      .map(item => item.socketId),
    ["desktop"]
  );
  users.applyDisconnect({ userId, socketId: "desktop" });
  assert.equal(users.snapshot(userId).online, false);
});
