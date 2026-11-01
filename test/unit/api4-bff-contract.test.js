const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const middleware = require("../../middleware");
const bff = require("../../services/api4Bff");
const gateway = require("../../services/api4Gateway");
const slo = require("../../services/sloCapacity");
const wallet = require("../../services/wallet");
const notifications = require("../../services/notification");
const permissions = require("../../services/adminPermissions");
const jobQueue = require("../../services/jobQueue");
const health = require("../../services/health");
const capacity = require("../../services/clusterCapacity");
const fs = require("node:fs");
const path = require("node:path");

test("API4 BFF aggregates only the authenticated user's fields and keeps source modules reusable", async () => {
  const original = {
    get: wallet.get,
    inbox: notifications.inbox,
    can: permissions.can,
    list: jobQueue.list,
    snapshot: slo.snapshot,
    ready: health.ready
  };
  const seen = [];
  const user = {
    _id: "000000000000000000000031",
    name: "Test",
    username: "test",
    email: "private@example.net",
    role: "user"
  };
  const req = { user, lang: "vi" };
  try {
    wallet.get = async id => {
      seen.push(["wallet", id]);
      return { balance: 123, currency: "VND" };
    };
    notifications.inbox = async (id, lang, params) => {
      seen.push(["inbox", id, lang, params.limit]);
      return { items: [], unread: 3, nextCursor: null };
    };
    const web = await bff.web(req);
    const mobile = await bff.mobile(req);
    assert.equal(web.client, "web");
    assert.equal(web.notifications.unread, 3);
    assert.equal(mobile.client, "mobile");
    assert.equal(mobile.notificationPreferences.security.locked, true);
    assert.equal(mobile.notificationPreferences.security.inApp, true);
    assert.equal("email" in web.user, false);
    assert.equal("passwordHash" in web.user, false);
    assert.deepEqual(seen, [
      ["wallet", user._id],
      ["inbox", user._id, "vi", 5],
      ["wallet", user._id],
      ["inbox", user._id, "vi", 10]
    ]);
    permissions.can = (_user, grant) => grant === "jobs.read";
    jobQueue.list = async query => {
      assert.equal(query.status, "failed");
      return { items: [{ status: "failed" }], total: 1 };
    };
    slo.snapshot = async () => {
      throw Error("must never fetch system SLO without grant");
    };
    health.ready = () => ({ ready: true, checks: { mongodb: "up" } });
    const admin = await bff.admin({ user: { ...user, role: "admin" } });
    assert.equal(admin.jobs.total, 1);
    assert.equal(admin.capacity, undefined);
    assert.equal(admin.health.ready, true);
    permissions.can = () => false;
    const noGrant = await bff.admin(req);
    assert.equal(noGrant.jobs, undefined);
    assert.equal(noGrant.capacity, undefined);
  } finally {
    wallet.get = original.get;
    notifications.inbox = original.inbox;
    permissions.can = original.can;
    jobQueue.list = original.list;
    slo.snapshot = original.snapshot;
    health.ready = original.ready;
  }
});

test("API4 version manifest is stable, additive, and does not invent deprecation dates", () => {
  const manifest = gateway.manifest();
  assert.deepEqual(manifest.bff.supported, [1]);
  assert.deepEqual(manifest.core.supported, [1]);
  assert.deepEqual(manifest.deprecations, []);
  assert.equal(manifest.compatibility, "existing-routes-unchanged");
  assert.equal(gateway.SUPPORTED.bff[0], 1);
});

test("API4 BFF router enforces session/admin gates, no-store and explicit version", async () => {
  const prevAuth = middleware.auth,
    prevAdmin = middleware.admin;
  const old = { web: bff.web, mobile: bff.mobile, admin: bff.admin };
  let server;
  try {
    middleware.auth = (req, res, next) => {
      if (req.get("X-Test-Auth") !== "ok") return res.apiError(401, "errors.unauthorized");
      req.user = { _id: "000000000000000000000001", name: "Safe", role: "user" };
      next();
    };
    middleware.admin = (req, res, next) =>
      req.get("X-Test-Admin") === "ok" ? next() : res.apiError(403, "errors.forbidden");
    bff.web = async () => ({ client: "web" });
    bff.mobile = async () => ({ client: "mobile" });
    bff.admin = async () => ({ client: "admin" });
    const router = require("../../routers/api4Bff");
    const app = express();
    app.use((_req, res, next) => {
      res.apiSuccess = value => res.json({ status: true, data: value });
      res.apiError = (code, message) => res.status(code).json({ status: false, message });
      next();
    });
    app.use("/api/bff/v1", router);
    app.use((err, _req, res, _next) => res.apiError(err.statusCode || 500, err.i18nKey || "error"));
    server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    const call = async (path, headers = {}) => {
      const response = await fetch(base + path, { headers });
      return { status: response.status, headers: response.headers, body: await response.json() };
    };
    const url = "/api/bff/v1/web/bootstrap";
    const anon = await call(url);
    assert.equal(anon.status, 401);
    const normal = await call(url, { "X-Test-Auth": "ok", "X-API-Version": "1" });
    assert.equal(normal.status, 200);
    assert.equal(normal.body.data.client, "web");
    assert.equal(normal.headers.get("x-api-version"), "1");
    assert.equal(normal.headers.get("cache-control"), "private, no-store");
    assert.match(normal.headers.get("vary"), /X-API-Version/);
    assert.equal((await call(url, { "X-Test-Auth": "ok", "X-API-Version": "2" })).status, 406);
    assert.equal((await call("/api/bff/v1/mobile/bootstrap", { "X-Test-Auth": "ok" })).body.data.client, "mobile");
    assert.equal((await call("/api/bff/v1/admin/overview", { "X-Test-Auth": "ok" })).status, 403);
    assert.equal(
      (
        await call("/api/bff/v1/admin/overview", {
          "X-Test-Auth": "ok",
          "X-Test-Admin": "ok"
        })
      ).body.data.client,
      "admin"
    );
    const meta = await call("/api/bff/v1/meta", { "X-Test-Auth": "ok" });
    assert.equal(meta.body.data.bff.current, 1);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    middleware.auth = prevAuth;
    middleware.admin = prevAdmin;
    Object.assign(bff, old);
  }
});

test("API4 SLO records per BFF consumer and cluster accepts older node snapshots", () => {
  for (const [path, group] of [
    ["/api/bff/v1/web/bootstrap", "bffWeb"],
    ["/api/bff/v1/mobile/bootstrap", "bffMobile"],
    ["/api/bff/v1/admin/overview", "bffAdmin"]
  ]) {
    assert.equal(slo.classify({ method: "GET", path }), group);
    slo.record(group, 19, true, 200);
    const metric = slo.__test.summary(group, slo.DEFAULT_SETTINGS.slo[group], 1);
    assert.ok(metric.samples >= 1);
  }
  const histogram = capacity.BOUNDS.map((_, i) => (i === 4 ? 4 : 0));
  const now = Date.now();
  const basic = {
    measuredAt: new Date(now).toISOString(),
    release: { coreVersion: "1", releaseSha: "a".repeat(40) },
    settings: { minSamples: 1, slo: Object.fromEntries(slo.GROUPS.map(key => [key, slo.DEFAULT_SETTINGS.slo[key]])) },
    slo: Object.fromEntries(slo.GROUPS.map(key => [key, { samples: 4, errors: 0, ratePerSecond: 1, histogram }])),
    clusterTransport: { configured: true, connected: true },
    capacity: {
      requestRatePerSecond: 4,
      socketConnections: 0,
      process: { rssMb: 100, heapUsedMb: 50 },
      eventLoop: { p95Ms: 5 },
      jobs: { backlog: 0 },
      webhooks: { backlog: 0 }
    }
  };
  const older = JSON.parse(JSON.stringify(basic));
  for (const key of ["bffWeb", "bffMobile", "bffAdmin"]) delete older.slo[key];
  const aggregate = capacity.aggregate(
    [
      { summary: basic, measuredAt: basic.measuredAt },
      { summary: older, measuredAt: older.measuredAt }
    ],
    basic,
    now,
    2
  );
  assert.equal(aggregate.slo.bffWeb.samples, 4);
  assert.equal(aggregate.slo.auth.samples, 8);
  assert.equal(aggregate.cluster.activeNodes, 2);
  assert.equal(aggregate.cluster.status, "healthy");
  const wiring = fs.readFileSync(path.resolve(__dirname, "../../routers/index.js"), "utf8");
  assert.match(wiring, /app\.use\("\/api\/bff\/v1", require\("\.\/api4Bff"\)\)/);
});

test("web dashboard BFF keeps owner-scoped summaries, bounded addon cards and partial failures", async () => {
  const commerce = require("../../services/commerce");
  const affiliate = require("../../services/affiliate");
  const catalog = require("../../services/addons/catalog");
  const old = { get: wallet.get, cart: commerce.getCart, summary: affiliate.summary, list: catalog.list };
  const req = { user: { _id: "000000000000000000000123" } };
  const calls = [];
  try {
    wallet.get = async id => {
      assert.equal(id, req.user._id);
      calls.push("wallet");
      return { balance: 42000, currency: "VND", private: "no" };
    };
    commerce.getCart = async actor => {
      assert.equal(actor, req);
      calls.push("cart");
      return { total: 12000, items: [{ quantity: 2, delivery: "private" }, { quantity: 1 }] };
    };
    affiliate.summary = async actor => {
      assert.equal(actor, req);
      calls.push("affiliate");
      return { users: 3, clicks: 6, code: "private" };
    };
    catalog.list = async actor => {
      assert.equal(actor, req);
      calls.push("addons");
      return Array.from({ length: 7 }, (_, i) => ({
        id: "item-" + i,
        userEnabled: i !== 0,
        pinned: i === 6,
        name: "Card",
        href: "/addons/item-" + i
      }));
    };
    const data = await bff.dashboard(req);
    assert.deepEqual(calls.sort(), ["addons", "affiliate", "cart", "wallet"]);
    assert.deepEqual(data.wallet.data, { balance: 42000, currency: "VND" });
    assert.deepEqual(data.cart.data, { quantity: 3, total: 12000 });
    assert.deepEqual(data.affiliate.data, { users: 3, clicks: 6 });
    assert.equal(data.addons.data.total, 6);
    assert.equal(data.addons.data.items.length, 4);
    assert.equal(data.addons.data.items[0].id, "item-6");
    assert.doesNotMatch(JSON.stringify(data), /private/);
    wallet.get = async () => {
      throw new Error("secret connection string");
    };
    const partial = await bff.dashboard(req);
    assert.deepEqual(partial.wallet, { status: "unavailable", data: null });
    assert.equal(partial.cart.status, "ok");
    assert.doesNotMatch(JSON.stringify(partial), /secret/);
    wallet.get = () => new Promise(() => {});
    const timeoutStart = Date.now();
    const timeout = await bff.dashboard(req);
    assert.equal(timeout.wallet.status, "unavailable");
    assert.equal(timeout.cart.status, "ok");
    assert.ok(Date.now() - timeoutStart < 3500, "one hung source must not hold all dashboard cards");
  } finally {
    wallet.get = old.get;
    commerce.getCart = old.cart;
    affiliate.summary = old.summary;
    catalog.list = old.list;
  }
});
