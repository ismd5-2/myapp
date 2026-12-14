"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const { auth: authorize, Client: McpClient, StreamableHTTPClientTransport } = require("@modelcontextprotocol/client");
const { randomBytes } = require("node:crypto");
const createApp = require("../../app");
const User = require("../../models/User");
const { Client } = require("../../models/Mcp");
const { realtime, auth } = require("../../services");
const { sessionCookies } = require("../helpers/core-client");
const approve = require("../helpers/admin-action");

test(
  "MCP Admin in the real dashboard, responsive registration, explicit consent, revocation and read-only user",
  {
    timeout: 150000,
    skip:
      !/^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci(?:\?directConnection=true)?$/.test(process.env.MONGO_URI || "") &&
      "requires local app_ci"
  },
  async () => {
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_mcp_browser" });
    await mongoose.connection.dropDatabase();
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
      async function open(grants, lang) {
        const context = await browser.createBrowserContext();
        const user = await User.create({
          name: "MCP Admin",
          username: "mcp_" + lang,
          email: lang + "@example.invalid",
          passwordHash: "unused",
          permissions: { admin: grants },
          settings: { loginAlerts: false }
        });
        const { token } = await auth.createSession(user, { ip: "127.0.0.1", get: () => "MCP browser fixture" });
        await context.setCookie(...(await sessionCookies(base, token)), { name: "lang", value: lang, url: base });
        await approve(token);
        const page = await context.newPage();
        page.setDefaultTimeout(12000);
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
      const page = await open(["mcp.write", "system.write"], "vi");
      const click = key => page.click(selector(key));
      async function confirm() {
        await page.waitForSelector(".swal2-confirm", { visible: true });
        await page.click(".swal2-confirm");
        await page.waitForSelector(".swal2-confirm", { hidden: true });
      }
      async function layout(p, label) {
        for (const theme of ["light", "dark"]) {
          await p.evaluate(mode => document.documentElement.setAttribute("data-bs-theme", mode), theme);
          for (const width of [320, 390, 1280]) {
            await p.setViewport({ width, height: 950 });
            await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            // Wait for the existing Metronic drawer to settle across its mobile breakpoint.
            await p.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1, { timeout: 3000 });
            const overflow = await p.evaluate(() =>
              Math.max(
                document.documentElement.scrollWidth - innerWidth,
                ...Array.from(document.querySelectorAll("[data-mcp]")).map(el => el.scrollWidth - el.clientWidth)
              )
            );
            assert.ok(overflow <= 1, label + " " + theme + " " + width + " overflow: " + overflow);
          }
        }
      }
      assert.equal(await page.$eval("[data-mcp-state]", el => el.textContent), "Đang tắt");
      await click("new");
      await page.waitForSelector("#mcp-name");
      await page.type("#mcp-name", "Synthetic app <b>test</b>");
      await page.type("#mcp-redirectUri", redirect);
      assert.equal(await page.$eval("#mcp-taskId", el => el.required), true);
      await page.click('label[for="mcp-system_health"]');
      assert.equal(await page.$eval("#mcp-taskId", el => el.disabled), true);
      await layout(page, "registration");
      await click("register");
      await page.waitForSelector("[data-mcp-client]");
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
      async function action(label) {
        await page.click("[data-mcp-client] .dropdown-toggle");
        await page.evaluate(
          title =>
            Array.from(document.querySelectorAll("[data-mcp-client] .dropdown-item"))
              .find(item => item.textContent === title)
              .click(),
          label
        );
        await confirm();
      }
      await action("Thu hồi kết nối");
      await page.waitForSelector("[data-mcp-client] .badge-light-secondary");
      assert.ok(!(await Client.findOne().select("+grant")).grant);
      await action("Xóa ứng dụng");
      await page.waitForSelector("[data-mcp-client]", { hidden: true });
      assert.equal(await Client.countDocuments(), 0);
      await click("disable");
      await confirm();
      await page.waitForSelector('[data-mcp-state="off"]');
      const viewer = await open(["mcp.read"], "en");
      assert.equal(await viewer.$eval("[data-mcp-state]", el => el.textContent), "Disabled");
      assert.equal(await viewer.$(selector("new")), null);
      assert.equal(await viewer.$(selector("enable")), null);
      await layout(viewer, "viewer");
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      realtime.close();
      await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
