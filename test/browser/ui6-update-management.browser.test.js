"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const test = require("node:test");
const puppeteer = require("puppeteer-core");
const { Server } = require("socket.io");
const { bundle } = require("../../services/i18n");
const { select } = require("../../services/frontendI18n");

const root = path.resolve(__dirname, "../..");
const locales = {
  en: require("../../locales/en.json"),
  vi: require("../../locales/vi.json")
};
const oldRepo = "old-owner/widget";
const canonical = "new-owner/widget";
const profile = "ISMD5_PROD_AAAAAAAAAAAAAAAA_";
const otherProfile = "ISMD5_PROD_BBBBBBBBBBBBBBBB_";
const sha = "a".repeat(40);
const configPath = "/api/admin/system/updates/github/config";
const activeStep = "verify / Verify candidate production SSH key with host pin";

function projection(revision, status, options = {}) {
  const observedAt = Date.now();
  const now = Math.floor(observedAt / 1000);
  const candidateId = options.candidateId || profile;
  const active = status === "active";
  const verified = status === "verified_waiting_activation";
  const noCandidate = status === "idle";
  return {
    version: 2,
    revision,
    observedAt,
    identity: {
      status: active ? "current" : "repository_moved",
      configuredName: active ? canonical : oldRepo,
      canonicalName: canonical
    },
    setup: {
      status,
      appConfigured: true,
      candidateId: noCandidate ? null : candidateId,
      repository: noCandidate ? null : canonical,
      activeProfile: active ? candidateId : null,
      requestedAt: now - 10,
      updatedAt: now,
      expiresAt: options.expiresAt || now + 3590,
      sha,
      canActivate: verified && (!options.reason || options.activationPending === true),
      activationPending: options.activationPending === true,
      activationReason: options.reason || null,
      check: verified
        ? {
            repository: canonical,
            status: "completed",
            conclusion: "success",
            verified: true,
            runId: 11,
            attempt: 2,
            url: "https://github.com/" + canonical + "/actions/runs/11",
            steps: [{ name: activeStep, status: "completed", conclusion: "success" }]
          }
        : null,
      timeline: noCandidate ? [] : [{ phase: "provisioning", step: "write_candidate_secrets", at: now - 4 }]
    }
  };
}

const fixturePage = lang => `<!doctype html>
<html lang="${lang}" data-bs-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/plugins.css"><link rel="stylesheet" href="/metronic.css"><link rel="stylesheet" href="/admin.css"><link rel="stylesheet" href="/web-ui.css"><script src="/socket.io/socket.io.js"></script><script src="/release-progress.js"></script><script src="/updates-ci.js"></script><script src="/updates-center.js"></script><script src="/updates.js"></script><script src="/github-configuration.js"></script></head>
<body><main class="container-fluid p-3" data-admin-root><section id="github-configuration"></section><section id="updates" data-admin-panel></section></main></body></html>`;

async function fixture() {
  const state = {
    config: projection(0, "idle"),
    posted: [],
    rollbacks: [],
    deployments: [],
    job: null,
    reads: 0,
    maxConcurrent: 0,
    pending: 0,
    hold: null,
    rateLimited: false,
    release: null,
    changeSummary: {
      baselineSha: "b".repeat(40),
      targetSha: sha,
      fromVersion: "1.81.1",
      toVersion: "1.82.0",
      source: "changelog",
      items: ["Mobile layout changes", "<img src=x onerror=window.notesInjected=1>"],
      truncated: true
    },
    runs: [],
    versions: [
      {
        version: "1.81.1",
        sha: "b".repeat(40),
        subject: "Long".repeat(45),
        date: "2026-11-28T10:00:00Z",
        changeSummary: {
          baselineSha: "c".repeat(40),
          targetSha: "b".repeat(40),
          fromVersion: "1.81.1",
          toVersion: "1.81.1",
          source: "commits",
          items: ["Earlier version changes"]
        }
      }
    ],
    app: {
      revision: 0,
      configured: true,
      hasKey: true,
      active: { appId: "123", installationId: "456", keyFingerprint: "a".repeat(64) },
      draft: null,
      canRestore: false
    },
    appPosted: [],
    registryReads: 0
  };
  const json = (res, data, status = 200) =>
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ data }));
  const production = () => ({
    version: 2,
    repository: canonical,
    repositoryId: 727,
    historyObservedAt: Math.floor(Date.now() / 1000),
    runs: state.runs
  });
  const snapshot = () => ({
    available: true,
    current: { sha },
    latest: { sha },
    ci: { verified: true, sha },
    ...state.meta,
    versions: state.versions,
    changeSummary: state.changeSummary,
    release: state.release,
    state: state.job,
    production: production()
  });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/")
      return res
        .writeHead(200, { "content-type": "text/html" })
        .end(fixturePage(url.searchParams.get("lang") === "vi" ? "vi" : "en"));
    if (url.pathname === "/metronic.css")
      return fs
        .createReadStream(path.join(root, "public/css/style.bundle.css"))
        .pipe(res.writeHead(200, { "content-type": "text/css" }));
    if (["/updates.js", "/updates-ci.js", "/updates-center.js"].includes(url.pathname))
      return fs.createReadStream(path.join(root, "admin-assets/js", "admin-" + url.pathname.slice(1))).pipe(
        res.writeHead(200, {
          "content-type": "text/javascript"
        })
      );
    if (url.pathname === "/release-progress.js")
      return fs
        .createReadStream(path.join(root, "admin-assets/js/admin-release-progress.js"))
        .pipe(res.writeHead(200, { "content-type": "text/javascript" }));
    if (url.pathname === "/github-configuration.js")
      return fs
        .createReadStream(path.join(root, "admin-assets/js/admin-github-configuration.js"))
        .pipe(res.writeHead(200, { "content-type": "text/javascript" }));
    if (url.pathname === "/i18n.js")
      return fs
        .createReadStream(path.join(root, "public/js/i18n.js"))
        .pipe(res.writeHead(200, { "content-type": "text/javascript" }));
    const files = {
      "/plugins.css": ["public/plugins/global/plugins.bundle.css", "text/css"],
      "/fonts/keenicons/keenicons-outline.ttf": [
        "public/plugins/global/fonts/keenicons/keenicons-outline.ttf",
        "font/ttf"
      ],
      "/admin.css": ["admin-assets/css/admin-navigation.css", "text/css"],
      "/site-time.js": ["public/js/site-time.js", "application/javascript"],
      "/web-ui.css": ["public/css/web-ui.css", "text/css"],
      "/ui-components.js": ["public/js/ui-components.js", "application/javascript"],
      "/plugins.bundle.js": ["public/plugins/global/plugins.bundle.js", "application/javascript"],
      "/plugins/custom/datatables/datatables.bundle.js": [
        "public/plugins/custom/datatables/datatables.bundle.js",
        "application/javascript"
      ],
      "/plugins/custom/datatables/datatables.bundle.css": [
        "public/plugins/custom/datatables/datatables.bundle.css",
        "text/css"
      ]
    };
    if (Object.hasOwn(files, url.pathname)) {
      const [source, type] = files[url.pathname];
      return fs.createReadStream(path.join(root, source)).pipe(res.writeHead(200, { "content-type": type }));
    }
    if (url.pathname === "/api/admin/table-presentation")
      return json(res, { mode: "page", pageSize: 25, batchSize: 25, preset: "basic", sizes: [10, 25, 50, 100] });
    if (url.pathname === configPath) {
      state.reads++;
      state.pending++;
      state.maxConcurrent = Math.max(state.maxConcurrent, state.pending);
      res.on("close", () => state.pending--);
      if (state.hold) {
        state.hold.response = res;
        res.on("close", () => (state.hold.aborted = !res.writableEnded));
        return;
      }
      if (state.rateLimited) {
        state.rateLimited = false;
        res.setHeader("Retry-After", "1");
        return json(res, null, 429);
      }
      return json(res, state.config);
    }
    if (url.pathname === "/api/admin/system/updates/repository-source" && req.method === "GET")
      return json(res, state.sourceStatus || { revision: 0, draft: null, current: { status: "missing" } });
    if (url.pathname === "/api/admin/system/updates/repositories" && req.method === "GET") {
      const source = url.searchParams.get("source");
      const connection = { source, installationId: state.app[source]?.installationId };
      const repositories = source === "draft" ? state.repositories || [] : [];
      const id = url.searchParams.get("repositoryId");
      if (id)
        return json(res, {
          ...connection,
          repository: repositories.find(row => row.repositoryId === id),
          mainSha: "a".repeat(40),
          checks: {}
        });
      return json(res, { ...connection, repositories, page: 1, hasNext: false });
    }
    if (url.pathname === "/api/admin/system/updates/github-app") {
      if (req.method === "POST") {
        const body = JSON.parse(await Array.fromAsync(req).then(parts => Buffer.concat(parts).toString("utf8")));
        state.appPosted.push(body);
        state.app.revision++;
        if (body.action === "save")
          state.app.draft = { appId: body.appId, installationId: body.installationId, keyFingerprint: "b".repeat(64) };
        if (body.action === "test") {
          state.app.draft.verifiedAt = Math.floor(Date.now() / 1000);
          if (body.repositoryId) {
            state.app.draft.repositoryId = body.repositoryId;
            state.app.draft.repository = state.repositories.find(
              r => Number(r.repositoryId) === body.repositoryId
            ).repository;
          }
        }
        if (body.action === "apply") {
          state.app.active = state.app.draft;
          state.app.draft = null;
          state.app.canRestore = true;
        }
      }
      return json(res, state.app);
    }
    if (url.pathname === "/api/admin/system/updates") return json(res, snapshot());
    if (url.pathname === "/api/admin/system/updates/check" && req.method === "POST") return json(res, snapshot());
    if (url.pathname === "/api/admin/system/updates/deploy" && req.method === "POST") {
      state.deployments.push(JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString("utf8")));
      return json(
        res,
        {
          started: true,
          job: {
            repository: canonical,
            repositoryId: 727,
            sha,
            correlation: "c".repeat(24),
            status: "requested",
            source: "admin",
            startedAt: new Date().toISOString()
          }
        },
        202
      );
    }
    if (url.pathname === "/api/admin/system/updates/ci/coordinator")
      return json(res, {
        schema: 1,
        available: true,
        observedAt: Math.floor(Date.now() / 1000),
        queue: [],
        receiver: "active",
        schedulerHealth: "ok"
      });
    if (url.pathname === "/api/admin/system/updates/ci/registry") {
      state.registryReads++;
      return json(res, { page: 1, pageSize: 25, matched: 0, total: 0, counts: { P0: 0, P1: 0, P2: 0 }, entries: [] });
    }
    if (url.pathname === "/api/admin/system/updates/scope/files") {
      const analysis = url.searchParams.get("analysis");
      if (analysis !== state.release?.analysis.analysisHash) return json(res, null, 409);
      const limit = Number(url.searchParams.get("limit"));
      const offset = (Number(url.searchParams.get("page")) - 1) * limit;
      const q = url.searchParams.get("q") || "";
      const files = Array.from({ length: 41 }, (_, i) =>
        i === 0
          ? state.release.analysis.files[0]
          : { path: "docs/page-" + (i + 1) + ".md", change: "A", scope: "DOCS_ONLY" }
      ).filter(file => file.path.includes(q));
      return json(res, {
        analysisHash: analysis,
        offset,
        files: files.slice(offset, offset + limit),
        total: files.length
      });
    }
    if (url.pathname === "/api/admin/system/updates/center") {
      const rules = require("../../services/releasePolicy");
      const history = [
        {
          key: "42-1",
          sha,
          success: true,
          started: Date.now() - 65000,
          duration: 64000,
          metrics: { peakCpu: 42, peakRam: 36, downtimeMs: 0 },
          stages: { start_app: 3200 },
          hit: 4,
          steps: 6
        }
      ];
      return json(res, {
        generation: "a".repeat(64),
        revision: 1,
        canAnalyze: true,
        history,
        summary: rules.summary(history),
        policy: rules.defaults,
        state: { decision: "workflow" },
        monitor: { status: "stable", until: Date.now() }
      });
    }
    if (url.pathname === "/api/admin/system/updates/center/policy") {
      state.savedPolicy = JSON.parse(await Array.fromAsync(req).then(parts => Buffer.concat(parts).toString("utf8")));
      return json(res, { revision: 2 });
    }
    if (url.pathname === "/api/admin/system/updates/setup" && req.method === "POST") {
      const body = JSON.parse(await Array.fromAsync(req).then(parts => Buffer.concat(parts).toString("utf8")));
      state.posted.push(body);
      const phase = {
        stage: "dispatch_pending",
        restore: "dispatch_pending",
        activate: "active",
        cancel: "idle",
        retry: "dispatch_pending"
      }[body.action];
      state.config = projection(state.config.revision + 1, phase, {
        candidateId: body.action === "retry" ? otherProfile : body.candidateId
      });
      return json(res, state.config, body.action === "stage" ? 202 : 200);
    }
    if (/^\/api\/admin\/system\/updates\/rollback\/[a-f0-9]{40}\/check$/.test(url.pathname)) {
      return json(res, { eligible: true, target: url.pathname.split("/").at(-2) });
    }
    if (url.pathname === "/api/admin/system/updates/rollback" && req.method === "POST") {
      const body = JSON.parse(await Array.fromAsync(req).then(parts => Buffer.concat(parts).toString("utf8")));
      state.rollbacks.push(body);
      state.job = {
        id: "rollback-fixture",
        action: "rollback",
        target: body.commit,
        status: "running",
        message: "creating_backup",
        progress: 5
      };
      realtime.emit("system:updates:state", state.job);
      return json(res, { started: true, job: state.job }, 202);
    }
    if (url.pathname.startsWith("/api/admin/system/updates/")) return json(res, { rows: [], files: [] });
    res.writeHead(404).end();
  });
  const realtime = new Server(server);
  realtime.on("connection", socket => {
    socket.on("system:updates-watch", (enable, ack) => {
      if (enable && ack) ack(snapshot());
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { realtime, server, state, base: "http://127.0.0.1:" + server.address().port };
}

async function mount(page, base, lang, theme, width, writable = true) {
  await page.setViewport({ width, height: 920, deviceScaleFactor: 1 });
  await page.goto(base + "/?lang=" + lang);
  const messages = bundle(
    lang,
    select([
      "/api/admin/assets/js/admin-updates.js",
      "/api/admin/assets/js/admin-updates-ci.js",
      "/api/admin/assets/js/admin-updates-center.js",
      "/api/admin/assets/js/admin-release-progress.js",
      "/api/admin/assets/js/admin-github-configuration.js",
      "/js/ui-components.js"
    ])
  );
  await page.evaluate(
    bootstrap => {
      window.__appI18nBootstrap = bootstrap;
      window.config = { site: { timeZone: "Asia/Ho_Chi_Minh" } };
    },
    { lang, messages }
  );
  await page.addScriptTag({ url: base + "/i18n.js" });
  await page.addScriptTag({ url: base + "/site-time.js" });
  await page.addScriptTag({ url: base + "/plugins.bundle.js" });
  await page.addScriptTag({ url: base + "/ui-components.js" });
  await page.evaluate(
    (theme, writable, lang) => {
      document.documentElement.setAttribute("data-bs-theme", theme);
      const set = window.setTimeout;
      window.fallbackDelays = [];
      window.setTimeout = (callback, ms, ...args) => {
        if (ms >= 15000 && ms <= 32000) {
          window.fallbackDelays.push(ms);
          // Exercise the scheduled production callback while also asserting its original delay.
          return set(callback, 150, ...args);
        }
        return set(callback, ms, ...args);
      };
      Object.assign(window.App, {
        socket: window.io({ transports: ["websocket"] }),
        adminUI: { tableText: (key, params) => App.t("table_presentation." + key, params) },
        formatDateTime: (value, locale) =>
          new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(value)),
        toast() {},
        ensureRecentAuth: async () => true,
        confirm: async () => true,
        async request(url, options = {}) {
          const res = await fetch(url, {
            ...options,
            headers: { "Content-Type": "application/json" },
            body: options.body ? JSON.stringify(options.body) : undefined
          });
          if (!res.ok)
            return Promise.reject(
              Object.assign(new Error("HTTP " + res.status), {
                status: res.status,
                retryAfterMs: Number(res.headers.get("Retry-After")) * 1000
              })
            );
          return res.json();
        }
      });
      const disposeConfig = window.renderGithubConfiguration(document.querySelector("#github-configuration"), {
        vi: lang === "vi",
        has: () => writable,
        onActivated() {}
      });
      const disposeUpdates = window.renderSystemUpdates(document.querySelector("#updates"), lang === "vi", {
        canWrite: writable,
        canReadTasks: true,
        canManageSecrets: writable
      });
      window.disposeUpdates = () => {
        disposeConfig();
        disposeUpdates();
      };
    },
    theme,
    writable,
    lang
  );
  await page.waitForFunction(() => window.App.socket.connected);
}

const target = "[data-production-setup]";
const input = "#github-center-repository";
const stage = target + ' button[data-setup-action="stage"]';
const activate = target + ' button[data-setup-action="activate"]';
const refresh = target + " button.btn-light";
const buttonState = (page, selector, enabled) =>
  page.waitForFunction(
    (selector, enabled) => document.querySelector(selector)?.disabled === !enabled,
    {},
    selector,
    enabled
  );
const showing = (page, value) =>
  page.waitForFunction(
    (selector, value) => document.querySelector(selector).textContent.includes(value),
    {},
    target,
    value
  );

test("Production confirmation tracks the reviewed release and only dispatches once", { timeout: 60000 }, async t => {
  const { realtime, server, state, base } = await fixture();
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.CHROME_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  t.after(async () => {
    await browser.close();
    await realtime.close();
    server.close();
  });
  const deploy = "[data-release-deploy]";
  const check = "[data-release-check]";
  const now = new Date().toISOString();
  const baseline = "f".repeat(40);
  state.release = {
    state: "UPDATE_AVAILABLE",
    repository: canonical,
    repositoryId: 727,
    remoteSha: sha,
    evaluatedSha: sha,
    remoteObservedAt: now,
    runtime: {
      state: "VERIFIED",
      deployedSha: baseline,
      verifiedAt: now,
      nodes: { primary: { healthy: true, observedSha: baseline } }
    },
    analysis: {
      complete: true,
      baselineSha: baseline,
      targetSha: sha,
      analysisHash: "b".repeat(64),
      ahead: 3,
      behind: 0,
      runtimeFileCount: 9
    }
  };
  state.meta = {
    ci: { verified: true, sha, url: "https://github.com/" + canonical + "/actions/runs/420" },
    current: { sha: baseline, version: "1.187.0" },
    latest: { sha, version: "1.188.0" },
    safety: { blocker: null, checkedAt: now, backupFreeBytes: 12 * 1024 ** 3 },
    impact: { baselineSha: baseline, targetSha: sha, counts: { source: 7, migration: 1, configuration: 1, image: 0 } }
  };
  state.runs = [
    {
      repository: canonical,
      repositoryId: 727,
      runId: 421,
      attempt: 2,
      sha: baseline,
      startedAt: now,
      status: "completed",
      conclusion: "success",
      outcome: "deployed",
      source: "auto"
    }
  ];
  const errors = [];
  for (const [lang, theme, width, writable] of [
    ["vi", "light", 1280, true],
    ["vi", "dark", 390, true],
    ["en", "light", 320, false]
  ]) {
    const page = await browser.newPage();
    page.on("pageerror", e => errors.push(e.message));
    await mount(page, base, lang, theme, width, writable);
    await page.waitForSelector('[data-production-run="421-2"]');
    await buttonState(page, deploy, writable);
    await buttonState(page, check, writable);
    const content = await page.$eval("#updates", el => el.textContent);
    assert.doesNotMatch(content, /\{\{|update_management\.|recovery_center\./);
    assert.ok(content.includes(locales[lang].update_management.production.checks));
    assert.ok(content.includes("1.188.0") && content.includes("1.187.0"));
    assert.equal(await page.$eval(".release-overview a", a => a.href), state.meta.ci.url);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    if (process.env.UI9_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.UI9_SCREENSHOT_DIR, { recursive: true });
      await page.$eval("#github-configuration", el => (el.hidden = true));
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(process.env.UI9_SCREENSHOT_DIR, "production-" + width + ".png") });
    }
    await page.close();
  }
  const page = await browser.newPage();
  page.on("pageerror", e => errors.push(e.message));
  await mount(page, base, "vi", "light", 1280);
  await buttonState(page, deploy, true);
  await page.evaluate(() => {
    window.notices = [];
    App.toast = text => notices.push(text);
    App.confirm = async text => {
      window.review = text;
      return false;
    };
  });
  await page.click(deploy);
  await page.waitForFunction(() => window.review);
  const review = await page.evaluate(() => window.review);
  assert.ok(review.includes(sha) && review.includes(canonical) && review.includes(baseline.slice(0, 8)));
  assert.ok(review.includes("1 migration"));
  assert.equal(state.deployments.length, 0);
  await page.evaluate(() => {
    App.confirm = async () => true;
    App.ensureRecentAuth = () =>
      new Promise(resolve => {
        window.allow = resolve;
      });
  });
  await page.click(deploy);
  await page.waitForFunction(() => !!window.allow);
  const job = {
    repository: canonical,
    repositoryId: 727,
    sha,
    status: "requested",
    source: "admin",
    correlation: "e".repeat(24),
    startedAt: now
  };
  realtime.emit("system:updates:production", {
    repository: canonical,
    repositoryId: 727,
    runs: [job],
    historyObservedAt: Math.floor(Date.now() / 1000)
  });
  await page.waitForSelector('[data-production-run^="request-"]');
  await page.evaluate(() => allow(true));
  await page.waitForFunction(msg => window.notices.includes(msg), {}, locales.vi.update_management.production.changed);
  assert.equal(state.deployments.length, 0);
  await buttonState(page, deploy, false);
  await page.click(check);
  await buttonState(page, deploy, true);
  await page.evaluate(() => {
    App.ensureRecentAuth = async () => true;
  });
  await page.click(deploy);
  const correlation = "c".repeat(24);
  await page.waitForSelector('[data-production-run="request-' + correlation + '"][open]');
  assert.deepEqual(state.deployments, [{ confirm: "DEPLOY", sha }]);
  await buttonState(page, deploy, false);
  realtime.emit("system:updates:production", {
    repository: canonical,
    repositoryId: 727,
    historyObservedAt: Math.floor(Date.now() / 1000),
    runs: [{ ...job, correlation, runId: 422, attempt: 1, status: "in_progress", host: { phase: "building_image" } }]
  });
  await page.waitForSelector('[data-production-run="422-1"][open]');
  assert.equal(new URL(page.url()).searchParams.get("deployRun"), "422-1");
  assert.equal(await page.$$eval("[data-production-run]", rows => rows.length), 1);
  if (process.env.UI9_SCREENSHOT_DIR) {
    await page.$eval("#github-configuration", el => (el.hidden = true));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(process.env.UI9_SCREENSHOT_DIR, "production-live.png") });
  }
  assert.deepEqual(errors, []);
});

test("Release policy and analytics", { timeout: 60000 }, async t => {
  const { realtime, server, state, base } = await fixture();
  t.after(async () => {
    await realtime.close();
    server.close();
  });
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.CHROME_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  t.after(() => browser.close());
  await t.test("release policy switches languages and permissions without overflow or losing edits", async () => {
    for (const [lang, theme, width, writable] of [
      ["vi", "light", 320, false],
      ["en", "dark", 390, true],
      ["vi", "dark", 1280, true]
    ]) {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      try {
        await mount(page, base, lang, theme, width, writable);
        state.savedPolicy = null;
        await page.click("[data-release-center] > summary");
        await page.waitForSelector("#release-mode");
        await page.evaluate(() =>
          document.querySelectorAll("[data-release-center] form details").forEach(e => {
            e.open = true;
          })
        );
        await page.waitForSelector("#release-zone", { visible: true });
        const values = await page.$eval("[data-release-center]", el => ({
          text: el.textContent,
          overflow: el.scrollWidth - el.clientWidth,
          disabled: el.querySelector("#release-mode").disabled,
          canSave: !!el.querySelector("form button")
        }));
        assert.equal(values.disabled, !writable);
        assert.equal(values.canSave, writable);
        assert.ok(values.overflow <= 2, String(width) + " overflow " + values.overflow);
        assert.ok(values.text.includes(locales[lang].release_center.deliveryHelp));
        assert.doesNotMatch(values.text, /release_center[.]|\{\{/);
        if (writable) {
          await page.$eval("#release-zone", el => {
            el.value = "UTC";
          });
          const response = page.waitForResponse(r => r.url().includes("/updates/center?"));
          realtime.emit("system:updates:center", {});
          await response;
          assert.equal(await page.$eval("#release-zone", el => el.value), "UTC");
          await Promise.all([
            page.waitForResponse(r => r.url().endsWith("/center/policy")),
            page.click("[data-release-center] form button")
          ]);
          assert.equal(state.savedPolicy.settings.zone, "UTC");
          assert.equal(state.savedPolicy.revision, 1);
        }
        await page.evaluate(() => window.disposeUpdates());
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
      }
    }
  });
});

test(
  "Update Management V2 renders and follows the repository setup lifecycle over Socket.IO and HTTP",
  { timeout: 120000 },
  async t => {
    const { realtime, server, state, base } = await fixture();
    t.after(async () => {
      await realtime.close();
      server.close();
    });
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.CHROME_PATH || "/usr/bin/chromium",
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    t.after(() => browser.close());
    const en = locales.en.update_management.setup;
    const screenshots = process.env.UI9_SCREENSHOT_DIR;
    if (screenshots) fs.mkdirSync(screenshots, { recursive: true });

    await t.test(
      "rollback request and realtime display distinguish a reported result from the verified runtime SHA",
      async () => {
        for (const lang of ["vi", "en"]) {
          state.job = null;
          const page = await browser.newPage();
          try {
            await mount(page, base, lang, "light", lang === "vi" ? 390 : 1280);
            const words = locales[lang].frontend.admin_updates;
            const target = "b".repeat(40);
            const button = '[data-rollback="' + target + '"]';
            await page.waitForSelector(button, { visible: true });
            await page.click(button);
            await page.waitForFunction(
              text => document.querySelector("[data-update-progress]")?.textContent.includes(text),
              {},
              words.rollback_creating_backup
            );
            assert.deepEqual(state.rollbacks.at(-1), { commit: target, confirm: "ROLLBACK" });
            const push = data => {
              state.job = { ...state.job, ...data };
              realtime.emit("system:updates:state", state.job);
            };
            push({ status: "success", message: "completed", progress: 100, runtimeSha: sha });
            await page.waitForFunction(
              text => document.querySelector("[data-update-progress] .badge-light-warning")?.textContent === text,
              {},
              words.rollback_runtime_unverified
            );
            push({ runtimeSha: target });
            await page.waitForFunction(
              text =>
                document.querySelector("[data-update-progress] .badge-light-success") &&
                document.querySelector("[data-update-progress]")?.textContent.includes(text),
              {},
              words.rollback_runtime_verified
            );
            push({ status: "failed", message: "rollback_runtime_mismatch" });
            await page.waitForFunction(
              text =>
                document.querySelector("[data-update-progress] .badge-light-danger") &&
                document.querySelector("[data-update-progress]")?.textContent.includes(text),
              {},
              words.rollback_runtime_mismatch
            );
          } finally {
            await page.close();
          }
        }
        state.job = null;
      }
    );

    await t.test("320/390/449/1280 support Vietnamese, English and light/dark without layout overflow", async () => {
      for (const lang of ["vi", "en"]) {
        for (const theme of ["light", "dark"]) {
          for (const width of [320, 390, 449, 1280]) {
            // A real read returns a fresh observation for each navigation.
            state.config = projection(1, "verified_waiting_activation");
            const page = await browser.newPage();
            try {
              await mount(page, base, lang, theme, width);
              const labels = locales[lang].update_management.setup;
              await showing(page, labels.phase_verified_waiting_activation);
              await buttonState(page, activate, true);
              await page.waitForSelector("[data-rollback]");
              assert.match(
                await page.$eval("[data-update-change-summary]", el => el.textContent),
                /Mobile layout changes/
              );
              await page.click("[data-version-changes] summary");
              assert.match(await page.$eval("[data-version-changes]", el => el.textContent), /Earlier version changes/);
              assert.equal(await page.$eval("[data-update-change-summary]", el => el.querySelector("img")), null);
              assert.equal(await page.evaluate(() => window.notesInjected), undefined);
              assert.equal(
                await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
                true,
                "expanded changes fit the viewport"
              );
              await page.click("[data-version-changes] summary");
              assert.equal(
                await page.$eval("[data-rollback]", action => {
                  action.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
                  const viewport = action.closest(".table-responsive").getBoundingClientRect();
                  const button = action.getBoundingClientRect();
                  return (
                    button.left >= viewport.left - 1 &&
                    button.right <= viewport.right + 1 &&
                    getComputedStyle(action).whiteSpace === "nowrap" &&
                    document.documentElement.scrollWidth <= innerWidth + 1
                  );
                }),
                true,
                "the version action is reachable on one line without widening the page"
              );
              const coordinator = "[data-ci-coordinator-status]";
              const monitoring = locales[lang].frontend.admin_updates.ci.coordinator_healthy;
              await page.waitForFunction(
                (selector, text) => document.querySelector(selector)?.textContent.includes(text),
                {},
                coordinator,
                monitoring
              );
              const compact = await page.$eval(coordinator, el => {
                const card = el.closest(".card-body");
                const details = [...card.querySelectorAll("details")];
                return {
                  count: details.length,
                  expanded: details.some(row => row.open),
                  fits: card.scrollWidth <= Math.ceil(card.getBoundingClientRect().width) + 1
                };
              });
              assert.deepEqual(compact, { count: 3, expanded: false, fits: true });
              assert.equal(state.registryReads, 0);
              const layout = await page.$eval(target, element => ({
                theme: document.documentElement.dataset.bsTheme,
                text: element.textContent,
                width: document.documentElement.clientWidth,
                scrollWidth: element.scrollWidth,
                bounds: element.getBoundingClientRect().width
              }));
              assert.equal(layout.theme, theme);
              assert.equal(layout.width, width);
              assert.ok(layout.scrollWidth <= Math.ceil(layout.bounds) + 1, JSON.stringify(layout));
              assert.match(layout.text, /old-owner\/widget/);
              assert.match(layout.text, /new-owner\/widget/);
              assert.doesNotMatch(layout.text, /\{\{|update_management\./);
              assert.doesNotMatch(layout.text, /BEGIN.*PRIVATE KEY|SERVER_SSH_KEY|github_app\.pem/);
              if (screenshots)
                await (
                  await page.$(target)
                ).screenshot({
                  path: path.join(screenshots, "update-management-" + lang + "-" + theme + "-" + width + ".png")
                });
            } finally {
              await page.close();
            }
          }
        }
      }
    });

    await t.test("production progress and log follow live host milestones and recover on reconnect", async () => {
      const page = await browser.newPage();
      const now = new Date().toISOString();
      const rows = '[data-production-run="818-1"]';
      const build = step => ({ buildStep: step, status: "done", at: now });
      function push(phase, journal) {
        state.runs = [
          {
            repository: canonical,
            runId: 818,
            attempt: 1,
            sha,
            source: "admin",
            startedAt: now,
            status: phase === "deployed" ? "completed" : "in_progress",
            ...(phase === "deployed" ? { conclusion: "success", outcome: "deployed" } : {}),
            host: { phase },
            journal
          }
        ];
        realtime.emit("system:updates:production", { repository: canonical, runs: state.runs });
      }
      try {
        push("building_image", [build(1), { ...build(99), metrics: { seconds: 1 } }]);
        await mount(page, base, "vi", "dark", 390);
        await page.waitForSelector(rows + '[open] [data-release-step="building_image"][aria-current="step"]', {
          visible: true
        });
        const initial = await page.$eval(rows + " [role=progressbar]", bar =>
          Number(bar.getAttribute("aria-valuenow"))
        );
        assert.ok(initial > 0 && initial < 100);
        const firstLog = await page.$eval(rows + " pre", log => log.textContent);
        assert.match(firstLog, /Docker #1/);
        assert.doesNotMatch(firstLog, /Docker #99/);
        push(
          "building_image",
          Array.from({ length: 50 }, (_, index) => build(index + 1))
        );
        await page.waitForFunction(
          selector => {
            const log = document.querySelector(selector + " pre");
            return (
              log?.textContent.includes("Docker #50") &&
              getComputedStyle(log).whiteSpace === "pre-wrap" &&
              log.innerText.split("\n").length >= 50 &&
              log.scrollTop > 0 &&
              log.scrollHeight - log.scrollTop - log.clientHeight < 2
            );
          },
          {},
          rows
        );
        await page.$eval(rows + " pre", log => (log.scrollTop = 0));
        const journal = Array.from({ length: 51 }, (_, index) => build(index + 1));
        push("building_image", journal);
        await page.waitForFunction(
          selector => {
            const log = document.querySelector(selector + " pre");
            return log?.textContent.includes("Docker #51") && log.scrollTop === 0;
          },
          {},
          rows
        );
        await page.evaluate(() => App.socket.disconnect());
        push("deployed", [...journal, { phase: "deployed", at: now }]);
        await page.evaluate(() => App.socket.connect());
        await page.waitForSelector(rows + ':not([open]) [role="progressbar"][aria-valuenow="100"]');
        await page.$eval(rows + " > summary", summary => summary.click());
        await page.waitForSelector(rows + '[open] [data-release-step="runtime"][data-state="done"]', {
          visible: true
        });
      } finally {
        state.runs = [];
        await page.close();
      }
    });

    await t.test("production filters retain live progress and workflow focus", async () => {
      const page = await browser.newPage();
      const now = new Date().toISOString();
      const running = {
        repository: canonical,
        runId: 831,
        attempt: 1,
        sha,
        source: "admin",
        startedAt: now,
        status: "in_progress",
        journal: [{ phase: "building_image", at: now }]
      };
      const completed = Array.from({ length: 10 }, (_, i) => ({
        repository: canonical,
        runId: 830 - i,
        attempt: 1,
        sha: (i === 9 ? "c" : "b").repeat(40),
        source: "auto",
        startedAt: i === 9 ? "2026-11-03T17:01:00Z" : "2026-11-03T16:59:00Z",
        updatedAt: now,
        status: "completed",
        conclusion: "success",
        outcome: "deployed",
        steps: [{ name: "Deploy verified commit", status: "completed", conclusion: "success" }]
      }));
      state.runs = [running, ...completed];
      const active = '[data-production-run="831-1"]';
      const oldest = '[data-production-run="821-1"]';
      const search = '[data-production-filter="sha"]';
      const filter = value =>
        page.$eval(
          search,
          (el, term) => {
            el.value = term;
            el.dispatchEvent(new Event("input", { bubbles: true }));
          },
          value
        );
      const checkRows = async expected => {
        await page.waitForFunction(
          n => document.querySelectorAll("[data-production-run]").length === n + 1,
          {},
          expected
        );
        assert.equal(await page.$eval("[data-production-run]", el => el.dataset.productionRun), "831-1");
        const count = await page.$eval("[data-production-count]", el => el.textContent.match(/\d+/g).map(Number));
        assert.deepEqual(count, [expected, 10]);
      };
      try {
        await mount(page, base, "en", "light", 320);
        await page.waitForSelector(active + ' [data-release-step="building_image"][aria-current="step"]');
        await checkRows(10);
        await page.$eval('[data-production-filter="date"]', input => input._flatpickr.setDate("2026-11-04", true));
        await checkRows(1);
        assert.ok(await page.$(oldest));
        await page.click("[data-production-reset]");
        await checkRows(10);
        await filter("cccc");
        await checkRows(1);
        assert.ok(await page.$(oldest));
        await filter("deadbeef");
        await checkRows(0);
        await filter("#821");
        await checkRows(1);
        await page.click(oldest + " > summary");
        await page.click(oldest + " details > summary");
        await page.focus(oldest + " details > summary");
        running.journal.push({ phase: "start_app", at: now });
        realtime.emit("system:updates:production", { repository: canonical, runs: state.runs });
        await page.waitForSelector(active + ' [data-release-step="start_app"][aria-current="step"]');
        await checkRows(1);
        assert.equal(new URL(page.url()).searchParams.get("deployRun"), "821-1");
        assert.equal(
          await page.$eval(oldest + "[open] details[open] > summary", el => el === document.activeElement),
          true
        );
        await page.click("[data-production-reset]");
        await checkRows(10);
        assert.equal(await page.$eval(search, el => el.value), "");
        assert.ok(await page.$(oldest));
      } finally {
        state.runs = [];
        await page.close();
      }
    });

    await t.test("deployment history uses verified success and localized failure details", async () => {
      const now = new Date().toISOString();
      const run = (runId, fields) => ({
        repository: canonical,
        url: "https://github.com/" + canonical + "/actions/runs/" + runId,
        runId,
        attempt: 1,
        sha,
        status: "completed",
        conclusion: "success",
        source: "auto",
        startedAt: now,
        updatedAt: now,
        ...fields
      });
      const failedStep = name => ({ name, status: "completed", conclusion: "failure" });
      state.runs = [
        run(811, {
          outcome: "deployed",
          host: { phase: "post_verification_pending", reason: "release_inputs_changed" },
          jobsError: { step: "read_jobs", reason: "github_rate_limited", httpStatus: 429 }
        }),
        run(812, {
          conclusion: "failure",
          host: { phase: "deployment_failed", reason: "insufficient_docker_storage" },
          steps: [failedStep("Deploy to production / Deploy verified commit")]
        }),
        run(813, {
          conclusion: "failure",
          steps: [
            failedStep("Verify main CI, VPS3 and production release scope / Verify exact commit and tested PR evidence")
          ]
        }),
        run(814, {
          outcome: "post_verification_pending",
          host: { phase: "post_verification_pending", reason: "fleet_runtime_drift" }
        }),
        run(815, {}),
        run(816, {
          conclusion: "failure",
          outcome: "scope_blocked",
          host: { phase: "scope_blocked", reason: "unknown_future_host_reason" }
        }),
        run(817, { outcome: "no_app_changes", host: { phase: "no_app_changes", reason: "non_runtime_changes" } })
      ];
      const coordinator = run(818, {
        repositoryId: 727,
        outcome: "recovery_coordinator_pending",
        conclusion: "failure",
        host: {
          phase: "deployed",
          observedAt: now,
          baselineSha: "d".repeat(40),
          recoveryCoordinator: { state: "failed" }
        },
        assessment: {
          status: "blocked",
          outcome: "recovery_coordinator_pending",
          bound: true,
          activation: "verified",
          coordinator: true,
          observedAt: now,
          observedSha: sha,
          eligibleHistory: false
        }
      });
      try {
        for (const lang of ["vi", "en"]) {
          const page = await browser.newPage();
          try {
            await mount(page, base, lang, lang === "vi" ? "dark" : "light", 390);
            await page.waitForSelector('[data-production-run="817-1"] summary');
            const readRun = id =>
              page.$eval('[data-production-run="' + id + '-1"]', entry => ({
                steps: Object.fromEntries(
                  Array.from(entry.querySelectorAll("[data-release-step]"), el => [
                    el.dataset.releaseStep,
                    el.dataset.state
                  ])
                ),
                success: entry.querySelector("summary .text-success-emphasis")?.textContent,
                warning: entry.querySelector(".text-warning-emphasis")?.textContent,
                detail: entry.querySelector("div.text-danger-emphasis")?.textContent,
                text: entry.textContent,
                href: entry.querySelector("a")?.getAttribute("href")
              }));
            const success = await readRun(811);
            assert.equal(success.success, lang === "vi" ? "Triển khai thành công" : "Deployment successful");
            assert.equal(success.detail, undefined);
            assert.equal(success.steps.runtime, "done");
            assert.ok(success.warning);
            assert.doesNotMatch(success.text, /release_inputs_changed|post_verification_pending|VPS error|Lỗi VPS/);

            const storage = await readRun(812);
            assert.match(storage.detail, /4 GiB/);
            assert.match(storage.detail, lang === "vi" ? /Triển khai commit đã xác minh/ : /Deploy verified commit/);
            assert.doesNotMatch(storage.text, /insufficient_docker_storage/);
            assert.equal(storage.href, "https://github.com/" + canonical + "/actions/runs/812");

            const ci = await readRun(813);
            assert.equal(ci.steps["release-gate"], "failed");
            assert.equal(ci.steps.runtime, "waiting");
            assert.match(ci.detail, lang === "vi" ? /kiểm thử PR/ : /tested PR evidence/);
            assert.match(ci.detail, lang === "vi" ? /nhật ký GitHub/ : /GitHub Actions log/);

            const waiting = await readRun(814);
            assert.equal(waiting.steps.runtime, "unknown");
            const unchanged = await readRun(817);
            assert.equal(unchanged.steps.checking_host, "done");
            assert.equal(unchanged.steps.building_image, "skipped");
            assert.equal(unchanged.steps.runtime, "skipped");
            assert.match(waiting.text, lang === "vi" ? /cụm Fleet/ : /Fleet nodes/);
            for (const id of [814, 815, 817]) {
              const entry = await readRun(id);
              assert.equal(entry.success, undefined);
              assert.equal(entry.detail, undefined);
            }

            const blocked = await readRun(816);
            assert.match(blocked.detail, lang === "vi" ? /nhật ký GitHub/ : /GitHub Actions log/);
            assert.doesNotMatch(blocked.text, /unknown_future_host_reason/);
            // The host sends a bounded recent window. Follow a new receipt over the live channel.
            realtime.emit("system:updates:production", {
              repository: canonical,
              runs: [coordinator, ...state.runs.slice(0, 5)]
            });
            await page.waitForSelector('[data-production-run="818-1"] [data-activation="verified"]', { timeout: 5000 });
            const pending = await readRun(818);
            const dict = locales[lang];
            assert.equal(pending.success, undefined);
            assert.equal(pending.steps.runtime, "done");
            assert.ok(pending.text.includes("d".repeat(40)) && pending.text.includes(sha));
            assert.ok(pending.text.includes(dict.recovery_center.verified_pending));
            assert.ok(pending.text.includes(dict.update_management.labels.failure));
            assert.ok(pending.text.includes(dict.recovery_center.verified));
            assert.equal(
              await page.$eval('[data-production-run="818-1"] a[href*="deploySource"]', el =>
                new URL(el.href).searchParams.get("deploySource")
              ),
              "727:818:1"
            );
            assert.doesNotMatch(pending.text, /recovery_center\./);
          } finally {
            await page.close();
          }
        }
      } finally {
        state.runs = [];
      }
    });

    await t.test("a verified no-op leaves deployment disabled and safely renders scope details", async () => {
      const remoteSha = "d".repeat(40);
      const now = new Date().toISOString();
      state.release = {
        state: "NO_APP_CHANGES",
        repository: canonical,
        remoteSha,
        evaluatedSha: remoteSha,
        remoteObservedAt: now,
        runtime: { deployedSha: sha, verifiedAt: now },
        analysis: {
          baselineSha: sha,
          targetSha: remoteSha,
          ahead: 1,
          behind: 0,
          runtimeFileCount: 0,
          fileCount: 41,
          analysisHash: "a".repeat(64),
          files: [{ path: "<img src=x onerror=alert(1)>", change: "M", scope: "CI_ONLY" }]
        }
      };
      const page = await browser.newPage();
      try {
        await mount(page, base, "vi", "dark", 390);
        const labels = locales.vi.update_management.release_scope;
        await page.waitForFunction(
          text => document.querySelector("[data-release-scope-status]").textContent === text,
          {},
          labels.NO_APP_CHANGES
        );
        assert.equal(await page.$eval("[data-release-deploy]", button => button.disabled), true);
        await page.evaluate(
          text =>
            [...document.querySelectorAll("#updates button")].find(control => control.textContent === text).click(),
          labels.details
        );
        await page.waitForSelector('dialog[open] [data-table-id="admin.update-scope-files"] input[type="number"]');
        const result = await page.$eval("dialog[open]", dialog => ({
          text: dialog.textContent,
          image: !!dialog.querySelector("img")
        }));
        assert.ok(result.text.includes("<img src=x onerror=alert(1)>"));
        assert.equal(result.image, false);
        await page.$eval('dialog[open] input[type="number"]', input => {
          input.value = "2";
          input.form.requestSubmit();
        });
        await page.waitForFunction(() =>
          document.querySelector("dialog[open] tbody")?.textContent.includes("docs/page-41.md")
        );
        assert.equal(await page.$$eval("dialog[open] tbody tr", rows => rows.length), 16);
        await page.$eval('dialog[open] input[type="search"]', input => {
          input.value = "page-41";
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await page.waitForFunction(() => document.querySelectorAll("dialog[open] tbody tr").length === 1);
        await page.keyboard.press("Escape");
        assert.equal(await page.$("dialog[open]"), null);
      } finally {
        state.release = null;
        await page.close();
      }
    });

    await t.test("Repository Production submits the confirmed retained profile revision", async () => {
      const previous = state.config;
      const submitted = state.posted.length;
      state.config = projection(12, "active");
      state.config.setup.restorableProfile = { repository: canonical, revision: 8, expiresAt: Date.now() / 1000 + 600 };
      const page = await browser.newPage();
      try {
        await mount(page, base, "en", "light", 390);
        const restore = target + ' button[data-setup-action="restore"]';
        await buttonState(page, restore, true);
        await page.click(restore);
        await showing(page, en.phase_dispatch_pending);
        assert.equal(state.posted.length, submitted + 1);
        const posted = state.posted.at(-1);
        assert.equal(posted.action, "restore");
        assert.equal(posted.repository, canonical);
        assert.equal(posted.restoreRevision, 8);
        assert.match(posted.requestId, /^[a-f0-9]{32}$/);
        assert.equal(posted.confirm, "PRODUCTION_SETUP");
      } finally {
        state.config = previous;
        state.posted.length = submitted;
        await page.close();
      }
    });

    await t.test("Repository Production restores the retained revision of the verified alternate draft", async () => {
      const previous = state.config;
      const submitted = state.posted.length;
      const repository = "example-lab/retained-source";
      const now = Math.floor(Date.now() / 1000);
      state.config = projection(12, "active");
      state.config.setup.canDirectSetup = false;
      state.sourceStatus = {
        revision: 5,
        current: { status: "verified", repository: canonical },
        draft: {
          repository: { repository, repositoryId: "32101", visibility: "private" },
          mainSha: sha,
          source: "active"
        },
        transition: {
          checkedAt: now,
          connectionCheckedAt: now,
          history: "identical",
          runtimeSha: sha,
          targetSha: sha,
          githubChecksPassed: true,
          canStage: true,
          restoreRevision: 8
        }
      };
      const page = await browser.newPage();
      try {
        await mount(page, base, "en", "light", 390);
        const summary = await page.waitForFunction(
          (selector, title) => [...document.querySelectorAll(selector)].find(node => node.textContent === title),
          { timeout: 6000 },
          target + " summary",
          en.catalog_title
        );
        await summary.asElement().click();
        const button = await page.waitForFunction(
          (selector, label) => [...document.querySelectorAll(selector)].find(node => node.textContent === label),
          { timeout: 6000 },
          target + " details[open] button",
          en.restore
        );
        await button.asElement().click();
        await showing(page, en.phase_dispatch_pending);
        assert.equal(state.posted.length, submitted + 1);
        const posted = state.posted.at(-1);
        assert.equal(posted.action, "restore");
        assert.equal(posted.repository, repository);
        assert.equal(posted.restoreRevision, 8);
        assert.equal(posted.sourceRevision, 5);
        assert.match(posted.requestId, /^[a-f0-9]{32}$/);
      } finally {
        state.config = previous;
        state.sourceStatus = null;
        state.posted.length = submitted;
        await page.close();
      }
    });

    await t.test("Repository Production opens an alternate active source and gates direct setup", async () => {
      const previous = state.config;
      const submitted = state.posted.length;
      for (const [visibility, lang] of [
        ["public", "vi"],
        ["private", "en"]
      ]) {
        const repository = "example-lab/" + visibility + "-source";
        const candidateId = visibility === "public" ? "ISMD5_PROD_PUBLIC_AAAAAAAAAAAAAAAA_" : profile;
        state.config = projection(12, "active", { candidateId });
        state.config.identity = { status: "current", configuredName: repository, canonicalName: repository };
        Object.assign(state.config.setup, { repository, canDirectSetup: false });
        const page = await browser.newPage();
        try {
          await mount(page, base, lang, "light", 390);
          await showing(page, locales[lang].update_management.setup.phase_active);
          await page.waitForSelector(target + ' a[href="https://github.com/' + repository + '"]');
          assert.equal(await page.$eval(input, field => field.value), repository);
          await buttonState(page, stage, false);
          await buttonState(page, activate, false);
          await showing(page, locales[lang].update_management.reasons.source_transition_requires_check);
          assert.equal(state.posted.length, submitted);
        } finally {
          state.config = previous;
          await page.close();
        }
      }
    });

    await t.test(
      "stage, progress, disconnect, retry-after, reconnect, out-of-order updates and activation",
      async () => {
        state.config = projection(2, "idle");
        const page = await browser.newPage();
        const requests = [];
        const errors = [];
        page.on("request", req => requests.push(req.url()));
        page.on("pageerror", err => errors.push(err.message));
        try {
          await mount(page, base, "en", "light", 390);
          await showing(page, en.phase_idle);
          await buttonState(page, stage, true);
          await buttonState(page, activate, false);
          await page.click(stage);
          await showing(page, en.phase_dispatch_pending);
          assert.equal(state.posted.length, 1);
          assert.equal(state.posted[0].repository, canonical);
          assert.match(state.posted[0].requestId, /^[a-f0-9]{32}$/);
          assert.equal(state.posted[0].confirm, "PRODUCTION_SETUP");

          const publish = (revision, status, options) => {
            state.config = projection(revision, status, options);
            realtime.emit("system:updates:setup", state.config);
          };
          publish(5, "queued");
          await showing(page, en.phase_queued);
          publish(5, "running");
          await showing(page, en.phase_running);
          await buttonState(page, activate, false);

          await page.evaluate(() => App.socket.disconnect());
          state.rateLimited = true;
          state.config = projection(5, "verified_waiting_activation");
          await showing(page, en.stale);
          const limitedAt = Date.now();
          await showing(page, en.phase_verified_waiting_activation);
          assert.ok(Date.now() - limitedAt >= 800, "fallback honors Retry-After");
          assert.ok(await page.evaluate(() => window.fallbackDelays.some(delay => delay >= 15000 && delay <= 17000)));

          const beforeReconnect = state.reads;
          await page.evaluate(() => App.socket.connect());
          await page.waitForFunction(() => App.socket.connected);
          await page.waitForNetworkIdle({ idleTime: 75, timeout: 4000 });
          assert.ok(state.reads > beforeReconnect, "reconnect requests current setup immediately");
          assert.equal(state.posted.length, 1, "fallback and reconnect only read");

          await page.focus(input);
          await page.keyboard.type("-edited");
          await buttonState(page, activate, false);
          await page.evaluate(
            (selector, name) => {
              const field = document.querySelector(selector);
              field.value = name;
              field.dispatchEvent(new Event("input"));
            },
            input,
            canonical
          );
          await buttonState(page, activate, true);
          realtime.emit("system:updates:production", {
            repository: canonical,
            runs: [{ runId: 6, attempt: 1, status: "in_progress" }]
          });
          await buttonState(page, activate, false);
          realtime.emit("system:updates:production", { repository: canonical, runs: [] });
          await buttonState(page, activate, true);

          state.hold = {};
          await page.click(refresh);
          await page.waitForNetworkIdle({ idleTime: 25, concurrency: 2, timeout: 3000 });
          assert.ok(state.hold.response);
          const hold = state.hold;
          publish(6, "verified_waiting_activation");
          hold.response.writeHead(200, { "content-type": "application/json" }).end(
            JSON.stringify({
              data: projection(5, "failed", { reason: "connection_check_failed" })
            })
          );
          await page.waitForNetworkIdle({ idleTime: 30, timeout: 3000 });
          state.hold = null;
          await buttonState(page, activate, true);
          await page.click(activate);
          await showing(page, en.phase_active);
          assert.equal(state.posted.length, 2);
          assert.equal(state.posted[1].candidateId, profile);
          realtime.emit("system:updates:setup", projection(6, "verified_waiting_activation"));
          await buttonState(page, activate, false);
          await showing(page, en.phase_active);

          publish(8, "failed", { candidateId: otherProfile, reason: "connection_check_failed" });
          await showing(page, en.phase_failed);
          await buttonState(page, activate, false);
          publish(9, "expired", { candidateId: otherProfile, expiresAt: Math.floor(Date.now() / 1000) - 30 });
          await showing(page, en.phase_expired);
          await buttonState(page, activate, false);
          const beforeIdle = state.reads;
          await page.waitForNetworkIdle({ idleTime: 320, timeout: 3000 });
          assert.equal(state.reads, beforeIdle, "terminal setup does not poll");

          publish(10, "verified_waiting_activation", {
            candidateId: otherProfile,
            expiresAt: Math.floor(Date.now() / 1000) - 30,
            activationPending: true,
            reason: "activation_reconcile_required"
          });
          await showing(page, en.phase_verified_waiting_activation);
          await buttonState(page, activate, true);

          publish(11, "running", { candidateId: otherProfile });
          await showing(page, en.phase_running);
          await page.evaluate(() => {
            Object.defineProperty(document, "hidden", { configurable: true, value: true });
            document.dispatchEvent(new Event("visibilitychange"));
          });
          const beforeHidden = state.reads;
          await page.waitForNetworkIdle({ idleTime: 300, timeout: 3000 });
          assert.equal(state.reads, beforeHidden, "a hidden page stops setup reads");
          await page.evaluate(() => {
            delete document.hidden;
            document.dispatchEvent(new Event("visibilitychange"));
          });
          await page.waitForNetworkIdle({ idleTime: 75, timeout: 3000 });
          assert.ok(state.reads > beforeHidden, "a visible page reconciles setup immediately");
          state.hold = {};
          await page.click(refresh);
          await page.waitForNetworkIdle({ idleTime: 30, concurrency: 2, timeout: 3000 });
          assert.ok(state.hold.response);
          const beforeDispose = state.reads;
          await page.evaluate(() => {
            window.disposeUpdates();
            document.querySelector("#updates").remove();
          });
          await page.waitForNetworkIdle({ idleTime: 350, timeout: 3000 });
          assert.equal(state.hold.aborted, true);
          assert.equal(state.reads, beforeDispose, "navigation stopped subsequent reads");
          assert.equal(state.maxConcurrent, 1);
          assert.deepEqual(errors, []);
          assert.deepEqual(
            requests.filter(value => /^https?:/.test(value) && new URL(value).origin !== base),
            [],
            "no third-party network requests"
          );
        } finally {
          state.hold?.response?.end();
          state.hold = null;
          await page.close();
        }
      }
    );
  }
);

test(
  "GitHub App form keeps drafts on cancelled authentication and clears PEM after saving across layouts",
  { timeout: 120000 },
  async t => {
    const { realtime, server, state, base } = await fixture();
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.CHROME_PATH || "/usr/bin/chromium",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    t.after(async () => {
      await browser.close();
      await realtime.close();
      server.close();
    });
    for (const lang of ["vi", "en"])
      for (const theme of ["light", "dark"])
        for (const width of [320, 390, 1280]) {
          const page = await browser.newPage();
          try {
            const initial = state.appPosted.length;
            await mount(page, base, lang, theme, width);
            const action = name => '[data-github-app-action="' + name + '"]';
            await buttonState(page, action("save"), true);
            assert.doesNotMatch(
              await page.$eval("[data-github-app-config]", node => node.textContent),
              /update_management\./
            );
            await page.evaluate(() => {
              const pem = document.querySelector("#github-app-pem");
              pem.value = "fixture-private-key";
              pem.dispatchEvent(new Event("input"));
              window.App.ensureRecentAuth = async () => false;
            });
            await page.click(action("save"));
            await buttonState(page, action("save"), true);
            assert.equal(state.appPosted.length, initial);
            assert.equal(await page.$eval("#github-app-pem", node => node.value), "fixture-private-key");
            await page.evaluate(() => {
              window.App.ensureRecentAuth = async () => true;
            });
            await page.click(action("save"));
            await buttonState(page, action("test"), true);
            assert.equal(state.appPosted.length, initial + 1);
            assert.equal(await page.$eval("#github-app-pem", node => node.value), "");
            assert.equal(await page.$eval(action("apply"), node => node.disabled), true);
            await page.click(action("test"));
            await buttonState(page, action("apply"), true);
            await page.evaluate(() => {
              window.App.confirm = async () => false;
            });
            await page.click(action("apply"));
            await buttonState(page, action("apply"), true);
            assert.equal(state.appPosted.length, initial + 2);
            await page.evaluate(() => {
              window.App.confirm = async () => true;
            });
            await page.click(action("apply"));
            await buttonState(page, action("restore"), true);
            assert.equal(state.appPosted.length, initial + 3);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
            await page.evaluate(() => {
              document.querySelector("#github-app-pem").value = "unsaved-key";
              window.disposeUpdates();
            });
            assert.equal(await page.$eval("#github-app-pem", node => node.value), "");
          } finally {
            await page.close();
          }
        }
  }
);

test(
  "a first GitHub App connection rechecks a different repository before applying the draft",
  { timeout: 60000 },
  async t => {
    const { realtime, server, state, base } = await fixture();
    state.repositories = ["private", "public"].map((visibility, i) => ({
      repository: "sample-org/" + visibility,
      repositoryId: String(87501 + i),
      owner: "sample-org",
      ownerId: "5700",
      defaultBranch: "main",
      visibility,
      blocker: null
    }));
    state.app = {
      revision: 1,
      configured: false,
      hasKey: false,
      active: {},
      draft: {
        installationId: "456",
        appId: "123",
        repositoryId: 87501,
        repository: "sample-org/private",
        verifiedAt: 1
      }
    };
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || process.env.CHROME_PATH || "/usr/bin/chromium",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    t.after(async () => {
      await browser.close();
      await realtime.close();
      server.close();
    });
    const page = await browser.newPage();
    await mount(page, base, "vi", "light", 390);
    const action = name => '[data-github-app-action="' + name + '"]';
    await buttonState(page, action("apply"), true);
    await page.click("[data-repository-catalog] summary");
    await page.select("[data-repository-catalog] select", "draft");
    const choice = '[data-repository-id="87502"]';
    await page.waitForSelector(choice, { visible: true });
    await page.click(choice);
    await page.waitForFunction(() =>
      document.querySelector("[data-repository-catalog]").textContent.includes("#87502")
    );
    await buttonState(page, action("apply"), false);
    await buttonState(page, action("test"), true);
    await page.click(action("test"));
    await buttonState(page, action("apply"), true);
    assert.equal(state.appPosted.length, 1);
    assert.equal(state.appPosted[0].repositoryId, 87502);
    assert.equal(state.appPosted[0].action, "test");
    assert.match(await page.$eval("[data-github-app-config]", node => node.textContent), /sample-org\/public/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  }
);
