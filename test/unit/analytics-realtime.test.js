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
