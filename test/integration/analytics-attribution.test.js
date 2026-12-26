const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  crypto = require("crypto");
const createApp = require("../../app"),
  services = require("../../services"),
  Visit = require("../../models/Visit"),
  Visitor = require("../../models/Visitor"),
  Session = require("../../models/Session"),
  User = require("../../models/User"),
  Account = require("../../models/AffiliateAccount"),
  analytics = require("../../services/analytics"),
  writer = require("../../services/analyticsWriter");
test(
  "HTTP analytics recognizes authenticated accounts, keeps shared IP history separate and records reliable session sources",
  { timeout: 60000 },
  async () => {
    const uri = process.env.WALLET_MONGO_URI || "";
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/);
    await mongoose.connect(uri, { dbName: "app_ci_analytics_v2" });
    await mongoose.connection.dropDatabase();
    let server;
    try {
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: true,
        single_login_session: false
      });
      const [admin, member, referrer] = await User.create(
        ["Admin", "Member", "Referrer"].map(name => ({
          name,
          username: "analytics_" + name.toLowerCase(),
          email: name.toLowerCase() + "@example.invalid",
          passwordHash: "unused",
          role: name === "Admin" ? "admin" : "user",
          settings: { loginAlerts: false }
        }))
      );
      const sa = await services.auth.createSession(admin, { get: () => "Test", ip: "127.0.0.1" }),
        sm = await services.auth.createSession(member, { get: () => "Test", ip: "127.0.0.1" });
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(r => server.once("listening", r));
      const base = "http://127.0.0.1:" + server.address().port;
      function client(preference = "v1_analytics") {
        const jar = preference ? { qit_cookie_consent: preference } : {};
        return {
          jar,
          async get(path, headers = {}) {
            const r = await fetch(base + path, {
              redirect: "manual",
              headers: {
                "user-agent": "Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36",
                cookie: Object.entries(jar)
                  .map(([k, v]) => k + "=" + v)
                  .join("; "),
                ...headers
              }
            });
            for (const c of r.headers.getSetCookie()) {
              const p = c.split(";")[0],
                i = p.indexOf("=");
              jar[p.slice(0, i)] = p.slice(i + 1);
            }
            await r.text();
            return r;
          }
        };
      }
      async function flush() {
        for (let i = 0; i < 300; i++) {
          if (!writer.stats().active && !writer.stats().pending) return;
          await new Promise(r => setTimeout(r, 10));
        }
        throw Error("Analytics writer did not drain");
      }
      const pending = client(null);
      await pending.get("/");
      await flush();
      assert.equal(pending.jar.visitor_id, undefined);
      assert.equal(await Visit.countDocuments(), 0);
      const refused = client("v1_necessary");
      await refused.get("/");
      await flush();
      assert.equal(refused.jar.session_id, undefined);
      assert.equal(await Visit.countDocuments(), 0);
      const one = client();
      await one.get("/", {
        referer: "https://www.google.com/search?q=secret",
        "user-agent": "Mozilla/5.0 (Linux; Android 10; K) Chrome/159.0.0.0 Mobile Safari/537.36",
        "sec-ch-ua-model": '"SM-A576B"',
        "sec-ch-ua-platform-version": '"16.0.0"'
      });
      await flush();
      const first = await Visit.findOne({ visitorId: one.jar.visitor_id }).lean();
      assert.equal(first.userId, null);
      assert.equal(first.client.model, "Samsung Galaxy A57");
      assert.equal((await analytics.visitors({ query: "Galaxy A57" })).items[0].deviceInfo.os, "Android 16");
      await analytics.updateActivity({
        visitorId: first.visitorId,
        sessionId: first.sessionId,
        visitId: first._id,
        client: { viewportWidth: 390 }
      });
      const [firstVisit] = await analytics.visitorVisits(first.visitorId);
      assert.equal(firstVisit.deviceInfo.label, "Samsung Galaxy A57 · Android 16 · Chrome 159");
      assert.equal(firstVisit.client.viewportWidth, 390);
      assert.equal(first.source.kind, "google");
      assert.equal(first.referer, "https://www.google.com/search");
      await one.get("/", { referer: base + "/profile" });
      await flush();
      assert.equal((await Session.findOne({ sessionId: one.jar.session_id })).source.kind, "google");
      one.jar.auth_token = sa.token;
      await one.get("/", { referer: base + "/auth/login" });
      await flush();
      assert.equal(String((await Visitor.findOne({ visitorId: one.jar.visitor_id })).userId), String(admin._id));
      delete one.jar.auth_token;
      await one.get("/", { referer: base + "/profile" });
      await flush();
      assert.equal((await Visitor.findOne({ visitorId: one.jar.visitor_id })).userId, null);
      assert.equal((await Visit.findById(first._id)).userId, null);
      const two = client();
      two.jar.auth_token = sm.token;
      await two.get("/?utm_source=facebook&utm_campaign=launch");
      await flush();
      const ref = await Account.create({ user: referrer._id, code: crypto.randomBytes(12).toString("hex") }),
        three = client();
      await three.get("/r/" + ref.code, { referer: "https://l.facebook.com/l.php?u=hidden" });
      await three.get("/auth/register", { referer: "https://l.facebook.com/l.php?u=hidden" });
      await flush();
      const affiliateVisits = await Visit.find({ visitorId: three.jar.visitor_id }).lean();
      assert.equal(affiliateVisits.length, 2);
      assert.ok(
        affiliateVisits.every(v => v.source.kind === "affiliate" && v.source.affiliateUserId === String(referrer._id))
      );
      const groups = await analytics.visitors({ days: 1 });
      assert.equal(groups.items.length, 1);
      assert.equal(groups.items[0].network.kind, "local");
      assert.equal((await analytics.dashboard(1)).recentVisits[0].network.kind, "local");
      const users = groups.items[0].users.map(u => String(u._id));
      assert.ok(users.includes(String(admin._id)));
      assert.ok(users.includes(String(member._id)));
      assert.equal(users.includes(String(referrer._id)), false);
      assert.equal(groups.items[0].visitorCount, 3);
      assert.equal(groups.items[0].currentUser, null);
      assert.equal((await analytics.visitors({ days: 1, query: "member@example.invalid" })).items.length, 1);
      analytics.connectPresence({ socketId: "late", visitorId: one.jar.visitor_id, sessionId: one.jar.session_id });
      const currentSession = await Session.findOne({ sessionId: one.jar.session_id }).lean();
      analytics.setSource(one.jar.visitor_id, one.jar.session_id, currentSession.source, currentSession.lastVisitAt);
      await require("../../services/analyticsRecorder").record({
        now: new Date(Date.now() - 60000),
        visitorId: one.jar.visitor_id,
        sessionId: one.jar.session_id,
        userId: admin._id,
        path: "/late",
        ip: "2a09:bac5::1",
        userAgent: "Chrome",
        browser: { name: "Chrome", version: "130" },
        os: { name: "Other", version: "" },
        device: "Desktop",
        bot: false,
        language: "vi",
        host: new URL(base).host,
        protocol: "http",
        referer: "",
        headers: {},
        statusCode: 200,
        visitId: new mongoose.Types.ObjectId(),
        sourceInput: { path: "/late", host: new URL(base).host, protocol: "http", query: { utm_source: "facebook" } }
      });
      assert.equal((await Session.findOne({ sessionId: one.jar.session_id })).source.kind, "google");
      assert.equal((await Visitor.findOne({ visitorId: one.jar.visitor_id })).userId, null);
      assert.equal(analytics.onlineSnapshot().items[0].source.kind, "google");
      const totals = await analytics.sources(1);
      assert.equal(totals.sources.google, 4);
      assert.equal(totals.sources.facebook, 2);
      assert.equal(totals.sources.affiliate, 2);
      const history = await analytics.visitorVisits(one.jar.visitor_id);
      assert.equal(history.find(v => v.path === "/late").network.kind, "warp");
      assert.ok(history.some(v => v.userId?.name === "Admin"));
      assert.ok(history.some(v => v.userId === null));
      await Visit.create({
        visitorId: "legacy",
        sessionId: "legacy",
        ip: "127.0.0.2",
        path: "/",
        referer: "",
        createdAt: new Date()
      });
      assert.equal((await analytics.sources(1)).sources.unknown, 1);
      const reports = require("../../services/analyticsReport");
      const jobs = require("../../services/analyticsJobs");
      const now = Date.now();
      const points = await reports.daily(14);
      assert.equal(points.data.length, 14);
      assert.ok(points.data.at(-1).newVisitors >= 3);
      assert.ok(points.data.at(-1).sessions >= 3);
      const cookie = Object.entries(one.jar)
        .map(([k, v]) => k + "=" + v)
        .join("; ");
      const goals = require("../../services/analyticsGoals");
      assert.equal(await goals.registered({ headers: { cookie: "qit_cookie_consent=v1_necessary" } }), false);
      assert.equal(await goals.registered({ headers: { cookie } }), true);
      const goal = await Session.findOne({ sessionId: one.jar.session_id }).lean();
      assert.ok(goal.registeredAt);
      await goals.registered({ headers: { cookie } });
      assert.equal(+(await Session.findById(goal._id)).registeredAt, +goal.registeredAt);
      const window = reports.windowFor({ period: "7" }, now + 1500);
      const report = await reports.report(window);
      assert.ok(report.stats.visitors >= 3);
      assert.ok(report.stats.views >= 1);
      assert.ok(report.stats.redirects >= 1);
      assert.equal(
        report.channels.reduce((n, v) => n + v.sessions, 0),
        report.stats.sessions
      );
      const file = jobs.csv(report);
      assert.ok(file.includes("sessions"));
      assert.ok(!file.includes(one.jar.visitor_id));
      assert.ok(!file.includes("example.invalid"));
      const tracked = await Visit.findOne({ visitorId: one.jar.visitor_id, contentPage: true });
      const payload = {
        visitorId: tracked.visitorId,
        sessionId: tracked.sessionId,
        visitId: String(tracked._id),
        span: [now - 500, now]
      };
      await analytics.updateActivity(payload);
      const updated = await Visit.findById(tracked._id);
      assert.equal(updated.visibleSpans.length, 1);
      await analytics.updateActivity({ ...payload, sessionId: "other" });
      assert.equal((await Visit.findById(tracked._id)).visibleSpans.length, 1);
      await jobs.backfill({ assertLease() {}, async checkCancellation() {}, async update() {} });
      await jobs.backfill({ assertLease() {}, async checkCancellation() {}, async update() {} });
      await assert.rejects(jobs.generate(member, "analytics.export", {}), { statusCode: 403 });
      const { taskId } = await jobs.generate(admin, "analytics.export", { period: "7" });
      const Record = require("../../models/AnalyticsRecord");
      for (let i = 0; i < 200 && !(await Record.exists({ _id: "csv:" + taskId })); i++)
        await new Promise(r => setTimeout(r, 25));
      assert.ok((await jobs.download(admin, taskId)).includes("sessions"));
      await assert.rejects(jobs.download({ ...admin.toObject(), _id: referrer._id }, taskId), { statusCode: 404 });
      await Record.updateOne({ _id: "csv:" + taskId }, { $set: { until: new Date(0) } });
      await assert.rejects(jobs.download(admin, taskId), { statusCode: 404 });
      const settings = { ...jobs.defaults, frequency: "daily" };
      await jobs.save(admin, settings);
      const sample = await jobs.bulletin(now, settings);
      await jobs.deliver(admin, settings, "test", sample);
      await jobs.deliver(admin, settings, "test", sample);
      assert.equal(await Record.countDocuments({ kind: "notice", owner: admin._id }), 1);
      const prior = await Visit.countDocuments();
      one.jar.qit_cookie_consent = "v1_necessary";
      await one.get("/");
      await flush();
      assert.equal(await Visit.countDocuments(), prior);
      assert.equal(one.jar.visitor_id, "");
      assert.equal(one.jar.session_id, "");
      await one.get("/api/system/health");
      await one.get("/admin");
      await flush();
      assert.equal(await Visit.countDocuments(), prior);
    } finally {
      await new Promise(r => server?.close(r));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      analytics.clearPresence();
    }
  }
);
