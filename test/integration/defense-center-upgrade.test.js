"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const { httpClient } = require("../helpers/core-client");
const uri = process.env.UI3_DEFENSE_MONGO_URI;

async function checkDefenseFilters(call, api) {
  const Event = require("../../models/SecurityDefenseEvent");
  const Quarantine = require("../../models/SecurityQuarantine");
  const now = Date.now();
  const event = { type: "fixture.filter", level: "critical", ip: "2001:db8::1" };
  await Event.insertMany([
    ...[0, 3, 48, 240].map(hours => ({ ...event, createdAt: new Date(now - hours * 3600000) })),
    { ...event, ip: "2001:db8::10" },
    { ...event, ip: "::ffff:192.0.2.1" },
    { ...event, ip: "::ffff:192.0.2.10" },
    { ...event, level: "info" },
    { ...event, type: "fixture.other" }
  ]);
  const events = "security-defense/events?level=critical&ip=2001%3Adb8%3A%3A1&q=fixture.filter&limit=1";
  for (const [period, total] of [
    ["1h", 1],
    ["24h", 2],
    ["7d", 3]
  ]) {
    const page = await call(events + "&page=1&period=" + period);
    assert.equal(page.total, total);
    assert.equal(page.items.length, 1);
  }
  const first = await call(events + "&period=24h");
  assert.ok(first.nextCursor);
  const second = await call(events + "&period=24h&cursor=" + first.nextCursor);
  assert.equal(second.items.length, 1);
  assert.notEqual(first.items[0]._id, second.items[0]._id);
  assert.equal(second.nextCursor, null);

  const row = { reason: "fixture.filter", source: "manual", mode: "block", expiresAt: new Date(now + 3600000) };
  await Quarantine.insertMany([
    { ...row, ip: "192.0.2.1" },
    { ...row, ip: "192.0.2.2", mode: "local" },
    { ...row, ip: "192.0.2.3", source: "automatic" },
    { ...row, ip: "192.0.2.4", expiresAt: new Date(now - 1000) }
  ]);
  const quarantines = "security-defense/quarantines?page=1&source=manual&mode=block&q=fixture.filter";
  const active = await call(quarantines);
  assert.equal(active.total, 1);
  assert.equal(active.items[0].ip, "192.0.2.1");
  assert.equal((await call(quarantines + "&ip=%3A%3Affff%3A192.0.2.1")).total, 1);
  assert.equal((await call("security-defense/events?page=1&ip=192.0.2.1")).total, 1);
  assert.equal((await call(quarantines + "&ip=192.0.2.2")).total, 0);
  for (const path of [
    "events?level=unknown",
    "events?level=info&level=attack",
    "events?period=30d",
    "events?ip=192.0.2",
    "quarantines?source=unknown",
    "quarantines?mode=unknown",
    "quarantines?period=1h"
  ])
    assert.equal((await api.request("/api/admin/security-defense/" + path)).status, 400, path);
  await Event.deleteMany({ type: { $in: ["fixture.filter", "fixture.other"] } });
  await Quarantine.deleteMany({ reason: row.reason });
}

test(
  "Studio publication, request lookup, scoped incident actions and emergency controls through HTTP",
  {
    skip: !uri,
    timeout: 90000
  },
  async t => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:(37129|27017)\/app_ci$/);
    await mongoose.connect(uri, { dbName: "app_ci_defense_upgrade" });
    t.after(() => mongoose.disconnect());
    await mongoose.connection.dropDatabase();
    const services = require("../../services");
    const User = require("../../models/User");
    const Event = require("../../models/SecurityDefenseEvent");
    const Key = require("../../models/ApiKey");
    const Sessions = require("../../models/AuthSession");
    const makeUser = (name, role) =>
      User.create({
        name,
        username: name,
        email: name + "@example.invalid",
        passwordHash: "fixture",
        role,
        permissions: { login: true }
      });
    const admin = await makeUser("fixture_admin", "admin");
    const target = await makeUser("fixture_target", "user");
    const other = await makeUser("fixture_other", "user");
    await services.config.setMany([
      { key: "setup_completed", type: "boolean", value: true },
      { key: "security_defense_auto_local", type: "boolean", value: false }
    ]);
    const app = require("../../app")();
    app.set("trust proxy", "loopback");
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = "http://127.0.0.1:" + server.address().port;
    const session = user => services.auth.createSession(user, { get: () => "synthetic", ip: "127.0.0.1" });
    const auth = await session(admin);
    const api = await httpClient(base, auth.token);
    await require("../helpers/admin-action")(auth.token);
    async function call(path, method, body) {
      const result = await api.request("/api/admin/" + path, method, body);
      assert.ok(result.status < 300, path + ": " + JSON.stringify(result.payload));
      return result.payload.data;
    }
    // Inject an unavailable journal. Neither a DB update nor an external request can escape.
    const Audit = require("../../models/AuditLog");
    const Config = require("../../models/Config");
    // The disposable database starts empty. Wait for Mongoose's index builds
    // before the first configuration transaction competes for the same locks.
    await Promise.all([Audit.init(), Config.init()]);
    const original = Audit.create;
    const cf = services.cloudflareDefense;
    const setUnderAttack = cf.setUnderAttack;
    const editor = require("../../services/codeEditor");
    const archive = editor.archive;
    let exportsStarted = 0;
    editor.archive = async () => {
      exportsStarted++;
      return Buffer.alloc(0);
    };
    let calls = 0;
    cf.setUnderAttack = async () => {
      calls++;
      return { ok: true };
    };
    const before = await Config.findOne({ key: "security_defense_enabled" }).lean();
    try {
      Audit.create = async () => {
        throw new Error("fixture audit failure");
      };
      const url = "/api/admin/security-defense";
      assert.equal((await api.request(url + "/settings", "PUT", { enabled: false })).status, 503);
      assert.deepEqual(await Config.findOne({ key: "security_defense_enabled" }).lean(), before);
      assert.equal((await api.request(url + "/cloudflare/under-attack", "POST", { enabled: true })).status, 503);
      assert.equal(calls, 0);
      assert.equal((await api.request(url + "/cloudflare", "PUT", { escalationThreshold: 71 })).status, 503);
      assert.equal(await Config.exists({ key: "security_cloudflare_escalation_threshold" }), null);
      assert.equal((await api.request("/api/admin/code-editor/export")).status, 503);
      assert.equal(exportsStarted, 0);
      Audit.create = async function (row, ...args) {
        if (row.action?.endsWith(".result")) throw new Error("fixture completion failure");
        return original.call(this, row, ...args);
      };
      assert.equal((await api.request(url + "/cloudflare/under-attack", "POST", { enabled: true })).status, 200);
      assert.equal(calls, 1);
      assert.ok(await Audit.exists({ action: "security.under_attack_enable", "metadata.outcome": "admitted" }));
    } finally {
      editor.archive = archive;
      Audit.create = original;
      cf.setUnderAttack = setUnderAttack;
    }
    const edgeConfig = { escalationThreshold: 72, escalationMinutes: 120, escalateBlockedRequests: false };
    await call("security-defense/cloudflare", "PUT", edgeConfig);
    const recorded = await Audit.findOne({ action: "security.cloudflare_settings" }).lean();
    for (const [field, value] of Object.entries(edgeConfig)) assert.equal(recorded.after[field], value);
    assert.equal(recorded.before.escalationThreshold, 50);
    const retention = require("../../services/retention");
    const cleanup = require("../../services/retentionExecution");
    for (const name of ["securityDefense", "systemLogs", "audit"]) {
      const item = retention.DEFINITIONS[name];
      const model = item.model();
      const now = Date.now(),
        expired = new Date(now - (item.defaultDays + 1) * 86400000);
      const docs = [
        { [item.field]: expired },
        { [item.field]: expired, evidenceHoldUntil: new Date(now + 60000) },
        { [item.field]: new Date(now - 3600000) }
      ];
      const ids = Object.values((await model.collection.insertMany(docs)).insertedIds);
      const selection = retention.collectionFilter(item);
      assert.deepEqual(
        (await model.find({ ...selection, _id: { $in: ids } }).lean()).map(x => String(x._id)),
        [String(ids[0])]
      );
      await cleanup.remove(model, { ...selection, _id: { $in: ids } }, () => {});
      assert.equal(await model.countDocuments({ _id: { $in: ids } }), 2);
      await model.deleteMany({ _id: { $in: ids } });
    }
    const studio = "error-pages/403-defense";
    const center = "security-defense";
    await checkDefenseFilters(call, api);
    const ordinary = await call("error-pages/403");
    let state = await call(studio);
    const pasted = {
      ...state.draft,
      mode: "full",
      html: { ...state.starterHtml, vi: '<link rel="icon" href="/media/logos/favicon.ico">' + state.starterHtml.vi }
    };
    const rejected = await api.request("/api/admin/" + studio + "/save", "POST", {
      revision: state.revision,
      draft: pasted
    });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.payload.messageKey, "layout.document_tag");
    assert.match(rejected.payload.message, /link/);
    assert.equal((await call(studio)).revision, state.revision);
    const largeDraft = {
      ...state.draft,
      mode: "full",
      css: " ".repeat(80 * 1024),
      html: state.starterHtml
    };
    const largeSaved = await call(studio + "/save", "POST", { revision: state.revision, draft: largeDraft });
    assert.equal(largeSaved.draft.css.length, 80 * 1024);
    state.revision = largeSaved.revision;
    const tooLarge = await api.request("/api/admin/" + studio + "/save", "POST", {
      revision: state.revision,
      draft: { ...largeDraft, css: " ".repeat(state.sourceLimits.css + 1) }
    });
    assert.equal(tooLarge.status, 413);
    assert.equal(tooLarge.payload.messageKey, "layout.document_css_size");
    assert.equal((await call(studio)).revision, state.revision);
    state.draft.title.en = "Fixture publication";
    state = await call(studio + "/save", "POST", { revision: state.revision, draft: state.draft });
    const preview = await call(studio + "/preview", "POST", { draft: state.draft, language: "en" });
    assert.match(preview.html, /Fixture publication/);
    const ip = "203.0.113.177";
    await call(center + "/quarantine", "POST", { ip, mode: "local", minutes: 3, reason: "fixture" });
    const block = (path = "/fixture", lang = "en") =>
      fetch(base + path, { headers: { "x-forwarded-for": ip, cookie: "lang=" + lang } });
    let response = await block();
    assert.equal(response.status, 403);
    assert.doesNotMatch(await response.text(), /Fixture publication/);
    state = await call(studio + "/publish", "POST", { revision: state.revision });
    response = await block();
    const id = response.headers.get("x-request-id");
    assert.ok(Number(response.headers.get("retry-after")) > 0);
    const html = await response.text();
    assert.ok(html.includes(id) && html.includes("Fixture publication"));
    await services.securityDefense.flushQuarantineEvents();
    const result = await call(center + "/events?q=" + encodeURIComponent(id));
    const events = result.items.filter(item => item.type === "quarantine.request");
    assert.equal(events.length, 1);
    const [event] = events;
    assert.ok(event?.metadata.host);
    assert.equal(event.occurrences, 2);
    assert.ok(event.lastSeenAt >= event.createdAt);
    assert.equal(event.quarantineBatches, undefined);
    const browser = await puppeteer.launch({
      executablePath: process.env.CHROME_PATH || process.env.PASSKEY_BROWSER_BIN,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      for (const [lang, width, theme] of [
        ["en", 1280, "light"],
        ["vi", 320, "dark"]
      ]) {
        const page = await browser.newPage();
        await page.setViewport({ width, height: 800 });
        await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
        await page.setExtraHTTPHeaders({ "x-forwarded-for": ip });
        await page.setCookie({ name: "lang", value: lang, url: base });
        const doc = await page.goto(base + "/fixture");
        assert.equal(doc.status(), 403);
        assert.equal(await page.$eval("#request-id", el => el.textContent), doc.headers()["x-request-id"]);
        assert.equal(
          await page.$eval("h1", el => el.textContent),
          lang === "en" ? "Fixture publication" : state.draft.title.vi
        );
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.ok(await page.$(".defense-visual svg"));
        assert.ok(await page.$("head style"));
        assert.equal(await page.$('head link[rel="stylesheet"]'), null);
        const grid = await page.$eval(
          ".defense-layout",
          el => getComputedStyle(el).gridTemplateColumns.split(" ").length
        );
        assert.equal(grid, width <= 700 ? 1 : 2);
        await page.click("#copy");
        await page.waitForFunction(() => !!document.querySelector("#status").textContent);
        await page.close();
      }
    } finally {
      await browser.close();
    }
    assert.equal((await (await block("/api/system/config")).json()).code, 403);
    state = await call(studio + "/restore", "POST", { revision: state.revision, id: state.history[0].id });
    assert.match(await (await block()).text(), /Fixture publication/);
    state = await call(studio + "/publish", "POST", { revision: state.revision });
    assert.doesNotMatch(await (await block()).text(), /Fixture publication/);
    assert.deepEqual(await call("error-pages/403"), ordinary);
    const shieldDraft = { ...state.draft, mode: "full", layout: "standalone", html: state.starterHtml, css: "" };
    state = await call(studio + "/save", "POST", { revision: state.revision, draft: shieldDraft });
    assert.equal(state.draft.html.vi, shieldDraft.html.vi);
    const shieldPreview = await call(studio + "/preview", "POST", { draft: state.draft, language: "vi" });
    assert.match(shieldPreview.html, /defense-visual/);
    assert.match(shieldPreview.html, /request-id/);
    const respond = async row => {
      const path = center + "/events/" + row._id + "/action";
      const scope = await call(path);
      await call(path, "POST", scope);
    };
    await respond(event);
    assert.equal((await block()).status, 404);
    const limitsPath = center + "/request-limits";
    const initial = (await call(center + "?summary=1")).requestLimits;
    const limits = Object.fromEntries(
      initial.limits.map(({ scope, requests, windowMinutes }) => [scope, { requests, windowMinutes }])
    );
    limits["public-api"].requests = 1;
    const observed = await call(limitsPath, "PUT", { limits, mode: "observe", revision: initial.revision });
    const openApi = () => fetch(base + "/api/core/openapi.json");
    assert.equal((await openApi()).status, 200);
    assert.equal((await openApi()).status, 200);
    assert.equal((await call(center + "?summary=1")).requestLimits.observed["public-api"], 1);
    const active = await call(limitsPath, "PUT", { limits, revision: observed.revision });
    assert.equal((await openApi()).status, 200);
    const limited = await openApi();
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    assert.equal((await limited.json()).messageKey, "errors.rate_limited");
    assert.equal((await api.request("/api/core/openapi.json")).status, 200);
    const restored = await call(limitsPath, "PUT", { restoreRevision: initial.revision, revision: active.revision });
    assert.equal(restored.limits.find(row => row.scope === "public-api").configured, false);
    assert.equal((await openApi()).status, 200);

    await session(target);
    await session(other);
    await respond(await Event.create({ type: "admin.email", metadata: { kind: "user", target: String(target._id) } }));
    assert.equal(await Sessions.countDocuments({ user: target._id, revokedAt: null }), 0);
    assert.equal(await Sessions.countDocuments({ user: other._id, revokedAt: null }), 1);
    const key = await services.auth.createApiKey(target._id, "fixture");
    const neighbor = await services.auth.createApiKey(target._id, "fixture2");
    await respond(await Event.create({ type: "key.limited", metadata: { kind: "key", target: key.id } }));
    assert.equal((await Key.findById(key.id)).active, false);
    assert.equal((await Key.findById(neighbor.id)).active, true);
    await respond(
      await Event.create({ type: "integration.rejected", metadata: { kind: "integration", target: "github" } })
    );
    assert.ok(services.config.get("defense_pause_github") > Date.now());
    assert.equal(services.config.get("defense_pause_telegram"), null);
    for (const feature of ["registration", "file-upload"]) {
      const path = center + "/emergency/" + feature;
      const paused = await call(path, "PUT", { revision: 0, minutes: 1 });
      assert.equal(paused.active, true);
      if (feature === "file-upload")
        assert.equal((await fetch(base + "/api/addons/file-manager/files/upload", { method: "POST" })).status, 503);
      else assert.equal(require("../../services/registrationPolicy").enabled(), false);
      assert.equal((await call(path, "PUT", { revision: paused.revision, minutes: 0 })).active, false);
    }
    assert.ok(
      await require("../../models/AuditLog").exists({
        action: "security.emergency_resume",
        "metadata.outcome": "succeeded"
      })
    );
  }
);
