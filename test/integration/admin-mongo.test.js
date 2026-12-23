const { deviceFetch: fetch } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const fs = require("fs/promises");
const path = require("path");
// Keep retention fixtures separate from any real backup and other test runs.
// The backup service resolves its root once when the app is imported.
const backupRoot = require("node:fs").mkdtempSync(path.join(require("node:os").tmpdir(), "admin-backups-"));
process.env.BACKUP_ROOT = backupRoot;
test.after(() => fs.rm(backupRoot, { recursive: true, force: true }));
const createApp = require("../../app");
const User = require("../../models/User");
const backupService = require("../../services/backup");
const CronRun = require("../../models/CronRun");
const Visit = require("../../models/Visit");
const Visitor = require("../../models/Visitor");
const Session = require("../../models/Session");
const AuditLog = require("../../models/AuditLog");
const EmailLog = require("../../models/EmailLog");
const SystemLog = require("../../models/SystemLog");
const emailService = require("../../services/email");
const logger = require("../../services/logger");
const nodemailer = require("nodemailer");
const cleanupService = require("../../services/cleanup");
const userPresence = require("../../services/userPresence");
const secretCrypto = require("../../services/secretCrypto");
const { COOKIE_NAME, ANALYTICS_VALUE } = require("../../services/cookieConsent");

const uri = process.env.MONGO_URI || "";
const isolated = /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/.test(uri);

test(
  "Mongo-backed admin login, CSRF, config CRUD and logout",
  { skip: !isolated && "requires the disposable app_ci MongoDB" },
  async t => {
    const previousLocaleDir = process.env.LOCALES_RUNTIME_DIR;
    const localeDir = await fs.mkdtemp(path.join(require("os").tmpdir(), "locales-admin-"));
    process.env.LOCALES_RUNTIME_DIR = localeDir;
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
    const server = createApp().listen(0, "127.0.0.1");
    let uploadedAvatarFile = null;
    let uploadedSiteLogoFile = null;
    const customCssFile = path.join(__dirname, "../..", "public/custom/custom.css");
    const customJsFile = path.join(__dirname, "../..", "public/custom/custom.js");
    let customCssOriginal = "";
    let customJsOriginal = "";
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      customCssOriginal = await fs.readFile(customCssFile, "utf8");
      customJsOriginal = await fs.readFile(customJsFile, "utf8");
      await mongoose.connection.dropDatabase();
      globalThis.configs = Object.freeze({ setup_completed: true });
      const admin = await User.create({
        name: "CI Admin",
        username: "ci_admin",
        email: "ci-admin@example.invalid",
        emailVerification: { verified: true },
        passwordHash: await bcrypt.hash("test-admin-password", 8),
        role: "admin",
        settings: { loginAlerts: false }
      });
      await User.create({
        name: "CI User",
        username: "ci_user",
        email: "ci-user@example.invalid",
        passwordHash: await bcrypt.hash("test-user-password", 8),
        role: "user",
        settings: { loginAlerts: false }
      });

      const analyticsCookie = COOKIE_NAME + "=" + ANALYTICS_VALUE;
      const guestHeaders = {
        "user-agent": "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36",
        "accept-language": "vi-VN,vi;q=0.9"
      };
      const guestWithoutConsent = await fetch(base + "/", { headers: guestHeaders });
      assert.equal(guestWithoutConsent.status, 200);
      assert.equal(guestWithoutConsent.headers.get("x-analytics-visit-id"), null);
      await guestWithoutConsent.text();
      const guestPage = await fetch(base + "/", { headers: { ...guestHeaders, cookie: analyticsCookie } });
      assert.equal(guestPage.status, 200);
      const visitId = guestPage.headers.get("x-analytics-visit-id");
      assert.ok(visitId, "visit ID is returned without waiting for Mongo writes");
      let guestVisit = null;
      for (let attempt = 0; attempt < 40 && !guestVisit; attempt++) {
        guestVisit = await Visit.findById(visitId);
        if (!guestVisit) await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.ok(guestVisit, "analytics is persisted shortly after the response");
      guestVisit.durationMs = 42000;
      guestVisit.pageTitle = "CI Home";
      guestVisit.client = {
        screenWidth: 1080,
        screenHeight: 2400,
        viewportWidth: 412,
        viewportHeight: 915,
        pixelRatio: 2.625,
        timezone: "Asia/Ho_Chi_Minh",
        platform: "Android",
        hardwareConcurrency: 8,
        connection: { effectiveType: "4g", rtt: 50 }
      };
      await guestVisit.save();

      await Visitor.create({
        visitorId: "ci-second-visitor",
        ip: guestVisit.ip,
        userAgent: guestVisit.userAgent,
        browser: "Chrome",
        browserVersion: "140.0",
        os: "Android",
        osVersion: "16",
        device: "Mobile",
        language: "vi-VN",
        lastPath: "/profile",
        firstSeen: new Date(),
        lastSeen: new Date()
      });
      await Visit.create({
        visitorId: "ci-second-visitor",
        sessionId: "ci-second-session",
        ip: guestVisit.ip,
        path: "/profile",
        method: "GET",
        userAgent: guestVisit.userAgent,
        browser: "Chrome",
        browserVersion: "140.0",
        os: "Android",
        osVersion: "16",
        device: "Mobile",
        language: "vi-VN",
        durationMs: 42000,
        lastActivityAt: new Date()
      });

      for (const probePath of ["/.env", "/.env.local", "/@fs/.env"]) {
        const probe = await fetch(base + probePath, {
          headers: { "user-agent": "Mozilla/5.0 Chrome/140.0 Safari/537.36", cookie: analyticsCookie }
        });
        assert.equal(probe.status, 404, probePath);
        assert.equal(probe.headers.get("x-analytics-visit-id"), null, probePath);
      }

      await Visitor.create([
        {
          visitorId: "ci-googlebot",
          ip: "203.0.113.20",
          userAgent: "Googlebot/2.1",
          browser: "Googlebot",
          device: "Other",
          isBot: true,
          lastPath: "/",
          firstSeen: new Date(),
          lastSeen: new Date()
        },
        {
          visitorId: "ci-probe-history",
          ip: "203.0.113.21",
          userAgent: "Mozilla/5.0",
          browser: "Chrome",
          device: "Desktop",
          isBot: false,
          lastPath: "/.env",
          firstSeen: new Date(),
          lastSeen: new Date()
        }
      ]);
      await Visit.create([
        {
          visitorId: "ci-googlebot",
          sessionId: "ci-googlebot-session",
          ip: "203.0.113.20",
          path: "/",
          method: "GET",
          userAgent: "Googlebot/2.1",
          browser: "Googlebot",
          device: "Other",
          isBot: true,
          lastActivityAt: new Date()
        },
        {
          visitorId: "ci-probe-history",
          sessionId: "ci-probe-session",
          ip: "203.0.113.21",
          path: "/.env",
          method: "GET",
          userAgent: "Mozilla/5.0",
          browser: "Chrome",
          device: "Desktop",
          isBot: false,
          lastActivityAt: new Date()
        }
      ]);

      const csrfResult = await fetch(base + "/api/system/csrf-token");
      assert.equal(csrfResult.status, 200);
      const csrf = (await csrfResult.json()).data.csrfToken;
      const csrfCookie = "csrf_token=" + encodeURIComponent(csrf);
      const headers = { "content-type": "application/json", "x-csrf-token": csrf, cookie: csrfCookie };
      const login = await fetch(base + "/api/auth/login", {
        method: "POST",
        headers,
        body: JSON.stringify({ identifier: "ci_admin", password: "test-admin-password" })
      });
      assert.equal(login.status, 200);
      const loginData = (await login.clone().json()).data;
      assert.equal(loginData.redirect, "/admin");
      const loginAuthSetCookie = login.headers.getSetCookie().find(value => value.startsWith("auth_token=")) || "";
      assert.doesNotMatch(loginAuthSetCookie, /Expires=|Max-Age=/i, "unchecked Remember me must use a session cookie");
      const authCookie = loginAuthSetCookie.match(/auth_token=[^;]+/)?.[0];
      assert.ok(authCookie, "login must issue an auth cookie");
      let authorized = { ...headers, cookie: csrfCookie + "; " + authCookie };

      const rememberCsrfResponse = await fetch(base + "/api/system/csrf-token");
      const rememberCsrf = (await rememberCsrfResponse.json()).data.csrfToken;
      const rememberedLogin = await fetch(base + "/api/auth/login", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-csrf-token": rememberCsrf,
          cookie: "csrf_token=" + encodeURIComponent(rememberCsrf)
        },
        body: JSON.stringify({ identifier: "ci_admin", password: "test-admin-password", remember: true })
      });
      assert.equal(rememberedLogin.status, 200);
      assert.equal((await rememberedLogin.clone().json()).data.redirect, "/admin");
      const rememberedAuthCookie =
        rememberedLogin.headers.getSetCookie().find(value => value.startsWith("auth_token=")) || "";
      assert.match(rememberedAuthCookie, /Expires=/i, "Remember me must persist the auth cookie");
      const rememberedAuthPair = rememberedAuthCookie.match(/auth_token=[^;]+/)?.[0];
      assert.ok(rememberedAuthPair);
      // The second login becomes the active session when single-session policy is enabled by the test baseline.
      authorized = { ...headers, cookie: csrfCookie + "; " + rememberedAuthPair };

      // All delivery is mocked: CI must never contact push providers or real devices.
      const webpush = require("web-push");
      const pushService = require("../../services/push");
      const notificationService = require("../../services/notification");
      const PushSubscription = require("../../models/PushSubscription");
      const PushConfig = require("../../models/PushConfig");
      const currentAdmin = await User.findById(admin._id).select("+activeSessionId");
      const normalUser = await User.findOne({ username: "ci_user" });
      const originalSend = webpush.sendNotification;
      const beforePushConfig = globalThis.configs;
      const deliveries = [];
      webpush.sendNotification = async (...args) => {
        deliveries.push(args);
        return { statusCode: 201 };
      };
      try {
        globalThis.configs = Object.freeze({ ...beforePushConfig, site_url: "https://example.com" });
        const keyResponse = await fetch(base + "/api/notifications/push/key", { method: "POST", headers: authorized });
        assert.equal(keyResponse.status, 200);
        const publicKey = (await keyResponse.json()).data.publicKey;
        assert.equal(Buffer.from(publicKey, "base64url").length, 65);
        const again = await fetch(base + "/api/notifications/push/key", { method: "POST", headers: authorized });
        assert.equal((await again.json()).data.publicKey, publicKey);
        const storedKeys = await PushConfig.findById("webpush").select("+privateKey");
        assert.match(storedKeys.privateKey, /^v1\./, "VAPID private key is encrypted");
        const crypto = require("node:crypto"),
          ecdh = crypto.createECDH("prime256v1");
        ecdh.generateKeys();
        const subscription = {
          endpoint: "https://fcm.googleapis.com/fcm/send/ci-mocked-only",
          keys: {
            p256dh: ecdh.getPublicKey().toString("base64url"),
            auth: crypto.randomBytes(16).toString("base64url")
          }
        };
        const deniedGuest = await fetch(base + "/api/notifications/inbox");
        assert.equal(deniedGuest.status, 401);
        const noCsrf = await fetch(base + "/api/notifications/push/subscribe", {
          method: "POST",
          headers: { cookie: authorized.cookie, "content-type": "application/json" },
          body: JSON.stringify(subscription)
        });
        assert.equal(noCsrf.status, 403);
        const registered = await fetch(base + "/api/notifications/push/subscribe", {
          method: "POST",
          headers: authorized,
          body: JSON.stringify(subscription)
        });
        assert.equal(registered.status, 200);
        const active = await fetch(base + "/api/notifications/push/status", { headers: authorized });
        assert.equal((await active.json()).data.subscribed, true);
        await User.updateOne({ _id: admin._id }, { $set: { avatar: "/uploads/avatars/ci.png" } });
        const sent = await fetch(base + "/api/admin/notifications", {
          method: "POST",
          headers: authorized,
          body: JSON.stringify({
            userId: String(admin._id),
            title: "<b>Private title</b>",
            message: "Secret detail",
            senderId: String(normalUser._id),
            url: "/profile"
          })
        });
        assert.equal(sent.status, 201);
        const sentItem = (await sent.json()).data;
        assert.equal(deliveries.length, 1);
        // The notification upgrade intentionally sends visible content in encrypted Web Push.
        assert.deepEqual(JSON.parse(deliveries[0][1]), { title: "<b>Private title</b>", body: "Secret detail" });
        assert.equal(deliveries[0][2].timeout, 5000);
        const inbox = await fetch(base + "/api/notifications/inbox?limit=1", { headers: authorized });
        const inboxData = (await inbox.json()).data;
        assert.equal(inboxData.items[0].id, sentItem.id);
        assert.equal(inboxData.items[0].message, "Secret detail");
        assert.equal(inboxData.unread, 1);
        assert.equal(inboxData.items[0].sender.type, "user");
        assert.equal(inboxData.items[0].sender.name, admin.name);
        assert.equal(inboxData.items[0].sender.avatar, "/uploads/avatars/ci.png");
        assert.deepEqual(Object.keys(inboxData.items[0].sender).sort(), ["avatar", "name", "type"]);
        const readNotice = await fetch(base + "/api/notifications/" + sentItem.id + "/read", {
          method: "PATCH",
          headers: authorized
        });
        assert.equal(readNotice.status, 200);
        const readInbox = await notificationService.inbox(admin._id, "vi");
        assert.equal(readInbox.unread, 0);
        assert.equal(readInbox.items[0].read, true);
        const other = await notificationService.create({
          userId: normalUser._id,
          title: "Other",
          message: "Other account"
        });
        assert.equal(other.sender.type, "system");
        const forbiddenRead = await fetch(base + "/api/notifications/" + other.id + "/read", {
          method: "PATCH",
          headers: authorized
        });
        assert.equal(forbiddenRead.status, 404);
        const invalidRead = await fetch(base + "/api/notifications/not-an-id/read", {
          method: "PATCH",
          headers: authorized
        });
        assert.equal(invalidRead.status, 400);
        const invalidLink = await fetch(base + "/api/admin/notifications", {
          method: "POST",
          headers: authorized,
          body: JSON.stringify({ userId: String(admin._id), title: "Test", message: "Test", url: "//example.org" })
        });
        assert.equal(invalidLink.status, 400);

        const ordinaryLogin = await fetch(base + "/api/auth/login", {
          method: "POST",
          headers,
          body: JSON.stringify({ identifier: "ci_user", password: "test-user-password" })
        });
        const ordinaryCookie = ordinaryLogin.headers.get("set-cookie").match(/auth_token=[^;]+/)[0];
        const forbiddenSend = await fetch(base + "/api/admin/notifications", {
          method: "POST",
          headers: { ...headers, cookie: csrfCookie + "; " + ordinaryCookie },
          body: JSON.stringify({ userId: String(admin._id), title: "Test", message: "Test" })
        });
        assert.equal(forbiddenSend.status, 403);

        await User.updateOne({ _id: admin._id }, { $set: { activeSessionId: new mongoose.Types.ObjectId() } });
        await pushService.deliver(admin._id);
        assert.equal(deliveries.length, 1, "replaced sessions cannot receive new push messages");
        assert.equal(await PushSubscription.countDocuments({ user: admin._id }), 0);
        await User.updateOne({ _id: admin._id }, { $set: { activeSessionId: currentAdmin.activeSessionId } });
        await pushService.subscribe(admin._id, currentAdmin.activeSessionId, subscription, "vi");
        webpush.sendNotification = async () => {
          throw Object.assign(new Error("expired"), { statusCode: 410 });
        };
        await pushService.deliver(admin._id);
        assert.equal(await PushSubscription.countDocuments({ user: admin._id }), 0, "expired endpoints are removed");
        await pushService.subscribe(admin._id, currentAdmin.activeSessionId, subscription, "vi");
        webpush.sendNotification = async () => {
          throw Object.assign(new Error("provider unavailable"), { statusCode: 503 });
        };
        const durable = await notificationService.create({
          userId: admin._id,
          title: "Saved",
          message: "Still available"
        });
        assert.ok(durable.id, "push failure does not discard inbox messages");
        const pageOne = await notificationService.inbox(admin._id, "vi", { limit: 1 });
        assert.ok(pageOne.nextCursor);
        const pageTwo = await notificationService.inbox(admin._id, "vi", { before: pageOne.nextCursor, limit: 1 });
        assert.notEqual(String(pageOne.items[0].id), String(pageTwo.items[0].id));
        const allRead = await fetch(base + "/api/notifications/read-all", { method: "POST", headers: authorized });
        assert.equal(allRead.status, 200);
        assert.equal((await notificationService.inbox(admin._id, "vi")).unread, 0);
        const disabled = await fetch(base + "/api/notifications/push/subscribe", {
          method: "DELETE",
          headers: authorized
        });
        assert.equal(disabled.status, 200);
        assert.equal(await PushSubscription.countDocuments({ user: admin._id }), 0);
      } finally {
        webpush.sendNotification = originalSend;
        globalThis.configs = beforePushConfig;
        await User.updateOne({ _id: admin._id }, { $set: { activeSessionId: currentAdmin.activeSessionId } });
      }

      const overview = await fetch(base + "/api/admin", { headers: authorized });
      assert.equal(overview.status, 200);
      assert.equal((await overview.json()).data.admins, 1);
      const users = await fetch(base + "/api/admin/users", { headers: authorized });
      assert.equal(users.status, 200);
      const userItems = (await users.json()).data.items;
      assert.equal(
        userItems.some(item => item._id === String(admin._id)),
        true
      );

      const analyticsDashboard = await fetch(base + "/api/admin/analytics/dashboard?days=1", { headers: authorized });
      assert.equal(analyticsDashboard.status, 200);
      const analyticsData = (await analyticsDashboard.json()).data;
      assert.ok(analyticsData.stats.visitors >= 1);
      assert.ok(analyticsData.stats.pageViews >= 1);
      assert.ok(analyticsData.stats.averageDurationMs >= 42000);
      assert.equal(
        analyticsData.topPages.some(item => item.path === "/"),
        true
      );
      assert.equal(
        analyticsData.topPages.some(item => item.path === "/.env" || item.path.startsWith("/@fs/")),
        false
      );
      assert.equal(
        analyticsData.browsers.some(item => item._id === "Googlebot"),
        false
      );
      assert.equal(analyticsData.stats.pageViews, 2);

      const analyticsVisitors = await fetch(base + "/api/admin/analytics/visitors?days=1&limit=25", {
        headers: authorized
      });
      assert.equal(analyticsVisitors.status, 200);
      const analyticsVisitorItems = (await analyticsVisitors.json()).data.items;
      assert.equal(analyticsVisitorItems.length, 1);
      assert.equal(typeof analyticsVisitorItems[0].ip, "string");
      assert.equal(analyticsVisitorItems[0].visitorCount, 2);
      assert.equal(analyticsVisitorItems[0].visitorIds.length, 2);
      assert.equal(analyticsVisitorItems[0].visitorIds.includes("ci-second-visitor"), true);

      const analyticsVisitorHistory = await fetch(
        base + "/api/admin/analytics/ips/" + encodeURIComponent(analyticsVisitorItems[0].ip) + "/visits?limit=10",
        { headers: authorized }
      );
      assert.equal(analyticsVisitorHistory.status, 200);
      const groupedVisitorHistory = (await analyticsVisitorHistory.json()).data;
      assert.equal(groupedVisitorHistory.length, 2);
      assert.equal(
        groupedVisitorHistory.some(item => item.visitorId === "ci-second-visitor"),
        true
      );

      const analyticsOnline = await fetch(base + "/api/admin/analytics/online", { headers: authorized });
      assert.equal(analyticsOnline.status, 200);
      assert.equal(typeof (await analyticsOnline.json()).data.visitors, "number");

      const trackingInitial = await fetch(base + "/api/admin/analytics/tracking", { headers: authorized });
      assert.equal((await trackingInitial.json()).data.enabled, true);
      const trackingInvalid = await fetch(base + "/api/admin/analytics/tracking", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ enabled: "false" })
      });
      assert.equal(trackingInvalid.status, 400);
      const trackingOff = await fetch(base + "/api/admin/analytics/tracking", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ enabled: false })
      });
      assert.equal((await trackingOff.json()).data.enabled, false);
      const visitsBeforePause = await Visit.countDocuments();
      const pausedPage = await fetch(base + "/", {
        headers: { "user-agent": "CI tracking paused", cookie: analyticsCookie }
      });
      assert.equal(pausedPage.status, 200);
      assert.equal(pausedPage.headers.get("x-analytics-visit-id"), null);
      assert.doesNotMatch(pausedPage.headers.get("set-cookie") || "", /visitor_id|session_id/);
      assert.equal(await Visit.countDocuments(), visitsBeforePause);
      const pausedOnline = await fetch(base + "/api/admin/analytics/online", { headers: authorized });
      assert.equal((await pausedOnline.json()).data.visitors, 0);
      const historical = await fetch(base + "/api/admin/analytics/dashboard?days=1", { headers: authorized });
      assert.ok((await historical.json()).data.stats.pageViews >= 1);
      const trackingOn = await fetch(base + "/api/admin/analytics/tracking", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ enabled: true })
      });
      assert.equal((await trackingOn.json()).data.enabled, true);
      const resumedPage = await fetch(base + "/", {
        headers: { "user-agent": "CI tracking resumed", cookie: analyticsCookie }
      });
      assert.ok(resumedPage.headers.get("x-analytics-visit-id"));

      const siteSettings = await fetch(base + "/api/admin/site-settings", { headers: authorized });
      assert.equal(siteSettings.status, 200);
      const siteSaved = await fetch(base + "/api/admin/site-settings", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({
          appName: "CI Application",
          description: "CI site description",
          theme: "dark",
          language: "vi",
          maintenance: false,
          announcementEnabled: true,
          announcementTitle: "CI Announcement",
          announcementContent: "Hello from CI"
        })
      });
      assert.equal(siteSaved.status, 200);
      const siteSavedData = (await siteSaved.json()).data;
      assert.equal(siteSavedData.appName, "CI Application");
      assert.equal(siteSavedData.theme, "dark");
      assert.equal(siteSavedData.maintenance, false);
      assert.equal(siteSavedData.announcement.enabled, true);
      assert.equal(siteSavedData.announcement.title, "CI Announcement");

      const homeWithAnnouncement = await fetch(base + "/", { headers: authorized });
      assert.equal(homeWithAnnouncement.status, 200);
      const homeAnnouncementHtml = await homeWithAnnouncement.text();
      assert.match(homeAnnouncementHtml, /announcement:\s*\{/);
      assert.match(homeAnnouncementHtml, /enabled:\s*true/);

      const announcementModal = await fetch(base + "/api/fragments/modal/site/announcement");
      assert.equal(announcementModal.status, 200);
      const announcementHtml = (await announcementModal.json()).data.html;
      assert.match(announcementHtml, /CI Announcement/);
      assert.match(announcementHtml, /data-announcement-snooze="1"/);
      assert.match(announcementHtml, /data-announcement-snooze="3"/);

      const customCode = await fetch(base + "/api/admin/site-code", { headers: authorized });
      assert.equal(customCode.status, 200);
      const customCodeData = (await customCode.json()).data;
      assert.equal(typeof customCodeData.css, "string");
      assert.equal(typeof customCodeData.js, "string");
      let appearanceState = (await (await fetch(base + "/api/admin/layout", { headers: authorized })).json()).data;
      const originalPublicJs = await (await fetch(base + "/custom/custom.js")).text();

      const formattedCss = await fetch(base + "/api/admin/site-code/format", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({ type: "css", code: ".ci-test{color:red}" })
      });
      assert.equal(formattedCss.status, 200);
      assert.match((await formattedCss.json()).data.code, /\.ci-test \{\n  color: red;/);

      const savedCss = await fetch(base + "/api/admin/site-code/css", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ code: ".ci-test{color:red}", revision: appearanceState.revision })
      });
      assert.equal(savedCss.status, 200);
      appearanceState.revision = (await savedCss.json()).data.revision;

      const savedJs = await fetch(base + "/api/admin/site-code/js", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ code: "window.CITest=1", revision: appearanceState.revision })
      });
      assert.equal(savedJs.status, 200);
      const savedJsData = (await savedJs.json()).data;
      assert.match(savedJsData.code, /window\.CITest = 1;/);
      assert.equal(await (await fetch(base + "/custom/custom.js")).text(), originalPublicJs);
      const publishedCode = await fetch(base + "/api/admin/layout/publish", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({ revision: savedJsData.revision, note: "Integration publication" })
      });
      assert.equal(publishedCode.status, 200);
      assert.match(await (await fetch(base + "/custom/custom.js")).text(), /window\.CITest = 1;/);
      assert.equal((await fetch(base + "/custom/custom.js")).status, 200);

      const siteLogoUpdated = await fetch(base + "/api/admin/site-settings/logo", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({
          data: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2J1AAAAAASUVORK5CYII="
        })
      });
      assert.equal(siteLogoUpdated.status, 200);
      const siteLogoPath = (await siteLogoUpdated.json()).data.logo;
      assert.match(siteLogoPath, /^\/uploads\/site\//);
      uploadedSiteLogoFile = path.join(__dirname, "../..", "public", siteLogoPath.replace(/^\//, ""));
      assert.equal((await fetch(base + siteLogoPath)).status, 200);

      const smtpSaved = await fetch(base + "/api/admin/smtp", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({
          host: "smtp.example.invalid",
          port: 465,
          username: "ci-mailer",
          password: "ci-mail-password",
          secure: true,
          from: "CI <noreply@example.invalid>"
        })
      });
      assert.equal(smtpSaved.status, 200);
      const smtpSavedData = (await smtpSaved.json()).data;
      assert.equal(smtpSavedData.host, "smtp.example.invalid");
      assert.equal(smtpSavedData.port, 465);
      assert.equal(smtpSavedData.secure, true);

      const smtpRead = await fetch(base + "/api/admin/smtp", { headers: authorized });
      assert.equal(smtpRead.status, 200);
      const smtpReadData = (await smtpRead.json()).data;
      assert.equal(smtpReadData.username, "ci-mailer");
      assert.equal(smtpReadData.password, undefined);
      assert.equal(smtpReadData.hasPassword, true);
      assert.equal(smtpReadData.from, "CI <noreply@example.invalid>");

      const invalidSender = await fetch(base + "/api/admin/smtp", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ from: "noreply" })
      });
      assert.equal(invalidSender.status, 400, "a bare sender name is rejected before SMTP");
      const originalCreateTransport = nodemailer.createTransport;
      try {
        nodemailer.createTransport = () => ({
          sendMail: async () => ({
            messageId: "<ci-message@example.invalid>",
            accepted: ["ci@example.invalid"],
            rejected: [],
            response: "250 queued"
          })
        });
        await emailService.send({
          to: "ci@example.invalid",
          subject: "CI verification",
          text: "https://example.invalid/confirm?token=private-value",
          html: '<a href="https://example.invalid/confirm?token=private-value">Verify</a>'
        });
        nodemailer.createTransport = () => ({
          sendMail: async () => {
            const error = new Error("451 Invalid from");
            error.code = "EENVELOPE";
            throw error;
          }
        });
        await assert.rejects(emailService.send({ to: "ci@example.invalid", subject: "CI failed", text: "Test" }));
      } finally {
        nodemailer.createTransport = originalCreateTransport;
      }
      const mailList = await fetch(base + "/api/admin/emails", { headers: authorized });
      assert.equal(mailList.status, 200);
      const mailItems = (await mailList.json()).data.items;
      assert.equal(mailItems.length, 2);
      assert.equal(mailItems[0].status, "failed");
      assert.equal(mailItems[1].status, "sent");
      assert.equal(mailItems[1].html, undefined, "list omits message bodies");
      const mailDetail = await fetch(base + "/api/admin/emails/" + mailItems[1]._id, { headers: authorized });
      assert.equal(mailDetail.status, 200);
      const mailBody = (await mailDetail.json()).data;
      assert.equal(mailBody.text, "https://example.invalid/confirm?token=private-value");
      assert.match(mailBody.html, /private-value/);
      assert.equal((await fetch(base + "/api/admin/emails")).status, 401);
      logger.error("ci.system_failure", {
        requestId: "ci-request",
        method: "POST",
        path: "/api/admin/smtp/test",
        statusCode: 500,
        error: new Error("CI stack trace")
      });
      let storedError = null;
      for (let attempt = 0; attempt < 40 && !storedError; attempt++) {
        storedError = await SystemLog.findOne({ requestId: "ci-request" });
        if (!storedError) await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.ok(storedError);
      const storedLogs = await fetch(base + "/api/admin/system/logs", { headers: authorized });
      const foundLog = (await storedLogs.json()).data.find(item => item.requestId === "ci-request");
      assert.match(foundLog.error.stack, /CI stack trace/);

      const newerSystemLog = await SystemLog.create({
        time: new Date(),
        level: "warn",
        message: "ci.incremental_log",
        requestId: "ci-request-new",
        details: { marker: "new-only" }
      });
      const incrementalLogs = await fetch(
        base + "/api/admin/system/logs?after=" + encodeURIComponent(String(storedError._id)) + "&limit=100",
        { headers: authorized }
      );
      assert.equal(incrementalLogs.status, 200);
      const incrementalItems = (await incrementalLogs.json()).data;
      assert.equal(
        incrementalItems.some(item => String(item._id) === String(newerSystemLog._id)),
        true
      );
      assert.equal(
        incrementalItems.some(item => String(item._id) === String(storedError._id)),
        false
      );

      const old = new Date(Date.now() - 100 * 86400000);
      await EmailLog.collection.updateMany({}, { $set: { createdAt: old } });
      await SystemLog.updateOne({ _id: storedError._id }, { $set: { time: old } });
      assert.equal((await cleanupService.emails(90)).deleted, 2);
      assert.ok((await cleanupService.systemLogs(90)).deleted >= 1);

      const profilePage = await fetch(base + "/profile?tab=security", { headers: authorized });
      assert.equal(profilePage.status, 200);
      const profileHtml = await profilePage.text();
      assert.match(profileHtml, /data-account-tab="security"/);
      assert.match(profileHtml, /data-initial-account-tab="security"/);
      assert.match(profileHtml, /id="two-factor-card"/);
      // Account tabs now render their own scripts instead of the removed profile-content.js.
      for (const filename of ["profile-settings.js", "profile-settings-2.js"]) {
        assert.match(profileHtml, new RegExp('src="/js/' + filename.replace(/\./g, "\\.") + '"'));
        const response = await fetch(base + "/js/" + filename, { headers: authorized });
        assert.equal(response.status, 200, filename);
        assert.match(await response.text(), /\/api\/auth\//, filename);
      }
      const security = await fetch(base + "/api/fragments/section/settings/security", { headers: authorized });
      assert.equal(security.status, 200);
      assert.match((await security.json()).data.html, /id="two-factor-card"/);
      const profileSection = await fetch(base + "/api/fragments/section/settings/profile", { headers: authorized });
      assert.equal(profileSection.status, 200);
      const profileSectionHtml = (await profileSection.json()).data.html;
      assert.match(profileSectionHtml, /<form\b[^>]*\bdata-profile-form\b/);
      assert.match(profileSectionHtml, /<input\b[^>]*\bid="profile-display-name"/);

      const profileUpdated = await fetch(base + "/api/auth/profile", {
        method: "PATCH",
        headers: authorized,
        body: JSON.stringify({ name: "CI Admin Updated" })
      });
      assert.equal(profileUpdated.status, 200);
      assert.equal((await profileUpdated.json()).data.user.name, "CI Admin Updated");

      const tinyPng =
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2J1AAAAAASUVORK5CYII=";
      const avatarUpdated = await fetch(base + "/api/auth/avatar", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({ data: tinyPng })
      });
      assert.equal(avatarUpdated.status, 200);
      const avatarPath = (await avatarUpdated.json()).data.user.avatar;
      assert.match(avatarPath, /^\/uploads\/avatars\//);
      uploadedAvatarFile = path.join(__dirname, "../..", "public", avatarPath.replace(/^\//, ""));
      const avatarAsset = await fetch(base + avatarPath);
      assert.equal(avatarAsset.status, 200);

      const legacySettings = await fetch(base + "/settings", { headers: authorized, redirect: "manual" });
      assert.equal(legacySettings.status, 302);
      assert.equal(legacySettings.headers.get("location"), "/profile?tab=security");

      const rejected = await fetch(base + "/api/admin/configs", {
        method: "POST",
        headers: { cookie: authorized.cookie, "content-type": "application/json" },
        body: JSON.stringify({ key: "ci_flag", value: "enabled" })
      });
      assert.equal(rejected.status, 403);

      const created = await fetch(base + "/api/admin/configs", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({ key: "ci_flag", value: "enabled", type: "string" })
      });
      assert.equal(created.status, 201);
      const createdRow = (await created.json()).data;
      const updated = await fetch(base + "/api/admin/configs/ci_flag", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ value: true, type: "boolean", revision: createdRow.revision })
      });
      assert.equal(updated.status, 200);
      const updatedRow = (await updated.json()).data;
      assert.equal(updatedRow.value, true);
      const removed = await fetch(base + "/api/admin/configs/ci_flag", {
        method: "DELETE",
        headers: authorized,
        body: JSON.stringify({ revision: updatedRow.revision })
      });
      assert.equal(removed.status, 200);

      // Import the old language Config before the editor writes any new file data.
      const Config = require("../../models/Config");
      await Config.create({
        key: "language_en",
        type: "object",
        value: { code: "en", name: "English", messages: { login: "Log in" } }
      });
      await Config.create({
        key: "language_keys",
        type: "array",
        value: [{ key: "legacy.imported", values: { vi: "Đã chuyển", en: "Imported" } }]
      });
      await require("../../services/config").refresh();
      assert.equal(await Config.countDocuments({ key: /^language_(?:[a-z]{2}|keys)$/ }), 0);
      assert.equal(require("../../services/i18n").translate("en", "legacy.imported"), "Imported");
      assert.equal(
        JSON.parse(await fs.readFile(path.join(localeDir, "managed.json"), "utf8")).languages.en.messages.login,
        "Log in"
      );

      // Backup/restore/rollback smoke test against the disposable CI database.
      const languageEndpoint = base + "/api/admin/languages";
      assert.equal((await fetch(languageEndpoint)).status, 401);
      const languageInput = {
        code: "fr",
        name: "Français",
        messages: { login: "Connexion", create_an_account: "Créer un compte" }
      };
      const languageCreated = await fetch(languageEndpoint, {
        method: "POST",
        headers: authorized,
        body: JSON.stringify(languageInput)
      });
      assert.equal(languageCreated.status, 201);
      assert.equal(
        (await fetch(languageEndpoint, { method: "POST", headers: authorized, body: JSON.stringify(languageInput) }))
          .status,
        409
      );
      assert.equal(await require("../../models/Config").countDocuments({ key: /^language_(?:[a-z]{2}|keys)$/ }), 0);
      assert.equal(
        JSON.parse(await fs.readFile(path.join(localeDir, "managed.json"), "utf8")).languages.fr.messages.login,
        "Connexion"
      );
      const frenchLogin = await fetch(base + "/auth/login", { headers: { cookie: "lang=fr" } });
      const frenchHtml = await frenchLogin.text();
      assert.match(frenchHtml, /Connexion/);
      assert.match(frenchHtml, /Français/);
      assert.match(frenchHtml, /Créer un compte/);
      const editedLanguage = await fetch(languageEndpoint + "/fr", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ name: languageInput.name, translations: [{ key: "login", value: "Se connecter" }] })
      });
      assert.equal(editedLanguage.status, 200);
      const languageSchema = await fetch(languageEndpoint + "/schema", { headers: authorized });
      assert.equal(languageSchema.status, 200);
      assert.ok(
        (await languageSchema.json()).data.keys.some(
          item => item.key === "auth.password_min" && item.variables.includes("min")
        )
      );
      const customKey = {
        key: "system",
        translations: [
          { code: "vi", value: "Việt Nam" },
          { code: "en", value: "Vietnam" },
          { code: "fr", value: "Vietnam" }
        ]
      };
      const createKey = () =>
        fetch(languageEndpoint + "/keys", { method: "POST", headers: authorized, body: JSON.stringify(customKey) });
      assert.equal((await createKey()).status, 201);
      assert.equal((await createKey()).status, 409);
      // Public translations require a signed page scope; admin-managed keys remain server-side.
      const unscopedTranslations = await fetch(base + "/api/system/translations", {
        headers: { cookie: "lang=en" }
      });
      assert.equal(unscopedTranslations.status, 403);
      assert.equal(require("../../services/i18n").bundle("en", ["system"]).system, "Vietnam");
      const customSchema = await fetch(languageEndpoint + "/schema", { headers: authorized });
      assert.equal((await customSchema.json()).data.keys.find(row => row.key === "system").vi, "Việt Nam");
      const badVariables = await fetch(languageEndpoint + "/fr", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({
          name: "Français",
          translations: [{ key: "auth.password_min", value: "Missing variable" }]
        })
      });
      assert.equal(badVariables.status, 400);

      assert.match(
        await (await fetch(base + "/auth/login", { headers: { cookie: "lang=fr" } })).text(),
        /Se connecter/
      );
      assert.equal((await fetch(languageEndpoint + "/vi", { method: "DELETE", headers: authorized })).status, 409);
      assert.equal((await fetch(languageEndpoint + "/fr", { method: "DELETE", headers: authorized })).status, 200);
      const afterLanguageDelete = await fetch(base + "/api/system/languages");
      assert.equal(
        (await afterLanguageDelete.json()).data.some(item => item.code === "fr"),
        false
      );

      const restoreProbe = await fetch(base + "/api/admin/configs", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({ key: "ci_restore_probe", value: "before", type: "string" })
      });
      assert.equal(restoreProbe.status, 201);
      const revision = async key => (await require("../../models/Config").findOne({ key }).lean())?.revision || 0;
      const maintenance = await fetch(base + "/api/admin/configs/maintenance", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ value: true, type: "boolean", revision: await revision("maintenance") })
      });
      assert.equal(maintenance.status, 200);

      const maintenancePage = await fetch(base + "/", { redirect: "manual" });
      assert.equal(maintenancePage.status, 503);
      assert.match(await maintenancePage.text(), /maintenance|bảo trì|Bảo trì/i);

      const regularLoginPage = await fetch(base + "/login", { redirect: "manual" });
      assert.equal(regularLoginPage.status, 503);

      const adminEntry = await fetch(base + "/login?admin=1", { redirect: "manual" });
      assert.equal(adminEntry.status, 308);
      const maintenanceLane = adminEntry.headers.get("set-cookie")?.match(/maintenance_admin=1/)?.[0];
      assert.ok(maintenanceLane, "admin=1 must issue the maintenance admin lane cookie");

      const laneHeaders = {
        "content-type": "application/json",
        "x-csrf-token": csrf,
        cookie: csrfCookie + "; " + maintenanceLane
      };
      const laneCannotUseAdminApi = await fetch(base + "/api/admin", { headers: laneHeaders });
      assert.equal(laneCannotUseAdminApi.status, 503);

      const normalUserLogin = await fetch(base + "/api/auth/login", {
        method: "POST",
        headers: laneHeaders,
        body: JSON.stringify({ identifier: "ci_user", password: "test-user-password" })
      });
      assert.equal(normalUserLogin.status, 403);

      const maintenanceAdminLogin = await fetch(base + "/api/auth/login", {
        method: "POST",
        headers: laneHeaders,
        body: JSON.stringify({ identifier: "ci_admin", password: "test-admin-password" })
      });
      assert.equal(maintenanceAdminLogin.status, 200);
      const maintenanceCookie = maintenanceAdminLogin.headers.get("set-cookie")?.match(/auth_token=[^;]+/)?.[0];
      assert.ok(maintenanceCookie);
      assert.equal(
        (await fetch(base + "/api/admin", { headers: authorized })).status,
        503,
        "the earlier admin session no longer bypasses maintenance"
      );
      authorized = { ...headers, cookie: csrfCookie + "; " + maintenanceCookie };

      const backupCreated = await fetch(base + "/api/admin/backups", { method: "POST", headers: authorized });
      assert.equal(backupCreated.status, 201);
      const backupId = (await backupCreated.json()).data.id;
      const backupList = await fetch(base + "/api/admin/backups", { headers: authorized });
      assert.equal(backupList.status, 200);
      const listedBackup = (await backupList.json()).data.find(item => item.id === backupId);
      assert.ok(listedBackup);
      assert.ok(listedBackup.sizeBytes > 0, "backup list exposes its calculated size");

      const probeChanged = await fetch(base + "/api/admin/configs/ci_restore_probe", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ value: "after", type: "string", revision: await revision("ci_restore_probe") })
      });
      assert.equal(probeChanged.status, 200);

      const inspected = await fetch(base + "/api/admin/backups/" + encodeURIComponent(backupId) + "/inspect", {
        headers: authorized
      });
      assert.equal(inspected.status, 200);
      const inspectedData = (await inspected.json()).data;
      assert.equal(inspectedData.restorable, true);
      assert.ok(inspectedData.confirmation);

      const restored = await fetch(base + "/api/admin/backups/" + encodeURIComponent(backupId) + "/restore", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({ confirmation: inspectedData.confirmation })
      });
      assert.equal(restored.status, 409);
      assert.equal((await restored.json()).messageKey, "admin.backup_use_recovery_workflow");
      // The retired HTTP route stays blocked. Exercise restore only on this disposable database.
      const restoredData = await backupService.restore(backupId, inspectedData.confirmation);
      assert.ok(restoredData.rollbackId);
      async function loginAfterRestore() {
        assert.equal(
          (await fetch(base + "/api/admin", { headers: authorized })).status,
          503,
          "restore revokes prior sessions"
        );
        const login = await fetch(base + "/api/auth/login", {
          method: "POST",
          headers: laneHeaders,
          body: JSON.stringify({ identifier: "ci_admin", password: "test-admin-password" })
        });
        assert.equal(login.status, 200);
        const cookie = login.headers.get("set-cookie")?.match(/auth_token=[^;]+/)?.[0];
        assert.ok(cookie);
        authorized = { ...headers, cookie: csrfCookie + "; " + cookie };
      }
      await loginAfterRestore();

      const probeAfterRestore = await fetch(base + "/api/admin/configs/ci_restore_probe", { headers: authorized });
      assert.equal(probeAfterRestore.status, 200);
      assert.equal((await probeAfterRestore.json()).data.value, "before");

      const rollbackInspect = await fetch(
        base + "/api/admin/backups/" + encodeURIComponent(restoredData.rollbackId) + "/inspect",
        { headers: authorized }
      );
      assert.equal(rollbackInspect.status, 200);
      const rollbackInfo = (await rollbackInspect.json()).data;
      assert.equal(rollbackInfo.restorable, true);

      const rollbackRestore = await fetch(
        base + "/api/admin/backups/" + encodeURIComponent(restoredData.rollbackId) + "/restore",
        {
          method: "POST",
          headers: authorized,
          body: JSON.stringify({ confirmation: rollbackInfo.confirmation })
        }
      );
      assert.equal(rollbackRestore.status, 409);
      assert.equal((await rollbackRestore.json()).messageKey, "admin.backup_use_recovery_workflow");
      const rollbackResult = await backupService.restore(restoredData.rollbackId, rollbackInfo.confirmation);
      await loginAfterRestore();

      const backupDownload = await fetch(base + "/api/admin/backups/" + encodeURIComponent(backupId) + "/download", {
        headers: authorized
      });
      assert.equal(backupDownload.status, 200);
      assert.match(backupDownload.headers.get("content-disposition") || "", /attachment/i);
      assert.ok((await backupDownload.arrayBuffer()).byteLength > 0);

      const deleteWithoutVerifiedReplacement = await fetch(
        base + "/api/admin/backups/" + encodeURIComponent(backupId),
        { method: "DELETE", headers: authorized }
      );
      assert.equal(deleteWithoutVerifiedReplacement.status, 409);
      assert.equal(
        (await deleteWithoutVerifiedReplacement.json()).messageKey,
        "frontend.trash.local_backup_replacement_unverified"
      );
      const retainedBackup = await fetch(base + "/api/admin/backups/" + encodeURIComponent(backupId) + "/inspect", {
        headers: authorized
      });
      assert.equal(retainedBackup.status, 200);
      assert.equal((await retainedBackup.json()).data.restorable, true);

      const probeAfterRollback = await fetch(base + "/api/admin/configs/ci_restore_probe", { headers: authorized });
      assert.equal(probeAfterRollback.status, 200);
      assert.equal((await probeAfterRollback.json()).data.value, "after");

      const deniedOff = await fetch(base + "/api/admin/configs/maintenance", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ value: false, type: "boolean", revision: await revision("maintenance") })
      });
      assert.equal(deniedOff.status, 409);
      assert.equal((await deniedOff.json()).messageKey, "recovery_center.dispatch_held");
      await require("../helpers/review-restored-queues.cjs")(admin);
      const maintenanceOff = await fetch(base + "/api/admin/configs/maintenance", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ value: false, type: "boolean", revision: await revision("maintenance") })
      });
      assert.equal(maintenanceOff.status, 200);
      const probeRemoved = await fetch(base + "/api/admin/configs/ci_restore_probe", {
        method: "DELETE",
        body: JSON.stringify({ revision: await revision("ci_restore_probe") }),
        headers: authorized
      });
      assert.equal(probeRemoved.status, 200);
      for (const id of [backupId, restoredData.rollbackId, rollbackResult.rollbackId]) {
        if (id) await fs.rm(require("path").join(backupService.BACKUP_ROOT, id), { recursive: true, force: true });
      }

      const preview = await fetch(base + "/api/admin/cron/preview", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({
          schedule: { type: "weekly", weekdays: [1, 5], time: "08:30", timezone: "Asia/Ho_Chi_Minh" }
        })
      });
      assert.equal(preview.status, 200);
      assert.equal((await preview.json()).data.times.length, 5);
      const cronCreated = await fetch(base + "/api/admin/cron", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({
          name: "CI webhook",
          task: "http",
          enabled: false,
          schedule: { type: "interval", intervalSeconds: 5, timezone: "Asia/Ho_Chi_Minh" },
          request: {
            url: "http://example.com/health",
            method: "POST",
            timeoutSeconds: 300,
            body: "{}",
            headers: { "Content-Type": "application/json" },
            saveResponse: true
          }
        })
      });
      assert.equal(cronCreated.status, 201);
      const cronCreatedData = (await cronCreated.json()).data;
      assert.equal(cronCreatedData.request.saveResponse, true);
      assert.equal(cronCreatedData.request.timeoutSeconds, 300);
      assert.equal(cronCreatedData.request.url, "http://example.com/health");
      assert.equal(cronCreatedData.schedule.intervalSeconds, 5);
      const cronId = cronCreatedData._id;
      await CronRun.create({
        job: cronId,
        jobName: "CI webhook",
        task: "http",
        status: "success",
        message: "HTTP 200",
        httpStatus: 200,
        durationMs: 12,
        response: '{"ok":true}',
        startedAt: new Date(Date.now() - 12),
        finishedAt: new Date()
      });
      const cronHistory = await fetch(base + "/api/admin/cron/" + cronId + "/runs?limit=25", { headers: authorized });
      assert.equal(cronHistory.status, 200);
      const cronHistoryItems = (await cronHistory.json()).data;
      assert.equal(cronHistoryItems.length, 1);
      assert.equal(cronHistoryItems[0].response, '{"ok":true}');
      const cronEdited = await fetch(base + "/api/admin/cron/" + cronId, {
        method: "PATCH",
        headers: authorized,
        body: JSON.stringify({
          schedule: { type: "monthly", monthDays: [1, 15], time: "09:00" },
          request: { url: "https://example.com/new", method: "GET", headers: {} }
        })
      });
      assert.equal(cronEdited.status, 200);
      const editedJob = (await cronEdited.json()).data;
      assert.deepEqual(editedJob.schedule.monthDays, [1, 15]);
      assert.equal(editedJob.schedule.timezone, "Asia/Ho_Chi_Minh");
      assert.equal(editedJob.request.url, "https://example.com/new");
      const unsafeCron = await fetch(base + "/api/admin/cron", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({ name: "Unsafe", task: "http", request: { url: "https://127.0.0.1/" } })
      });
      assert.equal(unsafeCron.status, 400);
      const cronRemoved = await fetch(base + "/api/admin/cron/" + cronId, { method: "DELETE", headers: authorized });
      assert.equal(cronRemoved.status, 200);
      assert.equal(await CronRun.countDocuments({ job: cronId }), 1, "archiving preserves Cron history");
      const archivedCron = await require("../../models/CronJob").findById(cronId).lean();
      assert.ok(archivedCron.archivedAt);
      assert.equal(archivedCron.enabled, false);

      const tmproxyCron = await fetch(base + "/api/admin/cron", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({
          name: "CI TMProxy refresh",
          task: "tmproxy",
          enabled: false,
          schedule: { type: "interval", intervalMinutes: 60 }
        })
      });
      assert.equal(tmproxyCron.status, 201);
      const tmproxyJob = (await tmproxyCron.json()).data;
      assert.equal(tmproxyJob.task, "tmproxy");
      assert.equal(tmproxyJob.enabled, false);
      const tmproxyRemoved = await fetch(base + "/api/admin/cron/" + tmproxyJob._id, {
        method: "DELETE",
        headers: authorized
      });
      assert.equal(tmproxyRemoved.status, 200);

      const oldDate = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000);

      const oldAudit = await AuditLog.create({ action: "ci.cleanup.old", resource: "ci", target: "old" });
      await AuditLog.collection.updateOne({ _id: oldAudit._id }, { $set: { createdAt: oldDate, updatedAt: oldDate } });
      const freshAudit = await AuditLog.create({ action: "ci.cleanup.fresh", resource: "ci", target: "fresh" });

      const auditCleanupCreated = await fetch(base + "/api/admin/cron", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({
          name: "CI audit cleanup",
          task: "audit_cleanup",
          enabled: false,
          cleanup: { retentionDays: 30 },
          schedule: { type: "daily", time: "04:10", timezone: "Asia/Ho_Chi_Minh" }
        })
      });
      assert.equal(auditCleanupCreated.status, 201);
      const auditCleanupJob = (await auditCleanupCreated.json()).data;
      assert.equal(auditCleanupJob.cleanup.retentionDays, 30);
      const auditCleanupRun = await fetch(base + "/api/admin/cron/" + auditCleanupJob._id + "/run", {
        method: "POST",
        headers: authorized
      });
      assert.equal(auditCleanupRun.status, 200);
      assert.equal(await AuditLog.exists({ _id: oldAudit._id }), null);
      assert.ok(await AuditLog.exists({ _id: freshAudit._id }));
      await fetch(base + "/api/admin/cron/" + auditCleanupJob._id, { method: "DELETE", headers: authorized });

      const oldVisitor = await Visitor.create({
        visitorId: "ci-cleanup-old-visitor",
        ip: "198.51.100.10",
        userAgent: "CI old",
        lastSeen: oldDate,
        firstSeen: oldDate
      });
      const freshVisitor = await Visitor.create({
        visitorId: "ci-cleanup-fresh-visitor",
        ip: "198.51.100.11",
        userAgent: "CI fresh",
        lastSeen: new Date(),
        firstSeen: new Date()
      });
      const oldSession = await Session.create({
        sessionId: "ci-cleanup-old-session",
        visitorId: oldVisitor.visitorId,
        lastActivity: oldDate
      });
      const freshSession = await Session.create({
        sessionId: "ci-cleanup-fresh-session",
        visitorId: freshVisitor.visitorId,
        lastActivity: new Date()
      });
      const oldVisit = await Visit.create({
        visitorId: oldVisitor.visitorId,
        sessionId: oldSession.sessionId,
        path: "/ci-old"
      });
      await Visit.collection.updateOne({ _id: oldVisit._id }, { $set: { createdAt: oldDate, updatedAt: oldDate } });
      const freshVisit = await Visit.create({
        visitorId: freshVisitor.visitorId,
        sessionId: freshSession.sessionId,
        path: "/ci-fresh"
      });

      const analyticsCleanupCreated = await fetch(base + "/api/admin/cron", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({
          name: "CI analytics cleanup",
          task: "analytics_cleanup",
          enabled: false,
          cleanup: { retentionDays: 30 },
          schedule: { type: "daily", time: "04:20", timezone: "Asia/Ho_Chi_Minh" }
        })
      });
      assert.equal(analyticsCleanupCreated.status, 201);
      const analyticsCleanupJob = (await analyticsCleanupCreated.json()).data;
      const analyticsCleanupRun = await fetch(base + "/api/admin/cron/" + analyticsCleanupJob._id + "/run", {
        method: "POST",
        headers: authorized
      });
      assert.equal(analyticsCleanupRun.status, 200);
      assert.equal(await Visit.exists({ _id: oldVisit._id }), null);
      assert.equal(await Session.exists({ _id: oldSession._id }), null);
      assert.equal(await Visitor.exists({ _id: oldVisitor._id }), null);
      assert.ok(await Visit.exists({ _id: freshVisit._id }));
      assert.ok(await Session.exists({ _id: freshSession._id }));
      assert.ok(await Visitor.exists({ _id: freshVisitor._id }));
      await fetch(base + "/api/admin/cron/" + analyticsCleanupJob._id, { method: "DELETE", headers: authorized });

      const oldBackupId = "2025-01-01T00-00-00-000Z";
      const oldBackupDir = path.join(backupService.BACKUP_ROOT, oldBackupId);
      await fs.rm(oldBackupDir, { recursive: true, force: true });
      await fs.mkdir(oldBackupDir, { recursive: true });
      await fs.writeFile(
        path.join(oldBackupDir, "backup.json"),
        JSON.stringify({
          id: oldBackupId,
          createdAt: oldDate.toISOString(),
          reason: "ci-old"
        })
      );

      // A newer backup by itself does not authorize deletion of the old one.
      const freshBackupId = new Date().toISOString().replace(/[:.]/g, "-") + "-999999";
      const freshBackupDir = path.join(backupService.BACKUP_ROOT, freshBackupId);
      await fs.mkdir(freshBackupDir, { recursive: true });
      await fs.writeFile(
        path.join(freshBackupDir, "backup.json"),
        JSON.stringify({ id: freshBackupId, createdAt: new Date().toISOString(), reason: "ci-fresh" })
      );

      const backupCleanupCreated = await fetch(base + "/api/admin/cron", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({
          name: "CI backup cleanup",
          task: "backup_cleanup",
          enabled: false,
          cleanup: { retentionDays: 30 },
          schedule: { type: "daily", time: "04:30", timezone: "Asia/Ho_Chi_Minh" }
        })
      });
      assert.equal(backupCleanupCreated.status, 201);
      const backupCleanupJob = (await backupCleanupCreated.json()).data;
      const backupCleanupRun = await fetch(base + "/api/admin/cron/" + backupCleanupJob._id + "/run", {
        method: "POST",
        headers: authorized
      });
      assert.equal(backupCleanupRun.status, 200);
      assert.equal((await backupCleanupRun.json()).data.lastStatus, "success");
      await fs.access(oldBackupDir);
      await fs.access(freshBackupDir);
      const plan = await backupService.cleanupPlan({ before: Date.now() - 30 * 86400000 });
      assert.ok(plan.retained.some(item => item.id === oldBackupId && item.reason === "verification"));
      assert.equal(plan.replacement, null);

      // Exercise the same cron path with a verified replacement. Only the
      // verification service is simulated, never the deletion or the cron job.
      const control = require("../../services/backupControl");
      const canReplace = t.mock.method(control, "canReplaceArchivedBackup", async id => id === freshBackupId);
      const proof = t.mock.method(control, "verification", async id =>
        id === freshBackupId ? { result: { success: true, recoveryReady: true } } : null
      );
      try {
        const verifiedRun = await fetch(base + "/api/admin/cron/" + backupCleanupJob._id + "/run", {
          method: "POST",
          headers: authorized
        });
        assert.equal(verifiedRun.status, 200);
        assert.equal((await verifiedRun.json()).data.lastStatus, "success");
      } finally {
        proof.mock.restore();
        canReplace.mock.restore();
      }
      await assert.rejects(fs.access(oldBackupDir), { code: "ENOENT" });
      await fs.access(freshBackupDir);
      await fs.rm(freshBackupDir, { recursive: true, force: true });
      await fetch(base + "/api/admin/cron/" + backupCleanupJob._id, { method: "DELETE", headers: authorized });

      const passwordChanged = await fetch(base + "/api/auth/password/change", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({
          currentPassword: "test-admin-password",
          newPassword: "test-admin-password-new",
          confirmPassword: "test-admin-password-new"
        })
      });
      assert.equal(passwordChanged.status, 200);
      const meAfterPassword = await fetch(base + "/api/auth/me", { headers: authorized });
      assert.equal(meAfterPassword.status, 200);
      const deviceAfterPassword = await fetch(base + "/api/auth/admin-access/password", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({ currentPassword: "test-admin-password-new" })
      });
      assert.equal(deviceAfterPassword.status, 200);

      const emailList = await fetch(base + "/api/admin/email-templates", { headers: authorized });
      assert.equal(emailList.status, 200);
      const templateList = (await emailList.json()).data;
      assert.ok(templateList.reset.body.includes("{{link}}"));
      assert.ok(templateList.login_alert.body.includes("{{ip}}"));
      assert.ok(templateList.login_approval.body.includes("{{code}}"));
      assert.ok(templateList.smtp_test.body);
      const templateRevision = async kind =>
        (
          await require("../../models/DocumentTemplate")
            .findById("email:" + kind)
            .lean()
        )?.revision || 0;
      for (const kind of ["login_alert", "login_approval", "smtp_test"]) {
        const draft = {
          revision: await templateRevision(kind),
          subject: "Custom " + kind + " {{appName}}",
          body: kind === "login_approval" ? "Code {{code}} · {{ip}} · {{userAgent}}" : "Time {{time}} · {{ip}}"
        };
        const updated = await fetch(base + "/api/admin/email-templates/" + kind, {
          method: "PUT",
          headers: authorized,
          body: JSON.stringify(draft)
        });
        assert.equal(updated.status, 200);
        const preview = await fetch(base + "/api/admin/email-templates/" + kind + "/preview", {
          method: "POST",
          headers: authorized,
          body: JSON.stringify(draft)
        });
        assert.equal(preview.status, 200);
        const rendered = (await preview.json()).data;
        assert.match(rendered.subject, /Custom/);
        if (kind === "login_approval") {
          assert.match(rendered.text, /123456/);
          assert.match(rendered.html, /Chrome/);
        }
      }
      const noCode = await fetch(base + "/api/admin/email-templates/login_approval", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({
          subject: "Approval",
          body: "Missing code",
          revision: await templateRevision("login_approval")
        })
      });
      assert.equal(noCode.status, 400);
      const emailUpdated = await fetch(base + "/api/admin/email-templates/reset", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({
          subject: "Lấy lại mật khẩu {{appName}}",
          body: "Mở liên kết {{link}}",
          revision: await templateRevision("reset")
        })
      });
      assert.equal(emailUpdated.status, 200);
      const emailPreview = await fetch(base + "/api/admin/email-templates/reset/preview", {
        method: "POST",
        headers: authorized,
        body: JSON.stringify({ subject: "Demo", body: "Xin chào {{name}}: {{link}}" })
      });
      assert.equal(emailPreview.status, 200);
      assert.match((await emailPreview.json()).data.html, /href=/);
      const rejectedTemplate = await fetch(base + "/api/admin/email-templates/reset", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ subject: "No link", body: "No link", revision: await templateRevision("reset") })
      });
      assert.equal(rejectedTemplate.status, 400);
      const logs = await fetch(base + "/api/admin/system/logs", { headers: authorized });
      assert.equal(logs.status, 200);
      assert.ok(Array.isArray((await logs.json()).data));
      const alertSettings = await fetch(base + "/api/admin/system/alerts", {
        method: "PUT",
        headers: authorized,
        body: JSON.stringify({ enabled: false, recipient: "ci-admin@example.invalid" })
      });
      assert.equal(alertSettings.status, 200);
      const guestLogs = await fetch(base + "/api/admin/system/logs");
      assert.equal(guestLogs.status, 401);

      const secondLogin = await fetch(base + "/api/auth/login", {
        method: "POST",
        headers,
        body: JSON.stringify({ identifier: "ci_admin", password: "test-admin-password-new" })
      });
      assert.equal(secondLogin.status, 200);
      const secondCookie = secondLogin.headers.get("set-cookie")?.match(/auth_token=[^;]+/)?.[0];
      assert.ok(secondCookie);
      const secondHeaders = { ...headers, cookie: csrfCookie + "; " + secondCookie };
      const managedUser = await User.findOne({ username: "ci_user" });
      const userActivityUrl = base + "/api/admin/users/" + managedUser._id + "/activity";
      assert.equal((await fetch(userActivityUrl)).status, 401);
      const socket = {
        id: "ci-user-socket",
        data: {
          userId: String(managedUser._id),
          ip: "192.0.2.10",
          userAgent: "CI browser"
        }
      };
      await userPresence.touch(socket, {
        path: "/profile",
        client: { timezone: "Asia/Ho_Chi_Minh", language: "vi-VN", screenWidth: 400 }
      });
      const activityOnline = (await (await fetch(userActivityUrl, { headers: secondHeaders })).json()).data;
      assert.equal(activityOnline.presence.online, true);
      assert.equal(activityOnline.presence.path, "/profile");
      assert.equal(activityOnline.presence.client.timezone, "Asia/Ho_Chi_Minh");
      await userPresence.disconnect(socket);
      const activityOffline = (await (await fetch(userActivityUrl, { headers: secondHeaders })).json()).data;
      assert.equal(activityOffline.presence.online, false);
      assert.equal(activityOffline.lastPath, "/profile");
      assert.ok(activityOffline.lastSeenAt);

      const encryptedSecret = secretCrypto.encrypt("JBSWY3DPEHPK3PXP");
      await User.updateOne(
        { _id: managedUser._id },
        {
          $set: { "settings.f2a.secret": encryptedSecret, "settings.f2a.active": true }
        }
      );
      const toggleUrl = base + "/api/admin/users/" + managedUser._id + "/2fa";
      const pause = await fetch(toggleUrl, {
        method: "PATCH",
        headers: secondHeaders,
        body: JSON.stringify({ active: false })
      });
      assert.equal(pause.status, 200);
      assert.equal((await pause.json()).data.enrolled, true);
      const savedSecret = await User.findById(managedUser._id).select("+settings.f2a.secret");
      assert.equal(savedSecret.settings.f2a.secret, encryptedSecret);
      assert.equal(savedSecret.settings.f2a.active, false);
      const resume = await fetch(toggleUrl, {
        method: "PATCH",
        headers: secondHeaders,
        body: JSON.stringify({ active: true })
      });
      assert.equal(resume.status, 200);
      assert.equal((await User.findById(managedUser._id)).settings.f2a.active, true);

      const passwordUrl = base + "/api/admin/users/" + managedUser._id + "/password";
      assert.equal(
        (
          await fetch(passwordUrl, {
            method: "POST",
            headers: secondHeaders,
            body: JSON.stringify({ password: "t00-weak" })
          })
        ).status,
        400
      );
      const changed = await fetch(passwordUrl, {
        method: "POST",
        headers: secondHeaders,
        body: JSON.stringify({ password: "ci-new-password-123" })
      });
      assert.equal(changed.status, 200);
      const hashed = await User.findById(managedUser._id).select("+passwordHash");
      assert.equal(await bcrypt.compare("ci-new-password-123", hashed.passwordHash), true);
      assert.equal(await bcrypt.compare("test-user-password", hashed.passwordHash), false);
      assert.equal(
        (
          await fetch(base + "/api/admin/users/" + admin._id + "/password", {
            method: "POST",
            headers: secondHeaders,
            body: JSON.stringify({ password: "new-admin-password" })
          })
        ).status,
        400
      );
      assert.equal(
        (await fetch(base + "/api/auth/me", { headers: authorized })).status,
        401,
        "the original login is rejected after another successful login"
      );
      const staleGuestPage = await fetch(base + "/auth/login", {
        headers: authorized,
        redirect: "manual"
      });
      assert.equal(staleGuestPage.status, 200, "a replaced session can open the login page");
      assert.match(
        staleGuestPage.headers.get("set-cookie") || "",
        /auth_token=;.*Expires=/i,
        "the replaced auth cookie is cleared on guest pages"
      );
      assert.equal(
        (await fetch(base + "/api/admin", { headers: secondHeaders })).status,
        200,
        "the newest login remains valid"
      );
      assert.equal(
        (await fetch(base + "/api/auth/me", { headers: authorized })).status,
        401,
        "a previous token cannot regain access"
      );

      const deviceCookies = await require("../helpers/core-client").sessionCookies(
        base,
        secondCookie.slice("auth_token=".length)
      );
      secondHeaders.cookie +=
        "; " +
        deviceCookies
          .filter(cookie => cookie.name.startsWith("admin_device_"))
          .map(cookie => cookie.name + "=" + cookie.value)
          .join("; ");
      await require("../helpers/addons-regressions")({ base, authorized: secondHeaders, actor: admin._id });
      await require("../helpers/files-layout-regressions")({ base, authorized: secondHeaders, actor: admin._id });
      await require("../helpers/addon-native-regressions")({ base, authorized: secondHeaders, actor: admin._id });
      await require("../helpers/food-order-regressions")({ base, authorized: secondHeaders, actor: admin._id });

      const logout = await fetch(base + "/api/auth/logout", { method: "POST", headers: secondHeaders });
      assert.equal(logout.status, 200);
      const denied = await fetch(base + "/api/admin", { headers: secondHeaders });
      assert.equal(denied.status, 401);
    } finally {
      await new Promise((resolve, reject) => server.close(error => (error ? reject(error) : resolve())));
      if (uploadedAvatarFile) await fs.rm(uploadedAvatarFile, { force: true }).catch(() => {});
      if (uploadedSiteLogoFile) await fs.rm(uploadedSiteLogoFile, { force: true }).catch(() => {});
      if (customCssOriginal) await fs.writeFile(customCssFile, customCssOriginal, "utf8").catch(() => {});
      if (customJsOriginal) await fs.writeFile(customJsFile, customJsOriginal, "utf8").catch(() => {});
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      delete globalThis.configs;
      await fs.rm(localeDir, { recursive: true, force: true });
      if (previousLocaleDir === undefined) delete process.env.LOCALES_RUNTIME_DIR;
      else process.env.LOCALES_RUNTIME_DIR = previousLocaleDir;
    }
  }
);
