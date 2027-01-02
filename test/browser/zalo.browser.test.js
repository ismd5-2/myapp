"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const { randomBytes } = require("node:crypto");
const createApp = require("../../app");

const User = require("../../models/User");
const { id, hash } = require("../../services/zaloBot/common");
const { realtime, auth } = require("../../services");
const { sessionCookies } = require("../helpers/core-client");
const approve = require("../helpers/admin-action");
const uri = process.env.MONGO_URI || "";
for (const channel of ["zalo", "telegram"]) {
  const { Bot, Target, Delivery, Control } =
    channel === "zalo" ? require("../../models/Zalo") : require("../../models/TelegramBot");
  test(
    channel + " dashboard fits phone and desktop in Vietnamese and English, with no token readback",
    {
      timeout: 110000,
      skip: !/^mongodb:\/\/127\.0\.0\.1:\d+\/app_ci(?:\?directConnection=true)?$/.test(uri) && "requires local app_ci"
    },
    async () => {
      await mongoose.connect(uri, { dbName: "app_ci_zalo_ui_" + randomBytes(8).toString("hex") });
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
          await Control.updateOne({ _id: "mcp" }, { $set: { media: lang === "vi" } }, { upsert: true });
          const context = await browser.createBrowserContext();
          const user = await User.create({
            name: "Zalo Admin",
            username: "zalo_browser_" + lang,
            email: "zalo_" + lang + "@example.invalid",
            passwordHash: "unused",
            permissions: {
              admin: [
                channel + ".read",
                channel + ".write",
                channel + ".groups.send",
                channel + ".messages.read",
                channel + ".private.reply",
                channel + ".groups.manage",
                channel + ".audit.read",
                channel + ".bots.manage",
                "secrets.write",
                "mcp.write"
              ]
            },
            settings: { loginAlerts: false }
          });
          const { token, sessionId } = await auth.createSession(user, {
            ip: "127.0.0.1",
            get: () => "Zalo browser fixture"
          });
          const bot = id();
          await Bot.create({
            _id: bot,
            name: "Example bot",
            mcp: true,
            owner: user._id,
            account: hash(bot),
            token: "never-visible",
            origin: base,
            groups: true,
            active: true,
            verified: true,
            daily: 30,
            limit: 3000,
            groupRate: 3,
            language: lang,
            actions: []
          });
          await Target.create({
            _id: id(),
            bot,
            owner: user._id,
            kind: "GROUP",
            alias: "Test group",
            state: "active",
            revision: id(),
            topics: []
          });
          await context.setCookie(...(await sessionCookies(base, token)), { name: "lang", value: lang, url: base });
          // Exercise the same recipient and MCP operations with Off and with a recent approval.
          if (lang === "vi") {
            await require("../../models/AuthSession").updateOne(
              { _id: sessionId },
              {
                $set: {
                  adminReauthRequired: false,
                  adminActionAt: null,
                  credentialVerifiedAt: null,
                  reauthenticatedAt: null
                }
              }
            );
          } else await approve(token);
          const page = await context.newPage();
          await page.setViewport({ width: 384, height: 832, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
          page.setDefaultTimeout(16000);
          await page.setBypassServiceWorker(true);
          await page.setRequestInterception(true);
          const sendUrl = base + "/api/admin/core/" + channel + "/send";
          page.on("request", req => {
            if (req.url() === sendUrl && req.method() === "POST")
              return void req.respond({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({ success: true, data: { state: "queued" } })
              });
            if (!req.url().startsWith(base + "/") && !/^(data|blob):/.test(req.url())) return void req.abort();
            void req.continue();
          });
          page.on("pageerror", err => errors.push(err.message));
          await page.goto(base + "/admin?tab=core&coreTab=" + channel, { waitUntil: "domcontentloaded" });
          await page.waitForSelector("[data-" + channel + "-action=overview]", { visible: true }).catch(async e => {
            const detail = await page.evaluate(() => ({
              path: location.pathname,
              view: document.querySelector("[data-admin-root]")?.dataset.adminGrants,
              active: document.body.innerText.slice(-330)
            }));
            throw new Error(JSON.stringify({ detail, errors }), { cause: e });
          });
          const label = require("../../locales")(lang)[channel];
          for (const width of [384, 320, 360, 390, 1280]) {
            const mobile = width < 768;
            await page.setViewport({
              width,
              height: 832,
              isMobile: mobile,
              hasTouch: mobile,
              deviceScaleFactor: mobile ? 2 : 1
            });
            await page.waitForSelector("[data-" + channel + "=console] select.select2-hidden-accessible");
            for (const key of ["overview", "config", "recipients", "alerts", "commands", "history"]) {
              const selector = "[data-" + channel + "-action=" + key + "]";
              await page.waitForSelector(selector, { visible: true });
              assert.equal(await page.$eval(selector, n => n.textContent), label[key]);
              await page.$eval(selector, n => n.click());
              await page.waitForSelector(selector + '[aria-pressed="true"]');
              await page.waitForSelector("[data-" + channel + "=console] select.select2-hidden-accessible");
              if (key === "recipients") {
                await page.waitForSelector(".zalo-compose");
                const telegram = channel === "telegram";
                const styles = telegram ? ["b", "i", "u", "s"] : ["b", "i", "u", "s", "c_db342e", "f_20"];
                const color = await page.$eval(
                  ".zalo-compose",
                  async (form, styles) => {
                    form.closest("details").open = true;
                    const edit = form.querySelector("textarea");
                    edit.value = "🥣 Xin chào";
                    edit.dispatchEvent(new Event("input", { bubbles: true }));
                    edit.setSelectionRange(3, 6);
                    for (const code of styles) form.querySelector("[data-style=" + code + "]").click();
                    const span = form.querySelector(".zalo-bubble span");
                    const style = [
                      span.textContent,
                      span.style.color,
                      span.style.fontWeight,
                      span.style.fontSize,
                      span.style.fontStyle,
                      span.style.textDecoration
                    ];
                    const canvas = document.createElement("canvas");
                    canvas.getContext("2d").fillRect(0, 0, 100, 100);
                    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
                    const files = new DataTransfer();
                    files.items.add(new File([blob], "camera.jpg", { type: "image/jpeg" }));
                    const input = form.querySelector("input[type=file]");
                    input.files = files.files;
                    input.dispatchEvent(new Event("change"));
                    return style;
                  },
                  styles
                );
                assert.deepEqual(color, [
                  "Xin",
                  telegram ? "" : "rgb(219, 52, 46)",
                  "700",
                  telegram ? "" : "20px",
                  "italic",
                  "underline line-through"
                ]);
                if (telegram)
                  assert.equal(
                    await page.$(
                      '.zalo-compose [data-style^="c_"], .zalo-compose [data-style^="f_"], .zalo-compose option[value=markdown]'
                    ),
                    null
                  );
                await page.waitForSelector(".zalo-preview-image:not([hidden])");
                const result = await page.$eval(".zalo-compose", form => {
                  const mode = form.querySelector("[data-zalo-mode]");
                  const bubble = form.querySelector(".zalo-bubble");
                  const plain =
                    mode.value === "" &&
                    mode.disabled &&
                    !bubble.children.length &&
                    bubble.textContent === "🥣 Xin chào";
                  const rich =
                    mode.value === "rich" && !mode.disabled && bubble.querySelector("span")?.textContent === "Xin";
                  const detected = form.querySelector("img").src.startsWith("data:image/png;");
                  form.querySelector("input[type=checkbox]").click();
                  return {
                    plain,
                    rich,
                    detected,
                    restored:
                      mode.value === "rich" && !mode.disabled && bubble.querySelector("span")?.textContent === "Xin"
                  };
                });
                assert.deepEqual(result, { plain: !telegram, rich: telegram, detected: true, restored: true });
                await page.evaluate(
                  theme => (document.documentElement.dataset.bsTheme = theme),
                  width === 320 || width === 390 ? "dark" : "light"
                );
              }
              const layout = await page.$eval("[data-" + channel + "=console]", root => ({
                text: root.innerText,
                right: Math.ceil(root.getBoundingClientRect().right),
                overflow: root.scrollWidth - root.clientWidth,
                documentWidth: document.documentElement.scrollWidth,
                viewport: document.documentElement.clientWidth
              }));
              if (key === "overview") {
                assert.ok(layout.text.includes(label.active));
                assert.ok(layout.text.includes(label.linked));
                assert.ok(layout.text.includes(lang === "vi" ? label.incomingHelp : label.incomingOff));
                assert.ok(layout.text.includes(label.mediaServices));
                assert.ok(!layout.text.includes(label.notConfigured));
                assert.equal(await page.$eval("[data-" + channel + "=console] progress", n => n.max), 3000);
              }
              assert.doesNotMatch(layout.text, /(?:zalo|telegram)\.[\w_]+|never-visible/);
              assert.ok(
                layout.right <= width + 1 && layout.overflow <= 1 && layout.documentWidth <= layout.viewport + 1,
                [lang, key, width, layout.right, layout.overflow, layout.documentWidth, layout.viewport].join(" ")
              );
              if (key === "recipients" && [320, 390, 1280].includes(width)) {
                await page.$eval(
                  ".zalo-compose",
                  (form, w) => {
                    if (w === 1280) return;
                    form.querySelector("input[type=checkbox]").click();
                    if (w === 320) {
                      const text = form.querySelector("textarea");
                      text.value = "";
                      text.dispatchEvent(new Event("input", { bubbles: true }));
                    }
                  },
                  width
                );
                await page.$eval(".zalo-compose [data-" + channel + "-action=send]", button => button.click());
                await page.waitForSelector(".swal2-popup .swal2-confirm", { visible: true });
                assert.equal(
                  await page.$eval(".swal2-html-container", node => node.textContent),
                  width === 1280 ? label.splitAsk : label.sendAsk
                );
                const posted = page.waitForRequest(r => r.url() === sendUrl && r.method() === "POST");
                await page.$eval(".swal2-confirm", button => button.click());
                const body = JSON.parse((await posted).postData());
                assert.equal(body.media.format, "png");
                assert.equal(body.text, width === 320 ? undefined : "🥣 Xin chào");
                assert.equal(body.separate, width === 1280 ? true : undefined);
                assert.deepEqual(
                  body.text_styles,
                  channel === "telegram" && width !== 320
                    ? [{ start: 3, len: 3, st: ["b", "i", "s", "u"] }]
                    : width === 1280
                      ? [{ start: 3, len: 3, st: ["b", "c_db342e", "f_20", "i", "s", "u"] }]
                      : undefined
                );
                await page.waitForSelector(".zalo-compose .zalo-preview[hidden]");
              }
            }
            if (width === 390) {
              await page.$eval("[data-" + channel + "-action=recipients]", n => n.click());
              const pinButton = "[data-" + channel + "-action=PRIVATE]";
              await page.waitForSelector(pinButton, { visible: true });
              await page.$eval(pinButton, button => {
                button.closest("section").querySelector("input").value = "Example recipient";
                button.click();
              });
              await page.waitForSelector("[data-" + channel + "-action=copy]", { visible: true });
              assert.equal(await page.$(".recent-auth-dialog"), null);
            }
          }
          await page.goto(base + "/admin?tab=core&coreTab=mcp", { waitUntil: "domcontentloaded" });
          await page.waitForSelector("[data-mcp-action=new]", { visible: true });
          await page.$eval("[data-mcp-action=new]", n => n.click());
          await page.waitForSelector("#mcp-" + channel + "_group_send");
          await page.$eval("#mcp-" + channel + "_group_send", n => n.click());
          const groups = await page.$eval("#mcp-name", el =>
            [...el.form.querySelectorAll("input[type=checkbox]")]
              .filter(n => n.offsetWidth > 0 && n.closest("label")?.innerText.includes("Test group"))
              .map(n => n.checked)
          );
          assert.deepEqual(groups, [false]);
          await page.$eval("#mcp-name", el =>
            [...el.form.querySelectorAll("input[type=checkbox]")]
              .find(n => n.offsetWidth > 0 && n.closest("label")?.innerText.includes("Test group"))
              .click()
          );
          await page.type("#mcp-name", "Example client");
          await page.type("#mcp-redirectUri", base + "/callback");
          await page.$eval("[data-mcp-action=register]", n => n.click());
          await page.waitForSelector("[data-mcp-client]");
          const client = await require("../../models/Mcp").Client.findOne({ owner: user._id }).lean();
          assert.equal(client.tool, channel + "_group_send");
          assert.equal(client[channel].groups[0].automatic, false);
          assert.equal(client[channel].groups[0].alias, "Test group");
          assert.equal(client[channel].groups[0].policy.readIncoming, false);
          for (const width of [320, 360, 390, 1280]) {
            await page.setViewport({ width, height: 880, isMobile: width < 768, hasTouch: width < 768 });
            await page.waitForSelector("[data-" + channel + "-action=" + channel + "Access]", { visible: true });
            if (!(await page.$("[data-" + channel + "-tab]")))
              await page.$eval("[data-" + channel + "-action=" + channel + "Access]", n => n.click());
            for (const tab of ["groupChat", "privateChat", "events"]) {
              const selector = "[data-" + channel + "-tab=" + tab + "]";
              assert.ok(
                await page.$(selector),
                JSON.stringify([
                  lang,
                  width,
                  tab,
                  errors,
                  await page.evaluate(
                    key => [...document.querySelectorAll("[data-" + key + "-tab]")].map(n => n.innerText),
                    channel
                  )
                ])
              );
              await page.$eval(selector, n => n.click());
              if (tab === "privateChat") {
                const pane = "#mcp-" + channel + "-pane-privateChat";
                const field = k => pane + " [data-" + channel + "-field=" + k + "]";
                const toggle = field("enableNotice");
                const notice = field("privateNotice");
                assert.equal(await page.$eval(toggle, n => n.checked), false);
                if (await page.$eval(toggle, n => n.disabled)) await page.$eval(field("allowReply"), n => n.click());
                await page.$eval(toggle, n => n.click());
                assert.deepEqual(await page.$eval(notice, n => [n.disabled, n.maxLength, n.required]), [
                  false,
                  500,
                  true
                ]);
                await page.$eval(notice, n => (n.value = "Hello /ai off"));
                await page.$eval(toggle, n => n.click());
                assert.ok(await page.$eval(notice, n => n.disabled));
              }
              if (tab === "events") {
                await page.waitForSelector("[data-" + channel + "-action=saveUrl]", { visible: true });
                const field = "[data-" + channel + "-field=waitTimeout]";
                const save = "[data-" + channel + "-action=saveWait]";
                assert.equal(await page.$eval(save, n => n.textContent), label.saveWait);
                if (width === 320) {
                  assert.equal(await page.$eval(field, n => n.value), "");
                  assert.deepEqual(await page.$eval(field, n => [n.min, n.max, n.placeholder]), ["2", "300", "25"]);
                  await page.type(field, "301");
                  assert.ok(await page.$eval(save, n => n.disabled));
                  await page.$eval(field, n => (n.value = ""));
                  await page.type(field, "300");
                  const saved = page.waitForResponse(
                    r => r.url().endsWith("/" + channel + "-policy") && r.request().method() === "POST"
                  );
                  await page.$eval(save, n => n.click());
                  assert.equal((await saved).status(), 200);
                  await page.waitForFunction(s => document.querySelector(s)?.disabled, {}, save);
                  await page.$eval("#mcp-" + channel + "-pane-events [data-" + channel + "-action=refresh]", n =>
                    n.click()
                  );
                  await page.waitForFunction(s => document.querySelector(s)?.value === "300", {}, field);
                  const updated = await require("../../models/Mcp").Client.findById(client._id).lean();
                  assert.equal(updated.generation, client.generation);
                  assert.equal(updated.waitTimeoutSeconds, 300);
                }
              }
              const layout = await page.$eval("#mcp-" + channel + "-pane-" + tab, n => {
                for (const d of n.querySelectorAll("details")) d.open = true;
                return {
                  text: n.innerText,
                  overflow: n.scrollWidth - n.clientWidth,
                  doc: document.documentElement.scrollWidth - document.documentElement.clientWidth
                };
              });
              assert.doesNotMatch(layout.text, /(?:zalo|telegram)\.[\w_]+|never-visible/);
              assert.ok(
                layout.overflow <= 1 && layout.doc <= 1,
                [lang, tab, width, layout.overflow, layout.doc].join(" ")
              );
            }
          }
          await page.$eval("[data-" + channel + "-tab=groupChat]", n => n.click());
          await page.type("#mcp-" + channel + "-pane-groupChat [data-" + channel + "-field=sample]", "Chào bạn");
          await page.$eval("#mcp-" + channel + "-pane-groupChat [data-" + channel + "-action=tryDraft]", n =>
            n.click()
          );
          await page.waitForFunction(
            (value, key) =>
              document.querySelector("#mcp-" + key + "-pane-groupChat [role=status]").textContent.includes(value),
            {},
            label.decision_review,
            channel
          );
          assert.equal(await Delivery.countDocuments({ owner: user._id }), 0);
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
}
