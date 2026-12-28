"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const { auth: authorize, Client: McpClient, StreamableHTTPClientTransport } = require("@modelcontextprotocol/client");
const { randomBytes } = require("node:crypto");
const createApp = require("../../app");
const User = require("../../models/User");
const Task = require("../../models/SystemTask");
const { Client } = require("../../models/Mcp");
const { realtime, auth } = require("../../services");
const { sessionCookies } = require("../helpers/core-client");
const approve = require("../helpers/admin-action");
const labels = require("../../locales/vi.json").mcp;

for (const groupName of ["browser", "panels", "bundle"])
  test(
    groupName === "bundle"
      ? "MCP read-only viewer and scoped watchlist, send and read bundle registration"
      : groupName === "panels"
        ? "MCP management panels, agent run, approval queue, outbound registration, and extension permissions"
        : "MCP Admin in the real dashboard, responsive registration, explicit consent and revocation",
    {
      timeout: 150000,
      skip:
        !/^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci(?:\?directConnection=true)?$/.test(process.env.MONGO_URI || "") &&
        "requires local app_ci"
    },
    async t => {
      const panelsOnly = groupName === "panels";
      t.after(() => require("../../middleware/rateLimit").reset());
      await mongoose.connect(process.env.MONGO_URI, {
        dbName: "app_ci_mcp_" + groupName + "_" + randomBytes(8).toString("hex")
      });
      globalThis.configs = Object.freeze({
        setup_completed: true,
        analytics_enabled: false,
        single_login_session: false
      });
      const server = createApp().listen(0, "127.0.0.1");
      let browser;
      try {
        await new Promise(resolve => server.once("listening", resolve));
        const base = "http://127.0.0.1:" + server.address().port;
        const url = base + "/admin?tab=core&coreTab=mcp";
        const redirect = base + "/client-callback";
        globalThis.configs = Object.freeze({ ...globalThis.configs, site_url: base, site_language: "vi" });
        realtime.init(server);
        browser = await puppeteer.launch({
          executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
          headless: true,
          args: ["--no-sandbox", "--disable-dev-shm-usage"]
        });
        const errors = [];
        async function open(grants, lang, identifier = lang) {
          const context = await browser.createBrowserContext();
          const user = await User.create({
            name: "MCP Admin",
            username: "mcp_" + identifier,
            email: identifier + "@example.invalid",
            passwordHash: "unused",
            permissions: { admin: grants },
            settings: { loginAlerts: false }
          });
          const { token } = await auth.createSession(user, { ip: "127.0.0.1", get: () => "MCP browser fixture" });
          await context.setCookie(...(await sessionCookies(base, token)), { name: "lang", value: lang, url: base });
          await approve(token);
          const page = await context.newPage();
          page.setDefaultTimeout(12000);
          // Keep the fixture's requests (including the OAuth callback) under page interception.
          await page.setBypassServiceWorker(true);
          await page.setRequestInterception(true);
          page.on("request", req => {
            if (req.url().startsWith(redirect + "?"))
              return void req.respond({ status: 200, contentType: "text/html", body: "Done" });
            if (!req.url().startsWith(base + "/") && !req.url().startsWith("data:") && !req.url().startsWith("blob:"))
              return void req.abort();
            void req.continue();
          });
          page.on("pageerror", err => errors.push(err.message));
          await page.setViewport({ width: 1280, height: 950 });
          await page.goto(url, { waitUntil: "domcontentloaded" });
          await page.waitForSelector("[data-mcp-state]");
          return page;
        }
        const selector = key => '[data-mcp-action="' + key + '"]';
        const page =
          groupName === "bundle"
            ? null
            : await open(
                [
                  "mcp.write",
                  "system.write",
                  "audit.read",
                  ...(panelsOnly
                    ? [
                        "addons.manage",
                        "backups.read",
                        "backups.verify",
                        "incidents.read",
                        "updates.read",
                        "tasks.read",
                        "system.read",
                        "capacity.read",
                        "loadbalancer.read"
                      ]
                    : [])
                ],
                "vi"
              );
        async function press(p, sel) {
          await p.waitForSelector(sel, { visible: true });
          // Scroll controls clear of the sticky header and wait for action overlays to leave.
          await p.waitForFunction(
            selector => {
              const el = document.querySelector(selector);
              if (!el || el.disabled) return false;
              let r = el.getBoundingClientRect();
              if (r.top < 95 || r.bottom > innerHeight) {
                el.scrollIntoView({ block: "center", behavior: "instant" });
                r = el.getBoundingClientRect();
              }
              return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
            },
            {},
            sel
          );
          await p.locator(sel).click();
        }
        async function activateWithKeyboard(p, sel) {
          await p.waitForSelector(sel, { visible: true });
          await p.focus(sel);
          await p.waitForFunction(s => document.activeElement?.matches(s) && !document.activeElement.disabled, {}, sel);
          await p.keyboard.press("Enter");
        }
        async function register(p, viaKeyboard = false) {
          const submit = selector("register");
          // Moving focus off the textarea dismisses the counter before measuring the button.
          await p.focus(submit);
          assert.deepEqual(
            await p.$eval(submit, button => Array.from(button.form.querySelectorAll(":invalid"), field => field.name)),
            []
          );
          const [response] = await Promise.all([
            p.waitForResponse(r => r.request().method() === "POST" && r.url() === base + "/api/admin/core/mcp/clients"),
            viaKeyboard ? activateWithKeyboard(p, submit) : press(p, submit)
          ]);
          assert.equal(response.status(), 201, "MCP registration failed");
          const { data } = await response.json();
          assert.match(data.id, /^mcpc_[\w-]{43}$/);
          const card = '[data-mcp-client="' + data.id + '"]';
          await p.waitForSelector(card, { visible: true });
          return card;
        }
        const click = key => press(page, selector(key));
        async function confirm(p = page, expected) {
          // SweetAlert renders a visible button before the popup finishes scaling.
          // A click at the old coordinates can miss the button on a busy runner.
          await p.waitForFunction(() => {
            const popup = document.querySelector(".swal2-popup");
            if (!popup || popup.getAnimations().some(a => a.pending || a.playState === "running")) return false;
            const button = popup.querySelector(".swal2-confirm");
            if (!button || button.disabled) return false;
            const r = button.getBoundingClientRect();
            return button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
          });
          if (expected) assert.equal(await p.$eval(".swal2-html-container", el => el.textContent), expected);
          await p.locator(".swal2-popup .swal2-confirm").click();
          await p.waitForSelector(".swal2-container", { hidden: true });
        }
        async function layout(p, label) {
          for (const theme of ["light", "dark"]) {
            await p.evaluate(mode => document.documentElement.setAttribute("data-bs-theme", mode), theme);
            for (const width of [320, 390, 1280]) {
              await p.setViewport({ width, height: 950 });
              await p.evaluate(
                () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
              );
              // Wait for the existing Metronic drawer to settle across its mobile breakpoint.
              await p.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1, { timeout: 3000 });
              const overflow = await p.evaluate(() =>
                Math.max(
                  document.documentElement.scrollWidth - innerWidth,
                  ...Array.from(document.querySelectorAll("[data-mcp]")).map(el => el.scrollWidth - el.clientWidth)
                )
              );
              assert.ok(overflow <= 1, label + " " + theme + " " + width + " overflow: " + overflow);
              if (label === "watchlist form") {
                await p.focus("#mcp-taskIds");
                const counter = "form:has(#mcp-taskIds) .bootstrap-maxlength";
                await p.waitForSelector(counter, { visible: true });
                const gap = await p.$eval("#mcp-taskIds", ids => {
                  const hint = ids.parentElement.querySelector(".form-text");
                  const badge = ids.parentElement.querySelector(".bootstrap-maxlength");
                  return hint.getBoundingClientRect().top - badge.getBoundingClientRect().bottom;
                });
                assert.ok(gap >= 0, "Hint overlaps the counter at " + width + "px by " + -gap + "px");
              }
            }
          }
        }
        if (groupName !== "bundle") {
          assert.equal(await page.$eval("[data-mcp-state]", el => el.textContent), "Đang tắt");
          if (panelsOnly) {
            await press(page, '[data-bs-target="#mcp-work-directory"]');
            await page.waitForSelector("#mcp-work-directory input", { visible: true });
            await page.type("#mcp-work-directory input", "mcp.system.health.read");
            assert.deepEqual(await page.$$eval("#mcp-work-directory code", nodes => nodes.map(n => n.textContent)), [
              "system_health"
            ]);

            // These panel tests run with inbound MCP disabled. No API access is
            // granted to an external client by opening these panels or a schedule.
            await press(page, "#mcp-nav-approvals");
            await page.waitForSelector("#mcp-work-approvals .alert-light-info", { visible: true });
            assert.equal(
              await page.$eval("#mcp-work-approvals .alert-light-info", n => n.textContent),
              labels.approvalEmpty
            );
            await press(page, "#mcp-nav-extensions");
            await page.waitForSelector("#mcp-work-extensions details", { visible: true });
            await press(page, "#mcp-work-extensions summary");
            await layout(page, "extension declaration");
            await press(page, "#mcp-nav-library");
            await page.waitForSelector("#mcp-work-library summary", { visible: true });
            assert.equal(await page.$$eval("#mcp-work-library details", nodes => nodes.length), 12);
            await press(page, "#mcp-work-library summary");
            assert.match(await page.$eval("#mcp-work-library", el => el.innerText), /PKCE/);
            await layout(page, "library");
            await press(page, "#mcp-nav-remotes");
            const docs = '[data-mcp-remote="docs"] ';
            await press(page, docs + selector("remoteSave"));
            await confirm(page, labels.remoteConfirm);
            await page.waitForSelector(docs + selector("remoteSearch"), { visible: true });
            assert.equal(await page.$('[data-mcp-remote="github"]'), null);
            await layout(page, "outbound docs");
            await press(page, docs + selector("remove"));
            await confirm(page, labels.remoteRemove);
            await page.waitForSelector(docs + selector("remoteSave"), { visible: true });
            await press(page, "#mcp-nav-agents");
            const report = '[data-mcp-agent="health"] ';
            await press(page, report + selector("agentSave"));
            await confirm(page, labels.agentConfirm);
            await press(page, report + selector("agentRun"));
            await confirm(page, labels.agentRunConfirm);
            await page.waitForSelector(report + "details[open]", { visible: true });
            assert.match(await page.$eval(report.trim(), n => n.innerText), /Phân tích cục bộ/);
            await layout(page, "scheduled reports");
            await press(page, report + selector("agentPause"));
            await confirm(page, labels.agentStopConfirm);
            await page.waitForSelector(report + selector("agentSave"), { visible: true });
            await click("enableOps");
            await confirm(page, labels.enableOpsConfirm);
            await press(page, "#mcp-nav-desk");
            await press(page, selector("deskOpen"));
            await press(page, selector("deskExample"));
            const desk = "#mcp-work-desk ";
            await page.waitForSelector(desk + selector("deskDown"), { visible: true });
            assert.deepEqual(await page.$$eval(desk + "[name=deskRole]", nodes => nodes.map(n => n.value)), [
              "overview",
              "pipeline"
            ]);
            await press(page, desk + selector("deskDown"));
            await page.select(desk + "[name=deskWhen]", "issue");
            await press(page, desk + selector("deskPreview"));
            await page.waitForFunction(
              label => document.querySelector("[data-desk-result]")?.innerText.includes(label),
              {},
              labels.deskUnits
            );
            await press(page, desk + selector("agentRun"));
            await page.waitForSelector(desk + "[data-desk-result] h5", { visible: true });
            await layout(page, "desk results");
            await press(page, "#mcp-nav-monitor");
            assert.equal(await page.$("[data-desk-result]"), null);
            await page.waitForSelector("#mcp-work-monitor .border-bottom", { visible: true });
            await layout(page, "live access history");
            await press(page, "#mcp-nav-watchers");
            await page.waitForSelector('[data-mcp-watch="cpu"]', { visible: true });
            await layout(page, "event conditions");
            await press(page, "#mcp-nav-releaseFlow");
            await press(page, selector("stepDown"));
            assert.equal(
              await page.$eval("#mcp-work-releaseFlow ol li:nth-child(2)", n => n.dataset.mcpStep),
              "timeline"
            );
            await page.select('#mcp-work-releaseFlow select[name="flowScenario"]', "regression");
            await press(page, selector("flowPreview"));
            await page.waitForSelector('[data-mcp-verdict="regression"]', { visible: true });
            await layout(page, "release flow");
            await press(page, selector("flowSave"));
            await confirm(page, labels.flowConfirm);
            await press(page, "#mcp-work-releaseFlow " + selector("agentPause"));
            await confirm(page, labels.agentStopConfirm);
            await page.waitForSelector(selector("flowSave"), { visible: true });
            const english = await open(
              [
                "mcp.write",
                "system.write",
                "audit.read",
                "updates.read",
                "incidents.read",
                "tasks.read",
                "system.read",
                "capacity.read",
                "loadbalancer.read"
              ],
              "en",
              "operations"
            );
            for (const [tab, target] of [
              ["desk", selector("deskOpen")],
              ["directory", "#mcp-work-directory input"],
              ["monitor", "#mcp-work-monitor"],
              ["watchers", '[data-mcp-watch="cpu"]'],
              ["releaseFlow", selector("flowPreview")]
            ]) {
              await press(english, "#mcp-nav-" + tab);
              await english.waitForSelector(target, { visible: true });
              if (tab === "desk") {
                await press(english, target);
                await english.waitForSelector("input[name=deskPrompt]", { visible: true });
                assert.match(await english.$eval("#mcp-work-desk", n => n.innerText), /Suggest workflow/);
              }
              if (tab === "releaseFlow") {
                await english.select('#mcp-work-releaseFlow select[name="flowScenario"]', "incomplete");
                await press(english, target);
                await english.waitForSelector('[data-mcp-verdict="incomplete"]', { visible: true });
              }
              await layout(english, tab + " en");
            }
            await english.close();
            await click("disableOps");
            await confirm(page, labels.disableOpsConfirm);
            assert.equal(await require("../../models/Mcp").Agent.countDocuments({ enabled: true }), 0);
            assert.equal(await require("../../models/Mcp").Remote.countDocuments(), 0);
            assert.equal(await page.$eval("[data-mcp-state]", el => el.textContent), labels.off);
            assert.deepEqual(errors, []);
            return;
          }
          await click("new");
          await page.waitForSelector("#mcp-name");
          await page.type("#mcp-name", "Synthetic app <b>test</b>");
          await page.type("#mcp-redirectUri", redirect);
          assert.equal(await page.$eval("#mcp-taskId", el => el.required), true);
          await page.click('label[for="mcp-system_health"]');
          assert.equal(await page.$eval("#mcp-taskId", el => el.disabled), true);
          await layout(page, "registration");
          await register(page);
          assert.equal(await page.$("[data-mcp-client] h4 b"), null);
          assert.equal(await Client.countDocuments(), 1);
          await click("enable");
          await confirm();
          await page.waitForSelector('[data-mcp-state="on"]');
          await layout(page, "client");
          const client = await Client.findOne().lean();
          const state = randomBytes(16).toString("hex");
          let verifier, discovery, destination, tokens;
          const provider = {
            redirectUrl: redirect,
            clientMetadata: { redirect_uris: [redirect], token_endpoint_auth_method: "none" },
            clientInformation: () => ({ client_id: client._id, issuer: base }),
            state: () => state,
            redirectToAuthorization: url => {
              destination = url;
            },
            saveCodeVerifier: v => {
              verifier = v;
            },
            codeVerifier: () => verifier,
            saveDiscoveryState: value => {
              discovery = value;
            },
            discoveryState: () => discovery,
            saveTokens: value => {
              tokens = value;
            },
            tokens: () => tokens,
            sdkLogger: {}
          };
          const options = {
            serverUrl: base + "/mcp",
            scope: "mcp.system.health.read",
            fetchFn: (url, init) => {
              assert.equal(new URL(url).origin, base);
              return fetch(url, { ...init, redirect: "error" });
            }
          };
          assert.equal(await authorize(provider, options), "REDIRECT");
          assert.equal(destination.origin, base);
          assert.equal(destination.pathname, "/mcp/oauth/authorize");
          await page.goto(destination.href, { waitUntil: "domcontentloaded" });
          await page.waitForSelector(selector("approve"));
          assert.equal(new URL(page.url()).hash, "");
          await click("approve");
          await confirm();
          await page.waitForFunction(() => location.pathname === "/client-callback");
          const result = new URL(page.url()).searchParams;
          assert.equal(result.get("state"), state);
          assert.ok(result.get("code"));
          assert.equal(result.get("iss"), base);
          assert.equal(
            await authorize(provider, { ...options, authorizationCode: result.get("code"), iss: result.get("iss") }),
            "AUTHORIZED"
          );
          assert.ok(tokens.access_token && tokens.refresh_token);
          assert.equal(tokens.scope, options.scope);
          const sdk = new McpClient(
            { name: "dashboard-test", version: "1.0.0" },
            { logger: {}, versionNegotiation: { mode: { pin: "2026-07-28" } } }
          );
          try {
            await sdk.connect(
              new StreamableHTTPClientTransport(new URL(options.serverUrl), {
                fetch: options.fetchFn,
                requestInit: { headers: { authorization: "Bearer " + tokens.access_token } }
              })
            );
            const listing = await sdk.listTools();
            assert.deepEqual(
              listing.tools.map(tool => tool.name),
              ["system_health"]
            );
            const result = await sdk.callTool({ name: "system_health", arguments: {} });
            assert.deepEqual(Object.keys(result.structuredContent).sort(), ["observedAt", "ready", "stale"]);
          } finally {
            await sdk.close();
          }
          await page.goto(url, { waitUntil: "domcontentloaded" });
          await page.waitForSelector("[data-mcp-client] .badge-light-success");
          await click("details");
          await page.waitForSelector("#mcp-pane-connection pre");
          const examples = await page.$$eval("#mcp-pane-connection pre", blocks =>
            blocks.map(v => JSON.parse(v.textContent))
          );
          assert.equal(examples[0].resource, base + "/mcp");
          assert.equal(examples[0].client_id, client._id);
          assert.equal(examples[0].code_challenge_method, "S256");
          assert.deepEqual(examples[1], { name: "system_health", arguments: {} });
          assert.doesNotMatch(JSON.stringify(examples), /access_token|refresh_token|client_secret|code_verifier/);
          await layout(page, "settings");
          await press(page, "#mcp-tab-preview");
          await page.waitForSelector(selector("runPreview"), { visible: true });
          await click("runPreview");
          await page.waitForSelector("[data-mcp-preview]", { visible: true });
          const sample = await page.$eval("[data-mcp-preview]", node => JSON.parse(node.textContent));
          assert.deepEqual(Object.keys(sample).sort(), ["observedAt", "ready", "stale"]);
          assert.equal((await Client.findOne().lean()).calls, 1);
          await layout(page, "preview");
          await press(page, "#mcp-tab-activity");
          await page.waitForSelector("#mcp-pane-activity li", { visible: true });
          assert.equal(await page.$("[data-mcp-preview]"), null);
          const history = await page.$eval("#mcp-pane-activity", node => node.textContent);
          assert.match(history, /tools\/call/);
          assert.doesNotMatch(history, /undefined|mcp\.outcome|mcpc_|PRIVATE_/);
          await layout(page, "activity");
          await click("close");
          assert.equal(await page.$("[data-mcp-inspector]"), null);
          await press(page, "#mcp-nav-traffic");
          await page.waitForSelector("#mcp-work-traffic .text-success", { visible: true });
          assert.doesNotMatch(
            await page.$eval("#mcp-work-traffic", node => node.innerText),
            /PRIVATE_|mcpc_|requestId|undefined/
          );
          await layout(page, "traffic");
          await press(page, "#mcp-nav-clients");
          async function action(label, message) {
            await press(page, "[data-mcp-client] .dropdown-toggle");
            const menu = "[data-mcp-client] .dropdown-menu.show";
            await page.waitForSelector(menu, { visible: true });
            const index = await page.$eval(
              menu,
              (node, title) => Array.from(node.children).findIndex(item => item.textContent === title),
              label
            );
            assert.ok(index >= 0, "Missing MCP action " + label);
            await press(page, menu + " > .dropdown-item:nth-child(" + (index + 1) + ")");
            await confirm(page, message);
          }
          await action(labels.revoke, labels.confirmRevoke);
          await page.waitForSelector("[data-mcp-client] .badge-light-secondary");
          assert.ok(!(await Client.findOne().select("+grant")).grant);
          await action(labels.pause, labels.confirmPause);
          await page.waitForSelector("[data-mcp-client] .badge-light-warning");
          assert.equal((await Client.findOne().lean()).paused, true);
          await action(labels.resume, labels.confirmResume);
          await page.waitForSelector("[data-mcp-client] .badge-light-secondary");
          assert.equal((await Client.findOne().lean()).paused, false);
          await action(labels.remove, labels.confirmRemove);
          await page.waitForSelector("[data-mcp-client]", { hidden: true });
          assert.equal(await Client.countDocuments(), 0);
          const account = await User.findOne({ username: "mcp_vi" });
          await Client.insertMany(
            Array.from({ length: 24 }, (_, slot) => ({
              name: "App " + slot,
              _id: "mcpc_" + randomBytes(32).toString("base64url"),
              slot,
              generation: randomBytes(32).toString("hex"),
              owner: account._id,
              origin: base,
              redirectUri: redirect,
              tool: "system_health"
            }))
          );
          await page.reload({ waitUntil: "domcontentloaded" });
          await page.waitForFunction(() => document.querySelectorAll("[data-mcp-client]").length === 24);
          await click("new");
          await page.type("#mcp-name", "App 25");
          await page.type("#mcp-redirectUri", redirect);
          await page.click('label[for="mcp-system_health"]');
          await register(page);
          await click("moreClients");
          await page.waitForFunction(() => document.querySelectorAll("[data-mcp-client]").length === 25);
          assert.equal(await page.$eval(selector("moreClients"), b => b.hidden), true);
          assert.ok(await page.$(selector("new")));
          await click("disable");
          await confirm();
          await page.waitForSelector('[data-mcp-state="off"]');
          assert.deepEqual(errors, []);
          return;
        }
        const viewer = await open(["mcp.read"], "en");
        assert.equal(await viewer.$eval("[data-mcp-state]", el => el.textContent), "Disabled");
        assert.equal(await viewer.$(selector("new")), null);
        assert.equal(await viewer.$(selector("enable")), null);
        for (const tab of ["agents", "remotes", "library", "approvals", "extensions"])
          assert.equal(await viewer.$("#mcp-nav-" + tab), null);
        await layout(viewer, "viewer");
        const en = await open(["mcp.write", "system.write", "notifications.write"], "en", "watch");
        const target = await User.findOne({ username: "mcp_watch" });
        const selected = [];
        for (let i = 0; i < 2; i++) {
          const sourceId = new mongoose.Types.ObjectId().toString();
          const task = await Task.create({
            actor: target._id,
            category: "application",
            kind: "core.job",
            source: "core-job",
            sourceNamespace: "core-job",
            sourceId,
            resourceType: "core-job",
            resourceId: sourceId,
            title: "PRIVATE_SUBJECT",
            status: "running",
            progress: i * 30,
            progressMode: "determinate",
            isTerminal: false,
            stale: false
          });
          selected.push(String(task._id));
        }
        await press(en, selector("new"));
        await en.type("#mcp-name", "Watch app");
        await en.type("#mcp-redirectUri", redirect);
        await press(en, 'label[for="mcp-task_watchlist"]');
        await en.type("#mcp-taskIds", selected[0] + "," + selected[0]);
        assert.equal(await en.$eval("#mcp-taskIds", node => node.validity.valid), false);
        await en.$eval("#mcp-taskIds", node => {
          node.value = "";
          node.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await en.type("#mcp-taskIds", selected.join("\n"));
        assert.equal(await en.$eval("#mcp-taskIds", node => node.validity.valid), true);
        await en.$eval("#mcp-perMinute", node => {
          node.value = "5";
          node.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await layout(en, "watchlist form");
        // Deliver the action to the focused control even while the responsive drawer moves.
        await register(en, true);
        const group = await Client.findOne({ owner: target._id }).lean();
        assert.equal(group.perMinute, 5);
        assert.deepEqual(group.taskIds.map(String), selected);
        await press(en, selector("details"));
        assert.equal(await en.$("#mcp-tab-activity"), null);
        assert.equal(await en.$(selector("runPreview")), null);
        await press(en, selector("close"));
        await en.waitForSelector("[data-mcp-inspector]", { hidden: true });
        assert.equal(await en.evaluate(() => document.activeElement?.dataset.mcpAction), "details");
        await press(en, selector("enable"));
        await confirm(en);
        await en.waitForSelector('[data-mcp-state="on"]');
        await press(en, selector("details"));
        await press(en, "#mcp-tab-preview");
        await press(en, selector("runPreview"));
        await en.waitForSelector("[data-mcp-preview]", { visible: true });
        const preview = await en.$eval("[data-mcp-preview]", n => JSON.parse(n.textContent));
        assert.deepEqual(
          preview.tasks.map(task => task.taskId),
          selected
        );
        assert.doesNotMatch(JSON.stringify(preview), /PRIVATE_|sourceId|actor/);
        await layout(en, "watchlist preview");
        await activateWithKeyboard(en, selector("clear"));
        await en.waitForSelector("[data-mcp-preview]", { hidden: true });
        assert.equal(await en.$("[data-mcp-preview]"), null);
        assert.equal((await Client.findById(group._id).select("+grant").lean()).grant, undefined);
        await press(en, selector("close"));
        await press(en, selector("new"));
        assert.deepEqual(await en.$$eval('input[name="tool"]', controls => controls.map(el => el.value)), [
          "task_status",
          "system_health",
          "task_watchlist",
          "system_version",
          "notifyvn_send",
          "bundle"
        ]);
        await en.type("#mcp-name", "Inbox app");
        await en.type("#mcp-redirectUri", redirect);
        await press(en, 'label[for="mcp-notifyvn_send"]');
        const sender = await register(en);
        await press(en, sender + " " + selector("details"));
        await en.waitForSelector("#mcp-pane-connection", { visible: true });
        assert.equal(await en.$("#mcp-tab-preview"), null);
        assert.equal(await en.$(selector("runPreview")), null);
        const example = await en.$$eval("#mcp-pane-connection pre", blocks => blocks[1].textContent);
        assert.equal(JSON.parse(example).name, "notifyvn_send");
        await press(en, selector("close"));
        await press(en, selector("new"));
        await en.type("#mcp-name", "Report reader");
        await en.type("#mcp-redirectUri", redirect);
        await press(en, 'label[for="mcp-bundle"]');
        for (const key of ["system_health", "system_version"]) await press(en, 'label[for="mcp-read-' + key + '"]');
        assert.equal(await en.$("#mcp-read-notifyvn_send"), null);
        await press(en, 'label[for="mcp-duration-720"]');
        await en.type("#mcp-perDay", "250");
        await layout(en, "bundle form");
        const bundle = await register(en);
        const details = await en.$eval(bundle, node => node.innerText);
        assert.match(details, /30 days/);
        assert.match(details, /mcp.system.version.read/);
        await press(en, bundle + " " + selector("details"));
        await press(en, "#mcp-tab-sessions");
        await en.waitForSelector("#mcp-pane-sessions", { visible: true });
        await press(en, "#mcp-tab-preview");
        await press(en, 'label[for="mcp-test-system_version"]');
        await press(en, selector("runPreview"));
        await en.waitForSelector("[data-mcp-preview]", { visible: true });
        const version = await en.$eval("[data-mcp-preview]", node => JSON.parse(node.textContent));
        assert.equal(version.coreVersion, require("../../package.json").version);
        await layout(en, "bundle playground");
        assert.equal(await en.$("#mcp-nav-traffic"), null);
        await press(en, "#mcp-nav-library");
        await en.waitForSelector("#mcp-work-library summary", { visible: true });
        assert.match(await en.$eval("#mcp-work-library", el => el.innerText), /Connect to MCP/);
        assert.deepEqual(errors, []);
      } finally {
        await browser?.close();
        realtime.close();
        await new Promise(resolve => server.close(resolve));
        await require("../../services/eventDeliveries").stop();
        await mongoose.connection.dropDatabase();
        await mongoose.disconnect();
      }
    }
  );
