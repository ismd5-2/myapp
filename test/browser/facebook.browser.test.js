"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const { randomBytes, createHash } = require("node:crypto");
const createApp = require("../../app");

const User = require("../../models/User");
const { id } = require("../../services/zaloBot/common");
const { realtime, auth } = require("../../services");
const { sessionCookies } = require("../helpers/core-client");
const approve = require("../helpers/admin-action");
const uri = process.env.MONGO_URI || "";
test(
  "Messenger registration is scoped, localized, read-only by default and usable on phone and desktop",
  {
    timeout: 110000,
    skip: !/^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci(?:\?directConnection=true)?$/.test(uri) && "requires local app_ci"
  },
  async t => {
    require("../helpers/facebook-signin")(t);
    await mongoose.connect(uri, { dbName: "app_ci_facebook_ui_" + randomBytes(8).toString("hex") });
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
      globalThis.configs = Object.freeze({ ...globalThis.configs, site_url: base, site_language: "vi" });
      realtime.init(server);
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
        headless: true,
        args: [
          "--no-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
          "--disable-software-rasterizer",
          "--disable-features=Vulkan",
          "--disable-extensions",
          "--no-zygote"
        ]
      });
      const errors = [];
      await require("../../models/Mcp").Policy.create({
        _id: "mcp",
        enabled: true,
        operations: true,
        revision: id(),
        operationsRevision: id()
      });
      for (const lang of ["vi", "en"]) {
        if (lang === "vi") {
          process.env.FBCHAT_E2EE_BIN = "/bin/true";
          process.env.FBCHAT_E2EE_SHA256 = createHash("sha256")
            .update(require("node:fs").readFileSync("/bin/true"))
            .digest("hex");
        } else {
          process.env.FBCHAT_E2EE_BIN = "/invalid/missing";
          delete process.env.FBCHAT_E2EE_SHA256;
        }
        const context = await browser.createBrowserContext();
        const user = await User.create({
          name: "Facebook Admin",
          username: "facebook_browser_" + lang,
          email: "facebook_" + lang + "@example.invalid",
          passwordHash: "unused",
          role: "admin",
          settings: { loginAlerts: false }
        });
        const { token } = await auth.createSession(user, { ip: "127.0.0.1", get: () => "Messenger browser fixture" });

        const settings = {
          FB_MESSENGER_OWNER_ID: String(user._id),
          FB_PAGE_ID: "2222",
          FB_PAGE_ACCESS_TOKEN: id() + id(),
          FB_PAGE_APP_SECRET: id() + id(),
          FB_PAGE_VERIFY_TOKEN: id() + id(),
          FB_PERSONAL_ID: "3333",
          FB_PERSONAL_BRIDGE_SECRET: id() + id()
        };
        await context.setCookie(...(await sessionCookies(base, token)), { name: "lang", value: lang, url: base });
        await approve(token);
        const page = await context.newPage();
        await page.setViewport({
          width: 384,
          height: 832,
          isMobile: lang === "vi",
          hasTouch: lang === "vi",
          deviceScaleFactor: 2
        });
        page.setDefaultTimeout(16000);
        await page.setBypassServiceWorker(true);
        await page.setRequestInterception(true);
        const saves = [];
        page.on("request", req => {
          if (req.url().endsWith("/facebook/accounts") && req.method() === "POST") saves.push(req.postData());
          if (!req.url().startsWith(base + "/") && !/^(data|blob):/.test(req.url())) return void req.abort();
          void req.continue();
        });
        page.on("pageerror", err => errors.push(err.message));
        await page.goto(base + "/admin?tab=core&coreTab=facebook", { waitUntil: "domcontentloaded" });

        const click = async selector => {
          await page.waitForSelector(selector, { visible: true });
          await page.$eval(selector, n => n.click());
        };
        const slot = (name, channel) => '[data-fb-slot="' + channel + '"] [data-fb-action="' + name + '"]';
        const profile = channel => '[data-fb-slot="' + channel + '"]';
        const actions = key => '[data-fb-action="' + key + '"]';
        const labels = require("../../locales")(lang).mcp;
        const enter = async (name, value) =>
          page.$eval(
            "#fb-" + name,
            (n, text) => {
              n.value = text;
            },
            value
          );
        for (const channel of ["page", "personal"]) {
          await click(actions(channel === "page" ? "fbAddPage" : "fbAddPersonal"));
          await page.waitForSelector("#fb-account");
          await enter("label", channel === "page" ? "Office" : "Personal");
          await enter("account", channel === "page" ? settings.FB_PAGE_ID : settings.FB_PERSONAL_ID);
          if (channel === "page") {
            await enter("appId", "123456789000");
            await enter("token", settings.FB_PAGE_ACCESS_TOKEN);
            await enter("appSecret", settings.FB_PAGE_APP_SECRET);
            await enter("verify", settings.FB_PAGE_VERIFY_TOKEN);
            await click("#fb-notifications");
            await enter("url", "https://events.example.org/test");
            await enter("key", id() + id());
          } else {
            assert.ok(await page.$eval("#fb-bridgeSecret", n => n.disabled));
            if (lang === "vi") {
              await enter("account", "");
              const paste = async entries =>
                page.$eval(
                  "#fb-session",
                  (field, list) => {
                    const clipboardData = new DataTransfer();
                    clipboardData.setData(
                      "text/plain",
                      JSON.stringify({ url: "https://www.facebook.com", cookies: list }, null, 2)
                    );
                    field.dispatchEvent(
                      new ClipboardEvent("paste", { clipboardData, cancelable: true, bubbles: true })
                    );
                    return [document.getElementById("fb-account").value, field.value.length];
                  },
                  entries
                );
              const uid = { name: "c_user", value: "3333", domain: ".facebook.com", path: "/" };
              const auth = { ...uid, name: "xs", value: settings.FB_PERSONAL_BRIDGE_SECRET + "%3A1" };
              for (const sample of [
                [uid],
                [uid, auth, auth],
                [uid, { ...auth, domain: "notfacebook.com" }],
                [uid, { ...auth, expirationDate: 1 }],
                [uid, { ...auth, value: "invalid; other=2" }]
              ]) {
                assert.deepEqual(await paste(sample), ["", 0]);
              }
              await enter("account", "999");
              assert.deepEqual(await paste([uid, auth]), ["999", 0]);
              await enter("account", "");
              const result = await paste([
                { ...uid, name: "presence", value: "discardMe".repeat(1800) },
                auth,
                uid,
                { ...uid, name: "datr", value: "example-device" },
                { ...uid, name: "fr", value: "example-fb" }
              ]);
              assert.deepEqual(result, ["3333", ("c_user=3333; xs=" + auth.value).length]);
              await click("#fb-e2ee");
              const extra = "; datr=example-device; fr=example-fb";
              assert.ok(await page.$eval("#fb-session", (n, end) => n.value.endsWith(end), extra));
              await click("#fb-e2ee");
              assert.ok(!(await page.$eval("#fb-session", (n, end) => n.value.endsWith(end), extra)));
              await click("#fb-e2ee");
              assert.ok(!saves.some(value => value.includes(auth.value)));
            } else await enter("session", "c_user=3333; xs=" + settings.FB_PERSONAL_BRIDGE_SECRET);
            assert.ok(await page.$eval("#fb-allPeers", n => n.checked));
            assert.ok(await page.$eval("#fb-peers", n => n.disabled && n.parentElement.hidden));
            assert.equal(await page.$eval("#fb-e2ee", n => n.disabled), lang !== "vi");
            if (lang === "en") {
              await click("#fb-allPeers");
              await enter("peers", "12345, 56789");
            }
          }
          for (const width of [320, 390, 1280]) {
            await page.setViewport({
              width,
              height: 880,
              isMobile: lang === "vi",
              hasTouch: lang === "vi",
              deviceScaleFactor: 2
            });
            const check = () => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1;
            await page.waitForFunction(check, { timeout: 2200 });
          }
          await click("[data-fb-action=fbSave]");
          await page.waitForSelector(slot("fbRegister", channel), { visible: true });
          assert.equal(await page.$("#fb-account"), null);
          if (channel === "personal") {
            const values = JSON.parse(saves.at(-1)).values;
            assert.equal(
              values.session,
              "c_user=3333; xs=" +
                settings.FB_PERSONAL_BRIDGE_SECRET +
                (lang === "vi" ? "%3A1; datr=example-device; fr=example-fb" : "")
            );
            assert.equal(saves.at(-1).includes("discardMe"), false);
            assert.equal(!!values.e2ee, lang === "vi");
            assert.equal(!!values.allPeers, lang === "vi");
            assert.deepEqual(values.peers, lang === "vi" ? undefined : ["12345", "56789"]);
            assert.equal(await page.$eval(slot("fbTools", "personal"), n => n.disabled), true);
          }
          const html = await page.content();
          for (const secret of [
            settings.FB_PAGE_ACCESS_TOKEN,
            settings.FB_PAGE_APP_SECRET,
            settings.FB_PAGE_VERIFY_TOKEN,
            settings.FB_PERSONAL_BRIDGE_SECRET
          ])
            assert.equal(html.includes(secret), false);
        }
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 880, isMobile: lang === "vi", hasTouch: lang === "vi" });
          for (const channel of ["personal", "page"]) {
            const selector = '[data-fb-channel="' + channel + '"]';
            const group = await page.$eval(selector, node => ({
              text: node.innerText,
              overflow: node.scrollWidth - node.clientWidth
            }));
            assert.ok(group.text.includes(channel === "page" ? labels.fbPages : labels.fbAccounts));
            assert.ok(group.text.includes(channel === "page" ? "Office" : "Personal"));
            assert.ok(group.overflow <= 1, JSON.stringify({ lang, width, channel }));
          }
        }
        const { Setup } = require("../../models/Facebook");
        await Setup.updateOne(
          { owner: String(user._id) },
          { $set: { "personal.state": "failed", "personal.connectionIssue": "network" } }
        );
        await click(actions("reload"));
        await page.waitForSelector('[data-fb-state="fbState_failed"]');
        const failed = await page.$eval('[data-fb-channel="personal"]', n => n.innerText);
        assert.ok(failed.includes(labels.fbIssue_network));
        assert.ok(!failed.includes(labels.fbRetry));
        assert.equal(await page.$(slot("fbReplace", "personal")), null);
        if (lang === "vi") {
          const goDiagnostic = { phase: "e2eeReady", code: "device_state_invalid" };
          await Setup.updateOne(
            { owner: String(user._id) },
            { $set: { "personal.connectionIssue": "e2ee", "personal.goDiagnostic": goDiagnostic } }
          );
          await click(actions("reload"));
          await page.waitForFunction(
            (sel, code) => document.querySelector(sel)?.innerText.includes(code),
            {},
            profile("personal"),
            goDiagnostic.code
          );
          for (const width of [320, 390, 1280]) {
            await page.setViewport({ width, height: 880, isMobile: true, hasTouch: true });
            const card = await page.$eval(profile("personal"), n => ({
              text: n.innerText,
              overflow: n.scrollWidth - n.clientWidth
            }));
            assert.ok(card.text.includes(labels.fbGoPhase_e2eeReady));
            assert.ok(card.text.includes(labels.fbGoCode_device_state_invalid));
            assert.ok(!card.text.includes(labels.fbIssue_e2ee));
            assert.ok(card.overflow <= 1, String(width));
          }
        }
        await Setup.updateOne(
          { owner: String(user._id) },
          { $set: { "personal.connectionIssue": "auth" }, $unset: { "personal.goDiagnostic": 1 } }
        );
        await click(actions("reload"));
        await click(slot("fbReplace", "personal"));
        await page.waitForSelector("#fb-session");
        assert.equal(await page.$eval("#fb-session", field => field.value), "");
        await click(actions("cancel"));
        await click(slot("fbCheck", "personal"));
        await page.waitForSelector('[data-fb-state="fbState_checking"]');
        const checking = await page.$eval(profile("personal"), n => n.innerText);
        assert.equal(checking.includes(labels.fbGoWait), lang === "vi");
        assert.equal(await page.$eval(slot("fbCheck", "personal"), n => n.disabled), true);
        assert.equal(await page.$eval(slot("fbTools", "personal"), n => n.disabled), true);
        assert.ok(!(await page.$eval('[data-fb-channel="personal"]', n => n.innerText)).includes(labels.fbIssue_auth));
        await click(slot("fbStop", "personal"));
        await click(".swal2-confirm");
        await page.waitForSelector('[data-fb-state="fbState_stopped"]');
        await click(slot("fbStart", "personal"));
        await page.waitForSelector('[data-fb-state="fbState_starting"]');
        await require("../../models/Facebook").Setup.updateOne(
          { owner: String(user._id) },
          {
            $set: {
              "personal.state": "online",
              "personal.until": new Date(Date.now() + 60000),
              "personal.lease": id()
            }
          }
        );
        await click(actions("reload"));
        await page.waitForSelector('[data-fb-state="fbState_online"]');
        await click(slot("fbTools", "personal"));
        await page.waitForSelector("#fb-operation");
        assert.equal(await page.$eval("#fb-operation", n => n.options.length), lang === "vi" ? 65 : 46);
        const accounts = require("../../services/facebook/accounts");
        const operations = require("../../services/facebook/operations");
        const row = await accounts.read();
        const session = accounts.resolve(row, "personal");
        const { run, lease } = row.personal;
        await click(actions("fbRun"));
        let job;
        await t.waitFor(
          async () => {
            job = await operations.claim(session, run, lease);
            assert.ok(job);
          },
          { timeout: 5000 }
        );
        assert.equal(job.operation.name, "health");
        await operations.finish(session, run, lease, {
          ticket: job.operation.ticket,
          ok: true,
          output: JSON.stringify({ state: "connected", info: "<b>example</b>" })
        });
        await page.waitForSelector("[data-fb-result] pre");
        assert.equal(await page.$("[data-fb-result] b"), null);
        assert.ok(await page.$eval("[data-fb-result]", n => n.innerText.includes("connected")));
        await page.select("#fb-operation", "upload");
        await page.$eval("#fb-arg-file", async input => {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 15;
          const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
          const transfer = new DataTransfer();
          transfer.items.add(new File([blob], "example.jpg", { type: "image/jpeg" }));
          input.files = transfer.files;
          input.dispatchEvent(new Event("change"));
        });
        await page.waitForSelector('img[src^="data:image/png;base64,"]', { visible: true });
        await click(actions("fbBack"));
        await click(slot("fbConversations", "personal"));
        let read;
        await t.waitFor(
          async () => {
            read = await operations.claim(session, run, lease);
            assert.ok(read);
          },
          { timeout: 5000 }
        );
        assert.equal(read.operation.name, "conversations");
        await operations.finish(session, run, lease, {
          ticket: read.operation.ticket,
          ok: true,
          output: JSON.stringify([
            { thread: "12345", name: "<b>Linh</b>", isGroup: false, allowed: true },
            { thread: "999", name: "Group".repeat(30), isGroup: true, allowed: true },
            { thread: "888", name: "", isGroup: false, allowed: false }
          ])
        });
        await page.waitForSelector(actions("fbCompose"));
        assert.equal(await page.$("[data-fb-result] b"), null);
        assert.equal((await page.$$(actions("fbCompose"))).length, 2);
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 880, isMobile: lang === "vi", hasTouch: lang === "vi" });
          await page.waitForFunction(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1,
            { timeout: 2500 }
          );
        }
        await click(actions("fbCompose"));
        await page.waitForSelector("#fb-arg-peer");
        assert.equal(await page.$eval("#fb-arg-peer", n => n.value), "12345");
        assert.equal(await page.$eval("#fb-operation", n => n.value), "send");
        await page.type("#fb-arg-text", "Example");
        await click(actions("fbRun"));
        await click(".swal2-cancel");
        await page.waitForSelector(".swal2-container", { hidden: true });
        await page.select("#fb-operation", "listing");
        await page.waitForSelector("#fb-arg-category");
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 880, isMobile: lang === "vi", hasTouch: lang === "vi" });
          await page.waitForFunction(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1,
            { timeout: 2300 }
          );
        }
        await click(actions("fbBack"));
        await click(slot("fbStop", "personal"));
        await click(".swal2-confirm");
        await page.waitForSelector('[data-fb-state="fbState_stopped"]');
        await page.evaluate(() => {
          const request = App.request;
          window.pageActions = [];
          window.restorePageRequest = () => {
            App.request = request;
          };
          App.request = async (url, options) => {
            if (!url.endsWith("/facebook/agent")) return request(url, options);
            const { action } = options.body;
            if (action === "view") {
              const result = await request(url, options);
              result.data.features = ["context", "pageHistory", "pageInbox", "pageFaq", "handoff", "draft"];
              result.data.drafts = [
                { stage: "pending", kind: "reply", assetRef: "photo-1", ref: "draft-1", at: new Date().toISOString() }
              ];
              return result;
            }
            window.pageActions.push(options.body);
            if (action === "pagePhoto") {
              const canvas = document.createElement("canvas");
              return { data: { proof: "preview", image: canvas.toDataURL().split(",")[1] } };
            }
            if (action === "pageSync")
              return {
                data: {
                  scanned: 1,
                  recovered: 0,
                  skipped: 0,
                  incomplete: 0,
                  effectiveLimit: options.body.values.limit || 10
                }
              };
            if (action === "pageList")
              return {
                data: {
                  conversations: [
                    {
                      conversationRef: "chat-1",
                      latestMessageRef: "ref-1",
                      updatedAt: new Date().toISOString(),
                      unread: true,
                      unanswered: true
                    }
                  ]
                }
              };
            if (action === "pageSeen") return { data: { seen: true } };
            throw Error(action);
          };
        });
        await click(slot("fbAgent", "page"));
        await page.waitForSelector("#fb-agent-mode");
        assert.equal(await page.$eval("#fb-agent-mode", node => node.value), "review");
        assert.equal(await page.$eval("#fb-agent-wait", node => node.value), "25");
        assert.ok(await page.$eval(actions("fbApprove"), node => node.disabled));
        await click(actions("fbPagePhoto"));
        await page.waitForSelector(actions("fbApprove") + ":enabled");
        assert.equal(await page.$eval("#fb-agent-pilotConfirmed", node => node.checked), false);
        await click(actions("fbPageSync"));
        await page.waitForSelector(actions("fbPageSeen"));
        await page.$eval("#fb-page-count", node => {
          node.value = "25";
        });
        await click(actions("fbPageSync"));
        await page.waitForFunction(() => window.pageActions.filter(r => r.action === "pageList").length === 2);
        await click(actions("fbPageSeen"));
        await page.waitForFunction(() => window.pageActions.some(r => r.action === "pageSeen"));
        const calls = await page.evaluate(() => {
          window.restorePageRequest();
          return window.pageActions;
        });
        assert.deepEqual(
          calls.filter(c => c.action === "pageSync").map(c => c.values.limit),
          [undefined, 25]
        );
        assert.equal(calls.find(c => c.action === "pageSeen").values.messageRef, "ref-1");
        await click(actions("cancel"));
        await click(slot("fbRegister", "page"));

        await page.waitForSelector("#mcp-facebook_messages_list");

        const channel = "#mcp-facebook-channel";
        await page.waitForSelector(channel, { visible: true });
        assert.equal(await page.$("[data-fb-channel]"), null);
        assert.deepEqual(await page.$$eval(channel + " option", items => items.map(o => o.textContent)), [
          labels.facebookChoose,
          labels.facebook_page + " · Office · ••••",
          labels.facebook_personal + " · Personal · ••••"
        ]);
        assert.equal(await page.$eval(channel, n => n.value), "page");
        assert.equal(await page.$eval("#mcp-facebookNotify", n => n.disabled), false);
        assert.equal(await page.$eval("#mcp-facebookPhotos", n => n.disabled), true);
        await click("#mcp-fbGrant_pageHistory");
        assert.equal(await page.$eval("#mcp-fbGrant_context", n => n.checked), true);
        await click("#mcp-fbGrant_context");
        assert.equal(await page.$eval("#mcp-fbGrant_pageHistory", n => n.checked), false);
        await click("#mcp-facebookAttachments");
        await click("#mcp-facebookReply");
        await click("#mcp-facebookPhotos");
        await click("#mcp-fbGrant_pageFaq");
        for (const key of ["context", "pageHistory", "pageInbox", "events", "draft", "handoff", "sources"])
          assert.equal(await page.$eval("#mcp-fbGrant_" + key, n => n.checked), true, key);
        await click("#mcp-fbGrant_pageTyping");
        await click("#mcp-facebookReply");
        for (const key of ["pageFaq", "pageTyping"])
          assert.equal(await page.$eval("#mcp-fbGrant_" + key, n => n.disabled && !n.checked), true, key);
        assert.equal(await page.$eval("#mcp-facebookPhotos", n => n.disabled && !n.checked), true);
        await click("#mcp-facebookNotify");
        await page.select(channel, "personal");
        assert.equal(await page.$eval("#mcp-facebookNotify", n => n.disabled), true);
        for (const key of ["pageHistory", "pageInbox", "pageFaq", "pageTyping"])
          assert.ok(await page.$eval("#mcp-fbGrant_" + key, n => n.disabled && !n.offsetWidth));
        await click("#mcp-facebookConversations");
        await click("#mcp-facebookRecent");
        for (const option of ["Attachments", "Photos"])
          assert.ok(await page.$eval("#mcp-facebook" + option, n => n.disabled && !n.checked && !n.offsetWidth));
        await page.$eval("#mcp-facebookReply", n => n.click());
        await page.$eval("#mcp-fbGrant_draft", n => n.click());
        assert.equal(await page.$eval("#mcp-fbGrant_context", n => n.checked), true);
        await page.select(channel, "page");
        for (const width of [320, 390, 1280]) {
          await page.setViewport({ width, height: 880, isMobile: lang === "vi", hasTouch: lang === "vi" });
          await page.waitForSelector(channel, { visible: true });
          await page.waitForFunction(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1,
            { timeout: 2500 }
          );
          const result = await page.$eval(channel, n => ({
            flags: [...n.closest("fieldset").querySelectorAll("input")].map(c => c.checked),
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            text: n.closest("fieldset").innerText
          }));
          const { features } = require("../../services/facebook/agentPolicy");
          assert.deepEqual(result.flags, Array(7 + features.length).fill(false));
          assert.ok(await page.$eval("#mcp-facebookRecent", n => n.disabled));
          assert.ok(result.overflow <= 1, JSON.stringify({ lang, width, result }));
          assert.ok(result.text.includes(labels.facebookReply));
        }
        await click("#mcp-facebookConversations");
        await page.type("#mcp-name", "Example client");
        await page.type("#mcp-redirectUri", base + "/callback");
        await page.$eval("[data-mcp-action=register]", n => n.click());
        await page.waitForSelector("[data-mcp-client]");
        const client = await require("../../models/Mcp").Client.findOne({ owner: user._id }).lean();

        assert.equal(client.tool, "facebook_messages_list");
        assert.equal(client.facebookChannel, "page");
        assert.equal(client.facebookReply, false);
        assert.equal(client.facebookAck, false);
        assert.equal(client.facebookConversations, true);
        assert.equal(client.facebookRecent, false);
        assert.ok(!(await page.content()).includes(settings.FB_PAGE_ACCESS_TOKEN));
        await page.goto(base + "/admin?tab=core&coreTab=facebook", { waitUntil: "domcontentloaded" });
        for (const name of ["page", "personal"]) {
          await click(profile(name) + " .dropdown-toggle");
          await click(profile(name) + " .dropdown-item.text-danger");
          await click(".swal2-confirm");
          await page.waitForSelector(".swal2-container", { hidden: true });
          await page.waitForSelector(profile(name), { hidden: true });
        }
        assert.equal(await require("../../models/Mcp").Client.exists({ _id: client._id }), null);
        assert.equal(await require("../../models/Facebook").Setup.exists({ owner: String(user._id) }), null);
        await click(actions("fbAddPersonal"));
        await click("#fb-byPassword");
        await enter("label", "Account");
        await enter("username", "7891011@example.invalid");
        await enter("password", id());
        await click("#fb-byCookie");
        assert.ok(await page.$eval("#fb-password", input => input.disabled && !input.value));
        await click("#fb-byPassword");
        assert.ok(await page.$eval("#fb-account", input => input.disabled));
        assert.ok(await page.$eval("#fb-monitor", input => input.checked));
        const pass = id();
        await enter("username", "7891011@example.invalid");
        await enter("password", pass);
        await page.evaluate(
          theme => document.documentElement.setAttribute("data-bs-theme", theme),
          lang === "vi" ? "dark" : "light"
        );
        const fits = async () => {
          for (const width of [320, 390, 1280]) {
            await page.setViewport({ width, height: 880, isMobile: lang === "vi", hasTouch: lang === "vi" });
            await page.waitForFunction(
              () => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 1,
              { timeout: 2500 }
            );
          }
        };
        await fits();
        await click(actions("fbLoginSave"));
        await page.waitForSelector("#fb-code", { visible: true });
        assert.equal(await page.$("#fb-password"), null);
        await fits();
        if (lang === "en") await click("#fb-byTotp");
        await enter("code", lang === "en" ? "A".repeat(32) : "012345");
        await click(actions("fbConfirmLogin"));
        await page.waitForSelector(profile("personal"), { visible: true });
        const info = await page.$eval(profile("personal"), n => n.innerText);
        assert.ok(info.includes(labels.fbSessionValid));
        assert.ok(info.includes(labels.fbWatchOn));
        assert.ok(!info.includes("7891011"));
        assert.ok(!(await page.content()).includes(pass));
        await require("../../models/Facebook").Setup.updateOne(
          { owner: String(user._id) },
          { $set: { "personal.sessionIssue": "auth", "personal.connectionIssue": "auth", "personal.state": "failed" } }
        );
        await click(actions("reload"));
        await click(slot("fbRenew", "personal"));
        assert.equal(await page.$eval("#fb-session", n => n.value), "");
        await enter("session", "c_user=7891011; xs=synthetic");
        await click(actions("fbRenew"));
        await page.waitForSelector(profile("personal"), { visible: true });
        assert.ok((await page.$eval(profile("personal"), n => n.innerText)).includes(labels.fbSessionValid));
        await click(profile("personal") + " .dropdown-toggle");
        await click(profile("personal") + " .dropdown-item.text-danger");
        await click(".swal2-confirm");
        await page.waitForSelector(profile("personal"), { hidden: true });
        await context.close();
      }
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
