const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose"),
  crypto = require("crypto");
const createApp = require("../../app"),
  services = require("../../services"),
  User = require("../../models/User"),
  Model = require("../../models/SiteSeo"),
  Audit = require("../../models/AuditLog"),
  AuthSession = require("../../models/AuthSession"),
  seo = require("../../services/seoManagement"),
  v = require("../../services/seoValidation"),
  inspector = require("../../services/seoInspector"),
  { httpClient } = require("../helpers/core-client");
test(
  "SEO Mongo/HTTP: draft publication, owner proofs, CAS/replay, audit rollback, public output, private guards and restore",
  { timeout: 90000 },
  async () => {
    const uri = process.env.UI3_SEO_MONGO_URI || process.env.WALLET_MONGO_URI || "";
    assert.ok(
      /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci(?:_wallet)?$/.test(uri) || uri === "mongodb://127.0.0.1:37149/app_ci"
    );
    await mongoose.connect(uri, {
      dbName: "app_ci_seo_manager",
      directConnection: uri === "mongodb://127.0.0.1:37149/app_ci"
    });
    await mongoose.connection.dropDatabase();
    const sharedPage = "/share/sample-addon/demo-profile";
    const app = require("express")();
    app.get(sharedPage, (_req, res) => res.send("<!doctype html><html>Public addon fixture</html>"));
    const server = app.use(createApp()).listen(0, "127.0.0.1"),
      oldFetch = inspector.fetchPublic,
      oldAudit = Audit.create,
      oldUrl = process.env.APP_URL;
    try {
      await new Promise(r => server.once("listening", r));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false,
        site_url: base
      });
      const users = await User.create(
        ["admin", "other", "reader", "guest"].map(name => ({
          name,
          username: "seo_" + name,
          email: name + "@example.invalid",
          passwordHash: "unused",
          role: ["admin", "other"].includes(name) ? "admin" : "user",
          permissions: { admin: name === "reader" ? ["seo.read"] : [] },
          settings: { loginAlerts: false }
        }))
      );
      const sessions = [],
        clients = [];
      for (const user of users) {
        const session = await services.auth.createSession(user, { get: () => "SEO test", ip: "127.0.0.1" });
        sessions.push(session);
        clients.push(await httpClient(base, session.token));
      }
      const [admin, other, reader, guest] = clients,
        path = "/api/admin/seo";
      inspector.fetchPublic = async (path, options) => {
        assert.ok(path.startsWith("/"), "SEO must not probe external redirects");
        if (path === sharedPage) v.path(path, options);
        const headers = {
          "user-agent": "SiteSeoBot/1.0",
          ...(options?.draftProbe ? inspector.draftProbeHeaders(path) : {})
        };
        const res = await fetch(base + path, { redirect: "manual", headers });
        return { status: res.status, headers: Object.fromEntries(res.headers), html: await res.text() };
      };
      assert.equal((await guest.request(path)).status, 403);
      assert.equal((await reader.request(path)).status, 200);
      assert.equal(await Model.countDocuments(), 0);
      const draft = v.defaults();
      draft.enabled = true;
      draft.global.title = "ISMD5 <safe> public title";
      draft.global.description = "Public description ".repeat(5);
      draft.global.image = "/image.png";
      draft.verification.google = "public_marker";
      draft.verification.googleFile = "google1234567890abcdef.html";
      draft.schema = { type: "Person", name: "Test person", logo: "", sameAs: [] };
      draft.redirects = [
        { from: "/old", to: "/", status: 301 },
        { from: "/profile-shortcut", to: sharedPage, status: 301 },
        { from: "/external-shortcut", to: "https://example.com/page?ref=seo#section", status: 307 }
      ];
      const body = (revision, extra = {}) => ({ revision, requestId: crypto.randomUUID(), ...extra });
      const input = body(0, { draft });
      assert.equal((await reader.request(path + "/save", "POST", input)).status, 403);
      assert.equal(
        (
          await fetch(base + path + "/save", {
            method: "POST",
            headers: { "content-type": "application/json", cookie: "auth_token=" + sessions[0].token },
            body: JSON.stringify(input)
          })
        ).status,
        403
      );
      assert.equal((await admin.request(path + "/publish", "POST", body(0))).status, 409);
      let saved = await admin.request(path + "/save", "POST", input);
      assert.equal(saved.status, 200, JSON.stringify(saved));
      assert.equal(saved.payload.data.revision, 1);
      assert.equal((await admin.request(path + "/save", "POST", input)).payload.data.replayed, true);
      assert.equal((await other.request(path + "/save", "POST", input)).status, 409);
      assert.doesNotMatch(await (await fetch(base + "/")).text(), /public_marker/);
      const preview = await admin.request(path + "/preview", "POST", { revision: 1, path: "/" });
      assert.equal(preview.status, 200);
      assert.ok(preview.payload.data.receipt);
      const proof = JSON.parse(Buffer.from(preview.payload.data.receipt.split(".")[0], "base64url").toString());
      assert.equal(preview.payload.data.expiresAt, proof.expires);
      assert.ok(proof.expires > Date.now() && proof.expires <= Date.now() + 300000);
      assert.equal((await reader.request(path + "/preview", "POST", { revision: 1, path: "/" })).status, 200);
      const publication = body(1, { previewReceipt: preview.payload.data.receipt });
      assert.equal((await other.request(path + "/publish", "POST", publication)).status, 409);
      await require("../../services/adminDeviceTrust").revokeAll(
        (await AuthSession.findById((await services.auth.verifySession(sessions[0].token)).sessionId)).user
      );
      assert.equal((await admin.request(path + "/publish", "POST", publication)).status, 403);
      await AuthSession.updateOne(
        { user: users[0]._id },
        { $set: { reauthenticatedAt: new Date(), adminDevice: null, credentialVerifiedAt: new Date() } }
      );
      delete admin.jar[require("../../services/adminDeviceTrust").cookieName(users[0])];
      Object.assign(admin.jar, (await httpClient(base, sessions[0].token)).jar);
      assert.equal((await admin.request("/api/auth/admin-access/status")).payload.data.verified, true);
      const published = await admin.request(path + "/publish", "POST", publication);
      assert.equal(published.status, 200, JSON.stringify(published));
      assert.equal(published.payload.data.publishedRevision, 2);
      assert.equal((await admin.request(path + "/publish", "POST", publication)).payload.data.replayed, true);
      const root = await fetch(base + "/", { headers: { Host: "attacker.test" } }),
        html = await root.text();
      assert.match(html, /<title>ISMD5 &lt;safe&gt; public title<\/title>/);
      assert.match(html, /public_marker/);
      assert.match(html, /data-seo-schema nonce="[^"]+"/);
      assert.equal(root.headers.get("link"), "<" + base + '/>; rel="canonical"');
      const map = await (await fetch(base + "/sitemap.xml")).text();
      assert.match(map, /<loc>/);
      assert.doesNotMatch(map, /\/admin|\/old/);
      assert.equal(
        await (await fetch(base + "/google1234567890abcdef.html")).text(),
        "google-site-verification: google1234567890abcdef.html"
      );
      const redirect = await fetch(base + "/old", { redirect: "manual" });
      assert.equal(redirect.status, 301);
      assert.equal(redirect.headers.get("location"), "/");
      const shareRedirect = await fetch(base + "/profile-shortcut", { redirect: "manual" });
      assert.equal(shareRedirect.status, 301);
      assert.equal(shareRedirect.headers.get("location"), sharedPage);
      const outgoing = await fetch(base + "/external-shortcut", { redirect: "manual" });
      assert.equal(outgoing.status, 307);
      assert.equal(outgoing.headers.get("location"), "https://example.com/page?ref=seo#section");
      const shared = await fetch(base + "/profile-shortcut");
      assert.equal(shared.status, 200);
      assert.match(await shared.text(), /Public addon fixture/);
      assert.equal(
        (await fetch(base + "/admin", { redirect: "manual" })).headers.get("x-robots-tag"),
        "noindex, nofollow"
      );
      const check = await reader.request(path + "/check?path=%2F");
      assert.equal(check.status, 200);
      assert.equal(check.payload.data.metadata.title, draft.global.title);
      assert.equal(
        (await reader.request(path + "/diagnostics")).payload.data.items.every(x => x.valid),
        true
      );
      assert.equal((await reader.request(path + "/check?path=%2Fadmin")).status, 400);
      const exported = await reader.request(path + "/export");
      assert.equal(exported.payload.format, "website-seo-v1");
      assert.equal(exported.payload.receipts, undefined);
      const req = {
        user: users[0],
        authSessionId: (await services.auth.verifySession(sessions[0].token)).sessionId,
        lang: "vi",
        get: () => "Test",
        ip: "127.0.0.1"
      };
      const attempts = await Promise.allSettled([
        seo.mutate(
          req,
          body(2, { draft: { ...draft, global: { ...draft.global, title: "First concurrent" } } }),
          "save"
        ),
        seo.mutate(
          req,
          body(2, { draft: { ...draft, global: { ...draft.global, title: "Second concurrent" } } }),
          "save"
        )
      ]);
      assert.equal(attempts.filter(x => x.status === "fulfilled").length, 1);
      assert.equal((await seo.get()).revision, 3);
      assert.equal(
        (await admin.request(path + "/publish", "POST", body(3, { previewReceipt: preview.payload.data.receipt })))
          .status,
        409
      );
      const snapshot = await Model.findById("site").lean(),
        auditCount = await Audit.countDocuments();
      Audit.create = async () => {
        throw Error("Injected atomic audit failure");
      };
      await assert.rejects(seo.mutate(req, body(3, { draft }), "save"), /Injected atomic audit failure/);
      Audit.create = oldAudit;
      assert.equal((await Model.findById("site")).revision, snapshot.revision);
      assert.equal(await Audit.countDocuments(), auditCount);
      const restore = await admin.request(path + "/restore", "POST", body(3, { restoreRevision: 2 }));
      assert.equal(restore.status, 200);
      assert.equal(restore.payload.data.revision, 4);
      assert.equal(restore.payload.data.publishedRevision, 2);
      const bad = { ...draft, pages: [{ path: "/missing-page" }] };
      let next = await admin.request(path + "/save", "POST", body(4, { draft: bad }));
      assert.equal(next.status, 200);
      const badPreview = await admin.request(path + "/preview", "POST", { revision: 5, path: "/missing-page" });
      assert.equal(badPreview.payload.data.receipt, "");
      assert.equal(badPreview.payload.data.expiresAt, null);
      const goodPreview = await admin.request(path + "/preview", "POST", { revision: 5, path: "/" });
      assert.ok(goodPreview.payload.data.receipt);
      assert.equal(
        (await admin.request(path + "/publish", "POST", body(5, { previewReceipt: goodPreview.payload.data.receipt })))
          .status,
        400
      );
      assert.equal((await seo.get()).publishedRevision, 2);
      next = await admin.request(
        path + "/save",
        "POST",
        body(5, { draft: { ...draft, pages: [{ path: "/", index: false }] } })
      );
      assert.equal(next.status, 200);
      const noindexPreview = await admin.request(path + "/preview", "POST", { revision: 6, path: "/" });
      assert.equal(
        (
          await admin.request(
            path + "/publish",
            "POST",
            body(6, { previewReceipt: noindexPreview.payload.data.receipt })
          )
        ).status,
        200
      );
      assert.equal((await fetch(base + "/")).headers.get("x-robots-tag"), "noindex, follow");
      assert.doesNotMatch(await (await fetch(base + "/sitemap.xml")).text(), /<loc>/);

      const homeRedirect = { ...draft, redirects: [...draft.redirects, { from: "/", to: sharedPage, status: 302 }] };
      const rootDraft = await admin.request(path + "/save", "POST", body(7, { draft: homeRedirect }));
      assert.equal(rootDraft.status, 200);
      const savedRootPreview = await admin.request(path + "/preview", "POST", { revision: 8, path: "/" });
      assert.ok(savedRootPreview.payload.data.receipt);
      const rootPublished = await admin.request(
        path + "/publish",
        "POST",
        body(8, { previewReceipt: savedRootPreview.payload.data.receipt })
      );
      assert.equal(rootPublished.status, 200);
      const publicRoot = await fetch(base + "/", { redirect: "manual", headers: inspector.draftProbeHeaders("/old") });
      assert.equal(publicRoot.status, 302);
      assert.equal(publicRoot.headers.get("location"), sharedPage);
      const validProbe = await fetch(base + "/", { redirect: "manual", headers: inspector.draftProbeHeaders("/") });
      assert.equal(validProbe.status, 200);
      assert.match(validProbe.headers.get("cache-control"), /no-store/);
      assert.doesNotMatch(await validProbe.text(), /public_marker/);

      const removal = await admin.request(path + "/save", "POST", body(9, { draft }));
      assert.equal(removal.status, 200);
      const removalPreview = await admin.request(path + "/preview", "POST", { revision: 10, path: "/" });
      assert.ok(removalPreview.payload.data.receipt);
      const removed = await admin.request(
        path + "/publish",
        "POST",
        body(10, { previewReceipt: removalPreview.payload.data.receipt })
      );
      assert.equal(removed.status, 200);
      assert.equal((await fetch(base + "/", { redirect: "manual" })).status, 200);
    } finally {
      inspector.fetchPublic = oldFetch;
      Audit.create = oldAudit;
      await new Promise(r => server.close(r));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      delete globalThis.configs;
      if (oldUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = oldUrl;
    }
  }
);
