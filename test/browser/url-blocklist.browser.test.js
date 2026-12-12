const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const test = require("node:test");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const uri = process.env.URL_BLOCKLIST_TEST_MONGO;
const redisUrl = process.env.URL_BLOCKLIST_TEST_REDIS;
if (redisUrl) {
  assert.match(redisUrl, /^redis:\/\/127\.0\.0\.1:\d+$/);
  process.env.CACHE_DRIVER = "redis";
  process.env.REALTIME_DRIVER = "memory";
  process.env.REDIS_URL = redisUrl;
  process.env.REDIS_PREFIX = "blocklist_browser_" + randomUUID();
}

const createApp = require("../../app");
const services = require("../../services");
const User = require("../../models/User");
const Config = require("../../models/Config");
const ManagementNode = require("../../models/ManagementNode");
const policy = require("../../services/urlBlocklist");
const statistics = require("../../services/urlBlocklistStats");
const { sessionCookies, httpClient } = require("../helpers/core-client");

const endpoint = "/api/admin/security-defense/url-blocklist";

test(
  "Admin edits and previews a URL rule with scoped access on mobile and desktop",
  {
    skip: !uri && "requires URL_BLOCKLIST_TEST_MONGO",
    timeout: 90000
  },
  async t => {
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/url_blocklist_test$/);
    await mongoose.connect(uri, { dbName: "url_blocklist_browser_test" });
    let server, browser;
    const previousAppUrl = process.env.APP_URL;
    const previousStats = process.env.URL_BLOCKLIST_V2_STATS;
    delete process.env.URL_BLOCKLIST_V2_STATS;
    t.after(async () => {
      await browser?.close();
      services.realtime.close();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await policy.stop();
      if (redisUrl) await services.cache.stop();
      if (previousAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousAppUrl;
      if (previousStats === undefined) delete process.env.URL_BLOCKLIST_V2_STATS;
      else process.env.URL_BLOCKLIST_V2_STATS = previousStats;
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    if (redisUrl) {
      await services.cache.init();
      assert.equal(services.cache.redisStatus().connected, true);
    }
    await mongoose.connection.dropDatabase();
    await Config.create([
      { key: "setup_completed", value: true, type: "boolean" },
      { key: "analytics_enabled", value: false, type: "boolean" },
      { key: "security_defense_enabled", value: false, type: "boolean" }
    ]);
    await services.config.load();
    const createUser = (name, role, grants = []) =>
      User.create({
        name,
        username: name,
        role,
        email: name + "@example.test",
        passwordHash: "fixture",
        permissions: { admin: grants },
        settings: { loginAlerts: false }
      });
    const admin = await createUser("blocklist_admin", "admin");
    const reader = await createUser("blocklist_reader", "user", ["security.read"]);
    const outsider = await createUser("blocklist_outsider", "user");
    const issue = async user =>
      (await services.auth.createSession(user, { get: () => "URL Blocklist fixture", ip: "127.0.0.1" })).token;
    const [adminToken, readerToken, outsideToken] = await Promise.all([admin, reader, outsider].map(issue));
    await policy.init();
    server = createApp().listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    process.env.APP_URL = base;
    services.realtime.init(server);
    const readOnly = await httpClient(base, readerToken);
    const outside = await httpClient(base, outsideToken);
    assert.equal((await outside.request(endpoint)).status, 403);
    assert.equal((await outside.request(endpoint + "/stats")).status, 403);
    assert.equal((await readOnly.request(endpoint)).status, 200);
    assert.equal(
      (await readOnly.request(endpoint + "/preview", "POST", { host: "127.0.0.1", path: "/xmlrpc.php" })).status,
      200
    );
    assert.equal((await readOnly.request(endpoint + "/rules", "POST", {})).status, 403);
    assert.equal((await outside.request(endpoint + "/signals/review")).status, 403);
    const emptyReviews = await readOnly.request(endpoint + "/signals/review");
    assert.equal(emptyReviews.status, 200);
    assert.deepEqual(emptyReviews.payload.data.items, []);
    assert.equal((await readOnly.request(endpoint + "/signals/" + "a".repeat(64) + "/review", "POST", {})).status, 403);
    const adminCookies = await sessionCookies(base, adminToken);
    await require("../helpers/admin-action")(adminToken);
    const cookie = adminCookies.map(({ name, value }) => name + "=" + value).join("; ");
    assert.equal(
      (
        await fetch(base + endpoint + "/rules", {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: "{}"
        })
      ).status,
      403,
      "cookie-authenticated writes require CSRF"
    );

    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const errors = [];
    const press = (page, selector, key) =>
      page.evaluate(
        (sel, translation) => {
          const button = [...document.querySelectorAll(sel)].find(
            item => item.textContent.trim() === App.t(translation)
          );
          if (!button) throw new Error("Button missing: " + translation);
          button.click();
        },
        selector,
        key
      );

    for (const [width, theme, lang, writable] of [
      [320, "light", "vi", true],
      [390, "dark", "en", true],
      [1280, "dark", "vi", false]
    ]) {
      const context = await browser.createBrowserContext();
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width, height: 840 });
      await page.evaluateOnNewDocument(mode => localStorage.setItem("data-bs-theme", mode), theme);
      const session = writable ? adminCookies : await sessionCookies(base, readerToken);
      await page.setCookie(...session, { name: "lang", value: lang, url: base });
      await page.goto(base + "/admin?tab=defense", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#defense-tab-blocklist");
      await page.click("#defense-tab-blocklist");
      await page.waitForSelector('#url-blocklist-pane-summary [data-metric="metric_total"]');
      assert.equal(await page.$$eval("#defense-pane-blocklist [role=tablist] [role=tab]", items => items.length), 8);
      assert.equal(
        await page.$eval("#defense-tab-blocklist", el => el.textContent),
        lang === "vi" ? "Danh sách chặn URL" : "URL Blocklist"
      );
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      if (width === 320) {
        await page.waitForFunction(() =>
          document
            .querySelector("#url-blocklist-pane-summary [aria-live=polite]")
            ?.textContent.includes(App.t("url_blocklist.stats_disabled"))
        );
        for (const layer of ["nginx", "cloudflare"]) {
          assert.equal(
            await page.$eval(
              '[data-block-source="' + layer + '"] strong',
              el => el.textContent === App.t("url_blocklist.stats_unavailable")
            ),
            true
          );
        }
      }
      await page.click("#url-blocklist-tab-rules");
      await page.waitForFunction(() =>
        document.querySelector("#url-blocklist-pane-rules tbody")?.textContent.includes("/xmlrpc.php")
      );
      if (width === 320) {
        await press(page, "#defense-pane-blocklist button", "url_blocklist.add");
        await page.waitForSelector(".modal.show");
        const nginxSwitch = ".modal.show .form-switch input";
        assert.equal(await page.$eval(nginxSwitch, input => input.disabled && !input.checked), true);
        const nginxChoice = ".modal.show fieldset label:nth-of-type(2) input";
        await page.click(nginxChoice);
        assert.equal(await page.$eval(nginxSwitch, input => input.checked), true);
        await page.click(nginxChoice);
        assert.equal(await page.$eval(nginxSwitch, input => input.disabled && !input.checked), true);
        await page.type(".modal.show input.form-control", "/fixture-only");
        await page.$eval(".modal.show .modal-body > label.d-block .form-check-input", field => {
          field.checked = true;
        });
        await press(page, ".modal.show button", "url_blocklist.save");
        await page.waitForFunction(() =>
          document.querySelector("#url-blocklist-pane-rules tbody").textContent.includes("/fixture-only")
        );
        assert.equal((await fetch(base + "/fixture-only?sample=1")).status, 403);
        await page.waitForSelector(".modal.show", { hidden: true });
        if (redisUrl) {
          await services.featureFlags.save({
            key: "url_blocklist.statistics",
            name: "URL Blocklist statistics",
            enabled: true,
            rollout: 100
          });
          assert.equal((await fetch(base + "/fixture-only?sample=2")).status, 403);
          await statistics.flush();
        }
      }
      if (redisUrl) {
        await page.click("#url-blocklist-tab-summary");
        await page.waitForFunction(() =>
          document
            .querySelector("#url-blocklist-pane-summary [aria-live=polite]")
            ?.textContent.includes(App.t("url_blocklist.stats_today", { count: 1 }))
        );
        assert.equal(await page.$eval('[data-metric="metric_today"]', el => el.textContent), "1");
        assert.equal(
          await page.$eval(
            '#url-blocklist-pane-summary [data-block-source="system"] strong',
            el => el.textContent === App.t("url_blocklist.stats_window_count", { count: "1" })
          ),
          true
        );
        await page.waitForSelector("#url-blocklist-pane-summary .apexcharts-svg");
        if (width === 320) {
          const labels = await page.$$eval(
            "#url-blocklist-pane-summary .apexcharts-xaxis-texts-g text",
            elements => elements.filter(el => el.querySelector("tspan")?.textContent.trim()).length
          );
          assert.equal(labels, 3);
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
        await page.click("#url-blocklist-tab-statistics");
        await page.select("#url-blocklist-pane-statistics select", "24h");
        await page.waitForFunction(
          () => document.querySelectorAll("#url-blocklist-pane-statistics details tbody tr").length === 24
        );
        assert.equal(
          await page.$$eval(
            "#url-blocklist-pane-statistics details tbody tr td:nth-child(2)",
            cells => cells.filter(cell => cell.textContent === "1").length
          ),
          1
        );
        await page.click("#url-blocklist-tab-rules");
      }
      if (!writable) {
        assert.equal(
          await page.evaluate(() =>
            [...document.querySelectorAll("#defense-pane-blocklist button")].some(
              button => button.textContent === App.t("url_blocklist.add")
            )
          ),
          false
        );
      }
      await press(page, "#defense-pane-blocklist button", "url_blocklist.preview");
      await page.waitForSelector(".modal.show");
      await page.type(".modal.show input.form-control", "/fixture-only?sample=1");
      await press(page, ".modal.show button", "url_blocklist.preview");
      await page.waitForFunction(() =>
        document.querySelector(".modal.show [role=status]")?.textContent.includes("HTTP 403")
      );
      await page.keyboard.press("Escape");
      await page.waitForSelector(".modal.show", { hidden: true });
      if (width === 320) {
        await page.click("#url-blocklist-tab-edge");
        await press(page, "#url-blocklist-pane-edge button", "url_blocklist.preview");
        await page.waitForFunction(() =>
          [...document.querySelectorAll("#url-blocklist-pane-edge button")].some(
            button => button.textContent === App.t("url_blocklist.apply_layer", { layer: "Cloudflare" })
          )
        );
        assert.match(
          await page.$eval("#url-blocklist-pane-edge details pre", el => el.textContent),
          /URL Blocklist revision 0/
        );
      }
      await page.click("#url-blocklist-tab-automation");
      await page.waitForSelector("#url-blocklist-pane-automation textarea");
      if (writable) {
        assert.equal(
          await page.evaluate(() => {
            const modal = document.querySelector("#url-blocklist-pane-automation");
            const labels = [...modal.querySelectorAll("label")];
            return (
              ["Nginx", "Cloudflare", App.t("url_blocklist.system")].every(layer =>
                labels.some(
                  label => label.textContent.trim() === layer && label.querySelector('input[type="checkbox"]')
                )
              ) &&
              labels.some(
                label =>
                  label.textContent.trim() === App.t("url_blocklist.sensitive_enabled") &&
                  !label.querySelector("input").checked
              ) &&
              labels.some(
                label =>
                  label.textContent.trim() === App.t("url_blocklist.review_required") &&
                  !label.querySelector("input").checked
              )
            );
          }),
          true
        );
      } else {
        assert.equal(await page.$eval("#url-blocklist-pane-automation textarea", input => input.readOnly), true);
      }
      await page.click("#defense-tab-overview");
      await page.click("#defense-tab-blocklist");
      await page.waitForSelector("#url-blocklist-tab-rules");
      await page.click("#url-blocklist-tab-rules");
      await page.waitForFunction(() =>
        document.querySelector("#url-blocklist-pane-rules tbody")?.textContent.includes("/xmlrpc.php")
      );
      await context.close();
    }
    const adminClient = await httpClient(base, adminToken);
    const current = (await adminClient.request(endpoint)).payload.data.revision;
    const edgeOnly = {
      revision: current,
      rule: { host: "127.0.0.1", path: "/edge-only-fixture", layers: ["nginx"], enabled: true }
    };
    assert.equal((await adminClient.request(endpoint + "/rules", "POST", edgeOnly)).status, 409);
    assert.equal(
      (await adminClient.request(endpoint + "/rules", "POST", { ...edgeOnly, confirmedEdgeOnly: true })).status,
      200
    );
    assert.notEqual((await fetch(base + "/edge-only-fixture")).status, 403);
    const edgeDecision = await adminClient.request(endpoint + "/preview", "POST", {
      host: "127.0.0.1",
      path: "/edge-only-fixture"
    });
    assert.deepEqual(edgeDecision.payload.data.matches, ["nginx"]);
    assert.equal((await readOnly.request(endpoint + "/bulk/preview", "POST", {})).status, 403);
    assert.equal((await readOnly.request(endpoint + "/import/preview", "POST", {})).status, 403);
    const list = await adminClient.request(endpoint + "/rules?draw=4&length=1&q=fixture-only");
    assert.equal(list.payload.data.draw, 4);
    assert.equal(list.payload.data.recordsFiltered, 1);
    const {
      revision,
      data: [item]
    } = list.payload.data;
    const batch = { revision, ids: [item.id], action: "disable" };
    const preview = await adminClient.request(endpoint + "/bulk/preview", "POST", batch);
    assert.equal(preview.payload.data.items[0].after.enabled, false);
    const committed = await adminClient.request(endpoint + "/bulk", "POST", { ...batch, confirmed: true });
    assert.equal(committed.status, 200);
    assert.equal(committed.payload.data.revision, revision + 1);
    assert.equal((await adminClient.request(endpoint + "/bulk", "POST", { ...batch, confirmed: true })).status, 409);
    assert.notEqual((await fetch(base + "/fixture-only")).status, 403);
    const contents = {
      revision: committed.payload.data.revision,
      format: "txt",
      host: "127.0.0.1",
      content: "/fixture-import-1\n/fixture-import-2"
    };
    const imported = await adminClient.request(endpoint + "/import/preview", "POST", contents);
    assert.equal(imported.payload.data.items.length, 2);
    assert.equal(imported.payload.data.errors.length, 0);
    const saved = await adminClient.request(endpoint + "/import", "POST", { ...contents, confirmed: true });
    assert.equal(saved.status, 200);
    const exported = await readOnly.request(endpoint + "/export?format=json&q=fixture-import");
    assert.equal(JSON.parse(exported.payload.data.data).rules.length, 2);
    const diff = await readOnly.request(endpoint + "/history/" + contents.revision + "/diff");
    assert.equal(diff.payload.data.changes.filter(change => change.action === "added").length, 2);

    let head = saved.payload.data.revision;
    const expiresAt = new Date(Date.now() + 2000).toISOString();
    const advanced = { host: "127.0.0.1", path: "/fixture-prefix", matchType: "prefix", enabled: true, expiresAt };
    assert.equal(
      (await adminClient.request(endpoint + "/rules", "POST", { revision: head, rule: advanced })).status,
      409
    );
    const priorFlag = process.env.URL_BLOCKLIST_V2_POLICY;
    const priorNodes = process.env.URL_BLOCKLIST_V2_SERVING_NODE_IDS;
    try {
      process.env.URL_BLOCKLIST_V2_POLICY = "true";
      process.env.URL_BLOCKLIST_V2_SERVING_NODE_IDS = "fixture-node";
      await ManagementNode.create({
        _id: "fixture-instance",
        nodeId: "fixture-node",
        role: "web",
        lastSeenAt: new Date(),
        urlBlocklist: { ...policy.status(), capability: 1 }
      });
      assert.equal(
        (await adminClient.request(endpoint + "/rules", "POST", { revision: head, rule: advanced })).status,
        409
      );
      await ManagementNode.updateOne({ _id: "fixture-instance" }, { $set: { urlBlocklist: policy.status() } });
      const v2 = await adminClient.request(endpoint + "/rules", "POST", { revision: head, rule: advanced });
      assert.equal(v2.status, 200);
      head = v2.payload.data.revision;
      assert.equal((await fetch(base + "/fixture-prefix/child")).status, 403);
      await ManagementNode.updateOne({ _id: "fixture-instance" }, { $set: { urlBlocklist: policy.status() } });
      const exceptionInput = {
        revision: head,
        host: "127.0.0.1",
        path: "/fixture-prefix/child",
        method: "GET"
      };
      const previewException = await readOnly.request(endpoint + "/whitelist/preview", "POST", exceptionInput);
      assert.equal(previewException.status, 200);
      assert.deepEqual(previewException.payload.data.changes[0].stopsBlocking, ["GET"]);
      assert.equal(policy.status().verified, head);
      const exception = await adminClient.request(endpoint + "/whitelist", "POST", exceptionInput);
      assert.equal(exception.status, 200);
      assert.notEqual((await fetch(base + "/fixture-prefix/child")).status, 403);
      assert.equal((await fetch(base + "/fixture-prefix/other")).status, 403);
      await new Promise(resolve => setTimeout(resolve, Math.max(0, Date.parse(expiresAt) - Date.now() + 25)));
      assert.notEqual((await fetch(base + "/fixture-prefix/other")).status, 403);
      const expiryDeadline = Date.now() + 10000;
      const snapshotModel = require("../../models/UrlBlocklistSnapshot");
      let expired;
      do {
        expired = await snapshotModel.findOne({ action: "expire" }).lean();
        if (!expired) await new Promise(resolve => setTimeout(resolve, 100));
      } while (!expired && Date.now() < expiryDeadline);
      assert.equal(expired?.rules.find(rule => rule.path === "/fixture-prefix")?.enabled, false);
      assert.equal(expired?.whitelist.length, 1);
      head = policy.status().verified;
      const grouped = await adminClient.request(endpoint + "/import", "POST", {
        revision: head,
        format: "json",
        content: JSON.stringify(
          [1, 2, 3].map(index => ({
            host: "127.0.0.1",
            path: "/fixture-group/" + index,
            enabled: true
          }))
        ),
        confirmed: true
      });
      assert.equal(grouped.status, 200);
      const suggestions = await readOnly.request(endpoint + "/suggestions");
      const proposal = suggestions.payload.data.items.find(item => item.path === "/fixture-group");
      assert.ok(proposal);
      const proposalInput = { id: proposal.id, revision: suggestions.payload.data.revision };
      const previewProposal = await readOnly.request(endpoint + "/suggestions/preview", "POST", {
        ...proposalInput,
        samples: ["/fixture-group/new"]
      });
      assert.equal(previewProposal.status, 200);
      assert.ok(
        previewProposal.payload.data.impacts.find(item => item.path === "/fixture-group/new").newlyBlocked.length
      );
      assert.equal((await fetch(base + "/fixture-group/new")).status, 404);
      assert.equal((await readOnly.request(endpoint + "/suggestions/apply", "POST", proposalInput)).status, 403);
      await ManagementNode.updateOne(
        { _id: "fixture-instance" },
        { $set: { urlBlocklist: policy.status(), lastSeenAt: new Date() } }
      );
      const applied = await adminClient.request(endpoint + "/suggestions/apply", "POST", {
        ...proposalInput,
        expandedConfirmed: true
      });
      assert.equal(applied.status, 200);
      const restoreOne = await adminClient.request(endpoint + "/restore", "POST", {
        revision: applied.payload.data.revision,
        restore: proposalInput.revision,
        ruleId: proposal.items[0].id
      });
      assert.equal(restoreOne.status, 200);
      const restored = await snapshotModel.findById(restoreOne.payload.data.revision).lean();
      assert.ok(restored.rules.some(rule => rule.id === proposal.items[0].id));
      assert.ok(restored.rules.some(rule => rule.path === "/fixture-group" && rule.matchType === "prefix"));
      const pinPath = endpoint + "/history/" + proposalInput.revision + "/pin";
      const pinInput = { revision: restored._id, pinned: true };
      assert.equal((await readOnly.request(pinPath, "PUT", pinInput)).status, 403);
      const pin = await adminClient.request(pinPath, "PUT", pinInput);
      assert.equal(pin.status, 200);
      assert.ok(pin.payload.data.pinnedAt);
      assert.equal(policy.status().verified, restored._id);
      const unpin = await adminClient.request(pinPath, "PUT", { ...pinInput, pinned: false });
      assert.equal(unpin.status, 200);
      assert.equal(unpin.payload.data.pinnedAt, null);
      assert.equal((await fetch(base + "/fixture-group/new")).status, 403);
      assert.equal(
        (
          await adminClient.request(endpoint + "/suggestions/apply", "POST", {
            ...proposalInput,
            expandedConfirmed: true
          })
        ).status,
        409
      );
    } finally {
      if (priorFlag === undefined) delete process.env.URL_BLOCKLIST_V2_POLICY;
      else process.env.URL_BLOCKLIST_V2_POLICY = priorFlag;
      if (priorNodes === undefined) delete process.env.URL_BLOCKLIST_V2_SERVING_NODE_IDS;
      else process.env.URL_BLOCKLIST_V2_SERVING_NODE_IDS = priorNodes;
    }
    const fixtureRows = Array.from({ length: 55 }, (_, index) => ({
      host: "127.0.0.1",
      path: "/paging-fixture-" + String(index).padStart(2, "0"),
      note: "fixture-data-table"
    }));
    const seed = await adminClient.request(endpoint + "/import", "POST", {
      revision: policy.status().verified,
      format: "json",
      content: JSON.stringify(fixtureRows),
      confirmed: true
    });
    assert.equal(seed.status, 200);
    const deliveryRevision = seed.payload.data.revision;
    const workerRevision = deliveryRevision - 1;
    const receipt = "a".repeat(64);
    await require("../../models/UrlBlocklistDelivery").create({
      _id: "nginx:primary:127.0.0.1",
      site: "127.0.0.1",
      target: "primary",
      layer: "nginx",
      desired: deliveryRevision,
      verified: deliveryRevision,
      state: "configured",
      observed: { digest: receipt, effectiveRevision: workerRevision }
    });
    t.mock.method(require("../../services/adminHostBridge"), "run", async (_target, action) => {
      assert.equal(action, "nginx-blocklist-counts");
      const checkedAt = Math.floor(Date.now() / 1000);
      return {
        asOf: checkedAt,
        hours: {},
        configuration: {
          state: "observed",
          digest: receipt,
          revision: workerRevision,
          worker: { revision: workerRevision, blocked: true },
          checkedAt
        }
      };
    });
    const paging = await browser.createBrowserContext();
    try {
      const page = await paging.newPage();
      page.on("pageerror", error => errors.push(error.message));
      await page.setViewport({ width: 390, height: 840 });
      await page.setCookie(...adminCookies, { name: "lang", value: "en", url: base });
      await page.goto(base + "/admin?tab=defense", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#defense-tab-blocklist");
      await page.click("#defense-tab-blocklist");
      await page.waitForSelector("#url-blocklist-tab-rules");
      await page.click("#url-blocklist-tab-edge");
      await page.waitForFunction(
        (policyRevision, liveRevision) =>
          [...document.querySelectorAll("#url-blocklist-pane-edge li")].some(row =>
            [
              App.t("url_blocklist.nginx_configured"),
              App.t("url_blocklist.verified_revision", { revision: policyRevision }),
              App.t("url_blocklist.nginx_worker_revision", { revision: liveRevision })
            ].every(label => row.textContent.includes(label))
          ),
        {},
        deliveryRevision,
        workerRevision
      );
      await page.click("#url-blocklist-tab-rules");
      const table = "#url-blocklist-pane-rules";
      const next = table + ' [data-table-page="next"]';
      await page.waitForSelector(next);
      await page.click(next);
      await page.waitForFunction(
        selector => {
          const row = document.querySelector(selector + " tbody tr");
          return row?.children[1]?.textContent === "51";
        },
        {},
        table
      );
      assert.equal(await page.$eval(table + ' [aria-current="page"]', node => node.textContent), "2");
      await page.type(table + ' input[type="search"]', "paging-fixture-54");
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        selector => {
          const rows = document.querySelectorAll(selector + " tbody tr");
          return rows.length === 1 && rows[0].textContent.includes("/paging-fixture-54");
        },
        {},
        table
      );
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    } finally {
      await paging.close();
    }
    assert.deepEqual(errors, []);
  }
);
