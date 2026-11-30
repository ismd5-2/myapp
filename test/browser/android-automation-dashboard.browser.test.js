"use strict";
const { sessionCookies } = require("../helpers/core-client");
const { modalEditorInteractions } = require("../helpers/modal-editors");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const puppeteer = require("puppeteer-core");
const createApp = require("../../app");
const services = require("../../services");
const Config = require("../../models/Config");
const User = require("../../models/User");
const Script = require("../../models/AndroidAutomationScript");
const Device = require("../../models/AndroidDevice");
const Package = require("../../models/AndroidAutomationPackage");
const Batch = require("../../models/AndroidAutomationBatch");
const Run = require("../../models/AndroidAutomationRun");
const Lease = require("../../models/AndroidAutomationLease");
const { until } = require("../helpers/core-client");
const locales = {
  vi: require("../../locales/vi.json").android_automation,
  en: require("../../locales/en.json").android_automation
};

async function agentClient(base, token) {
  const ws = new WebSocket(base.replace(/^http/, "ws") + "/socket.io/?EIO=4&transport=websocket");
  const calls = [];
  let unknown = false;
  const send = (event, data) => ws.send("42/android-agent," + JSON.stringify([event, data]));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("agent handshake timeout")), 5000);
    ws.addEventListener("message", event => {
      const packet = String(event.data);
      if (packet.startsWith("0")) ws.send("40/android-agent," + JSON.stringify({ token }));
      else if (packet.startsWith("40/android-agent,")) {
        send("ready", { model: "S3 transport fixture", androidSdk: 35 });
        clearTimeout(timer);
        resolve();
      } else if (packet === "2") ws.send("3");
      else if (packet.startsWith("42/android-agent,")) {
        const [name, cmd] = JSON.parse(packet.slice("42/android-agent,".length));
        if (name !== "command") return;
        calls.push(cmd);
        send("result", {
          requestId: cmd.requestId,
          ok: !unknown,
          unknown,
          ...(cmd.name === "inspect" && !unknown
            ? {
                data: {
                  snapshotId: crypto.randomUUID(),
                  timestampMs: Date.now(),
                  elements: [
                    { id: "e1", text: "S3 private text", bounds: [0, 0, 10, 10], enabled: true, clickable: true }
                  ]
                }
              }
            : {})
        });
      }
    });
    ws.addEventListener("error", reject, { once: true });
  });
  return {
    ws,
    calls,
    setUnknown(value) {
      unknown = value;
    }
  };
}

test(
  "S3 real Admin browser: import, validation, CAS revisions, enable/run, cancel, privacy and responsive grants",
  { timeout: 300000 },
  async () => {
    if (process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci")
      throw new Error("requires disposable app_ci MongoDB");
    await mongoose.connect(process.env.MONGO_URI, { dbName: "app_ci_s3_browser" });
    await mongoose.connection.dropDatabase();
    let browser, server, agent;
    const upload = "/tmp/s3-browser-" + crypto.randomUUID() + ".js";
    try {
      server = createApp().listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      await Config.create([
        {
          key: "table_presentation",
          type: "object",
          value: {
            tables: {
              "admin.android-automation-scripts": { mode: "scroll", batchSize: 10 },
              "admin.android-automation-runs": { mode: "scroll", batchSize: 10 }
            }
          }
        },
        { key: "setup_completed", value: true, type: "boolean" },
        { key: "analytics_enabled", value: false, type: "boolean" },
        { key: "single_login_session", value: false, type: "boolean" },
        { key: "site_url", value: base, type: "string" }
      ]);
      await services.config.load();
      services.realtime.init(server);
      const owner = await User.create({
        name: "S3 Browser",
        username: "s3browser",
        email: "s3browser@example.invalid",
        passwordHash: "unused",
        role: "admin",
        settings: { loginAlerts: false }
      });
      const session = await services.auth.createSession(owner, { get: () => "s3-browser", ip: "127.0.0.1" });
      const verified = await services.auth.verifySession(session.token);
      const secret = crypto.randomBytes(32).toString("hex");
      const device = await Device.create({
        name: "S3 fixture",
        tokenHash: crypto.createHash("sha256").update(secret).digest("hex"),
        createdBy: owner._id
      });
      agent = await agentClient(base, String(device._id) + "." + secret);
      await until(async () => !!(await Device.findById(device._id).lean()).connectionId);
      for (let i = 0; i < 23; i++) {
        const workflow = {
          formatVersion: 1,
          id: "seed_" + String(i).padStart(3, "0"),
          title: i === 0 ? "<img src=x onerror=alert(1)>" : "Seed " + i,
          scopes: ["ui.read"],
          steps: [{ type: "sleep", ms: 0 }]
        };
        await Script.create({
          _id: workflow.id,
          title: workflow.title,
          revision: 1,
          scopes: workflow.scopes,
          enabled: false,
          createdBy: owner._id,
          updatedBy: owner._id,
          versions: [{ number: 1, digest: "a".repeat(64), workflow, author: owner._id, createdAt: new Date() }]
        });
      }
      await Run.insertMany(
        Array.from({ length: 24 }, () => ({
          _id: crypto.randomUUID(),
          scriptId: "seed_000",
          revision: 1,
          device: device._id,
          actor: owner._id,
          session: String(verified.sessionId),
          state: "succeeded",
          expiresAt: new Date(Date.now() + 86400000)
        }))
      );
      browser = await puppeteer.launch({
        executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
        headless: true,
        args: ["--no-sandbox", "--disable-dev-shm-usage"]
      });
      const errors = [];
      const open = async (lang, width, credential = session.token, theme = "light") => {
        require("../../middleware/rateLimit").reset();
        const context = await browser.createBrowserContext();
        const page = modalEditorInteractions(await context.newPage());
        page.once("close", () => {
          void context.close().catch(() => {});
        });
        page.on("pageerror", e => errors.push(e.message));
        await page.setViewport({ width, height: 844 });
        await page.evaluateOnNewDocument(mode => localStorage.setItem("data-bs-theme", mode), theme);
        await page.setCookie(
          ...(await sessionCookies(base, credential)),
          { name: "lang", value: lang, url: base },
          { name: "theme", value: theme, url: base }
        );
        await page.goto(base + "/admin?tab=automation", { waitUntil: "domcontentloaded" });
        await page.waitForSelector("[data-automation-manager]");
        await page.waitForFunction(() => document.querySelector("[data-automation-list] tr"));
        return page;
      };
      for (const lang of ["vi", "en"])
        for (const width of [390, 1280])
          for (const theme of ["light", "dark"]) {
            const page = await open(lang, width, session.token, theme);
            await page.waitForSelector("[data-automation-batches]");
            assert(
              !(await page.$eval("[data-automation-batches]", el => el.textContent.includes("android_automation.")))
            );
            assert.equal(await page.$eval("html", el => el.getAttribute("data-bs-theme")), theme);
            if (process.env.S3_SCREENSHOT_DIR) {
              fs.mkdirSync(process.env.S3_SCREENSHOT_DIR, { recursive: true });
              await page.screenshot({
                path: process.env.S3_SCREENSHOT_DIR + "/" + lang + "-" + width + "-" + theme + ".png",
                fullPage: true
              });
            }
            assert(
              await page.$eval(
                "[data-automation-manager]",
                (el, label) => el.textContent.includes(label),
                locales[lang].title
              )
            );
            assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth + 1), "mobile overflow");
            assert.equal(await page.$eval('[data-automation-action="run"]', el => el.disabled), true);
            assert.equal(await page.$("img[src=x]"), null, "script title must be text");
            await page.close();
          }
      // S6 actual package library controls, publish confirmation/cancel and disabled clone.
      {
        const page = await open("vi", 390);
        await page.waitForSelector("[data-automation-packages]");
        // Scroll clear of the fixed mobile bottom navigation before a real pointer click.
        await page.$eval("[data-automation-list] tr:first-child button", element =>
          element.scrollIntoView({ block: "center" })
        );
        await page.locator("[data-automation-list] tr:first-child button").click();
        await page.waitForFunction(() => !document.querySelector('[data-automation-action="export"]').disabled);
        await page.locator("[data-package-publish]").click();
        await page.waitForSelector(".swal2-confirm");
        await page.click(".swal2-cancel");
        await page.waitForSelector(".swal2-container", { hidden: true });
        assert.equal(await Package.countDocuments(), 0);
        await page.locator("[data-package-publish]").click();
        await page.waitForSelector(".swal2-confirm");
        await page.click(".swal2-confirm");
        await page.waitForFunction(() => document.querySelector("[data-package-rows] tr[data-package-id]"));
        assert.equal(await Package.countDocuments(), 1);
        const row = await Package.findOne().lean();
        assert.equal(row.versions[0].number, 1);
        assert(!(await page.$eval("[data-automation-packages]", el => el.textContent.includes("android_automation."))));
        await page.close();
      }
      // S4 exercises actual visual forms, including an omitted else branch and pending edits.
      {
        const visualPage = await open("vi", 390);
        const workflow = {
          formatVersion: 1,
          id: "visual_browser",
          title: "Visual browser",
          scopes: ["ui.read", "ui.control"],
          steps: [
            {
              type: "ifText",
              selector: { text: "Ready" },
              operator: "equals",
              value: "Ready",
              then: [{ type: "sleep", ms: 1 }]
            }
          ]
        };
        const setSource = value =>
          visualPage.$eval(
            "[data-automation-source]",
            (el, text) => {
              el.value = text;
              el.dispatchEvent(new Event("input", { bubbles: true }));
            },
            value
          );
        const readSource = () => visualPage.$eval("[data-automation-source]", el => JSON.parse(el.value));
        await setSource(JSON.stringify(workflow));
        await visualPage.locator('[data-visual-branch="else"] [data-visual-add]').click();
        assert.equal((await readSource()).steps[0].else.length, 1);
        await visualPage.$eval('[data-visual-step="ifText"]', el => {
          const nested = [...el.querySelectorAll('[data-visual-step="sleep"]')].at(-1);
          nested.querySelector('[data-visual-action="visual_remove"]').click();
        });
        assert.equal((await readSource()).steps[0].else.length, 0);
        await visualPage.select('[data-visual-branch="root"] select', "readText");
        await visualPage.locator('[data-visual-branch="root"] [data-visual-add]').click();
        await visualPage.select('[data-visual-branch="root"] select', "readText");
        await visualPage.locator('[data-visual-branch="root"] [data-visual-add]').click();
        const outputs = (await readSource()).steps.filter(step => step.type === "readText").map(step => step.output);
        assert.equal(new Set(outputs).size, 2);
        await visualPage.$eval('[data-visual-step="readText"] textarea', el => {
          el.value = "{ broken";
          el.dispatchEvent(new Event("input", { bubbles: true }));
        });
        assert.equal(await visualPage.$eval("[data-automation-source]", el => el.disabled), true);
        assert.equal(await visualPage.$eval('[data-automation-action="save"]', el => el.disabled), true);
        await (await visualPage.$('[data-visual-step="readText"] [data-visual-reset]')).click();
        assert.equal(await visualPage.$eval("[data-automation-source]", el => el.disabled), false);
        let delayed;
        const intercepted = new Promise(resolve => {
          delayed = resolve;
        });
        await visualPage.setRequestInterception(true);
        visualPage.on("request", req => {
          if (req.url().includes("/android-automation/validate")) delayed(req);
          else req.continue().catch(() => {});
        });
        await visualPage.locator('[data-automation-action="validate"]').click();
        const pending = await intercepted;
        assert.equal(await visualPage.$eval('[data-visual-step="readText"] textarea', el => el.disabled), true);
        assert.equal(await visualPage.$eval('[data-visual-step="readText"]', el => el.draggable), false);
        await pending.continue();
        await visualPage.waitForFunction(() => !document.querySelector('[data-automation-action="validate"]').disabled);
        await setSource('{"steps":[null]}');
        assert.equal((await visualPage.$$("[data-visual-step]")).length, 0);
        await visualPage.close();
      }
      const page = await open("vi", 1280);
      const click = key => page.locator('[data-automation-action="' + key + '"]').click();
      const dialog = async accept => {
        await page.locator(accept ? ".swal2-confirm" : ".swal2-cancel").click();
        await page.waitForSelector(".swal2-container", { hidden: true });
      };
      const source = value =>
        page.$eval(
          "[data-automation-source]",
          (el, value) => {
            el.value = value;
            el.dispatchEvent(new Event("input", { bubbles: true }));
          },
          value
        );
      const waitIdle = () =>
        page.waitForFunction(() => !document.querySelector('[data-automation-action="save"]').disabled);
      await click("new_script");
      await source("{ invalid");
      await click("validate");
      await waitIdle();
      assert.equal(await Script.countDocuments({ _id: "browser_demo" }), 0);
      const metadata = { formatVersion: 1, id: "browser_demo", title: "Browser Demo", scopes: ["ui.read"] };
      fs.writeFileSync(
        upload,
        "// @automation " +
          JSON.stringify(metadata) +
          '\napi.command("ui.inspect"); api.sleep(1); api.command("ui.inspect");'
      );
      await page.$eval("[data-automation-source]", el => {
        el.value = "";
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.$eval('[data-automation-action="new_script"]', el => el.click());
      await page.waitForSelector(".swal2-cancel");
      await dialog(true);
      await waitIdle();
      const beforeImport = await page.$eval("[data-automation-source]", el => el.value);
      const importInput = '[data-automation-manager] input[type="file"][accept$=".aapkg"]';
      const importAction = '[data-automation-action="import_file"]';
      await (await page.waitForSelector(importInput)).uploadFile(upload);
      assert.equal(await page.$eval("[data-automation-source]", el => el.value), beforeImport);
      assert.equal(await Script.countDocuments({ _id: "browser_demo" }), 0, "selection must not save a script");
      await page.waitForSelector(importAction, { visible: true });
      await page.$eval(importAction, button => button.click());
      await page.waitForFunction(() =>
        document.querySelector("[data-automation-source]").value.includes("@automation")
      );
      await click("validate");
      await waitIdle();
      await click("save");
      await until(async () => !!(await Script.exists({ _id: "browser_demo", revision: 1 })));
      await waitIdle();
      assert.equal((await Script.findById("browser_demo").lean()).enabled, false);
      const exportedResponse = page.waitForResponse(
        r => r.url().includes("/browser_demo/export") && r.status() === 200
      );
      await click("export");
      assert((await (await exportedResponse).json()).data.source.includes("api.command"));
      await waitIdle();
      await page.select("[data-automation-device]", String(device._id));
      await click("enable_disable");
      await page.waitForSelector(".swal2-cancel");
      await dialog(false);
      await waitIdle();
      assert.equal((await Script.findById("browser_demo").lean()).enabled, false);
      await click("enable_disable");
      await page.waitForSelector(".swal2-confirm");
      await dialog(true);
      await waitIdle();
      await click("run");
      await page.waitForSelector(".swal2-cancel");
      await dialog(false);
      await waitIdle();
      assert.equal(agent.calls.length, 0);
      await click("run");
      await page.waitForSelector(".swal2-confirm");
      await dialog(true);
      await page.waitForFunction(() =>
        document.querySelector("[data-automation-results]").textContent.includes('"completed"')
      );
      await waitIdle();
      assert.deepEqual(
        agent.calls.map(call => call.name),
        ["automation_begin", "inspect", "inspect", "automation_end"],
        "Admin workflow must acquire and release the on-device lock around its UI steps"
      );
      assert.equal((await Run.findOne({ scriptId: "browser_demo" }).lean()).state, "succeeded");
      assert(!(await page.$eval("[data-automation-history]", el => el.textContent)).includes("S3 private text"));
      // S7 real batch controls preserve selection and require confirmation before create/Stop.
      await page.waitForSelector("[data-batch-devices] input");
      await page.select("[data-mode]", "once");
      await page.click("[data-batch-devices] input");
      await page.locator("[data-batch-start]").click();
      await page.waitForSelector(".swal2-cancel");
      await dialog(false);
      assert.equal(await Batch.countDocuments(), 0);
      await page.locator("[data-batch-start]").click();
      await page.waitForSelector(".swal2-confirm");
      await dialog(true);
      await until(async () => (await Batch.countDocuments()) === 1);
      const batch = await Batch.findOne().lean(),
        batchRow = '[data-batch-id="' + batch._id + '"]';
      await page.waitForSelector(batchRow);
      assert.equal(batch.continuous, false);
      assert.equal(String(batch.jobs[0].deviceId), String(device._id));
      await page.locator(batchRow + " .dropdown-toggle").click();
      await page.locator(batchRow + " .dropdown-item:not(.text-danger)").click();
      await page.waitForSelector("[data-batch-details] tr");
      await page.locator(batchRow + " .dropdown-toggle").click();
      await page.locator(batchRow + " .dropdown-item.text-danger").click();
      await page.waitForSelector(".swal2-cancel");
      await dialog(false);
      assert.equal((await Batch.findById(batch._id).lean()).cancelled, false);
      await page.locator(batchRow + " .dropdown-toggle").click();
      await page.locator(batchRow + " .dropdown-item.text-danger").click();
      await page.waitForSelector(".swal2-confirm");
      await dialog(true);
      await until(async () => (await Batch.findById(batch._id).lean()).cancelled);
      // Updating creates a disabled revision; historical preview restores through a new revision.
      const current = await Script.findById("browser_demo").lean();
      await page.select("[data-automation-format]", "json");
      await source(JSON.stringify({ ...current.versions[0].workflow, title: "Revision 2" }));
      await click("save");
      await until(async () => !!(await Script.exists({ _id: "browser_demo", revision: 2 })));
      await waitIdle();
      assert.equal((await Script.findById("browser_demo").lean()).enabled, false);
      await click("versions");
      await page.waitForSelector(".swal2-input");
      await page.$eval(".swal2-input", el => {
        el.value = "1";
      });
      await dialog(true);
      await page.waitForFunction(() =>
        document.querySelector("[data-automation-source]").value.includes("Browser Demo")
      );
      await waitIdle();
      assert.equal(await page.$eval('[data-automation-action="run"]', el => el.disabled), true);
      await click("save");
      await until(async () => !!(await Script.exists({ _id: "browser_demo", revision: 3 })));
      await waitIdle();
      assert.equal((await Script.findById("browser_demo").lean()).versions.at(-1).workflow.title, "Browser Demo");
      // Bring each real table into view: package/trigger sections extend the document below it.
      for (let i = 0; i < 12; i++) {
        for (const selector of ["[data-automation-list]", "[data-automation-history]"]) {
          await page.$eval(selector, el => {
            el.scrollIntoView({ block: "end" });
            const scroller = el.closest(".table-responsive");
            scroller.scrollTop = scroller.scrollHeight;
            scroller.dispatchEvent(new Event("scroll"));
            window.dispatchEvent(new Event("scroll"));
          });
          await new Promise(resolve => setTimeout(resolve, 150));
        }
      }
      assert((await page.$$("[data-automation-list] tr")).length >= 24);
      assert((await page.$$("[data-automation-history] tr")).length >= 25);
      // S5 management uses the real authenticated Admin UI and starts disabled.
      await page.select("[data-trigger-type]", "interval");
      await page.locator("[data-trigger-create]").click();
      await page.waitForSelector(".swal2-confirm");
      await dialog(true);
      await page.waitForFunction(() => document.querySelector("[data-trigger-rows] tr"));
      const Trigger = require("../../models/AndroidAutomationTrigger");
      const trigger = await Trigger.findOne({ createdBy: owner._id }).lean();
      assert.equal(trigger.enabled, false);
      assert.equal(trigger.scriptRevision, 3);
      const triggerRow = '[data-trigger-id="' + trigger._id + '"]';
      await page.locator(triggerRow + " .dropdown-toggle").click();
      await page.$eval(
        triggerRow,
        (el, label) => [...el.querySelectorAll(".dropdown-item")].find(button => button.textContent === label).click(),
        locales.vi.trigger_edit_interval
      );
      await page.waitForSelector(".swal2-input");
      await page.$eval(".swal2-input", el => {
        el.value = "2";
      });
      await dialog(true);
      await until(async () => !!(await Trigger.exists({ _id: trigger._id, intervalMs: 7200000, enabled: false })));
      await page.locator(triggerRow + " .dropdown-toggle").click();
      await page.locator(triggerRow + " .dropdown-item.text-danger").click();
      await page.waitForSelector(".swal2-cancel");
      await dialog(false);
      assert(await Trigger.exists({ _id: trigger._id }));
      await page.locator(triggerRow + " .dropdown-toggle").click();
      await page.locator(triggerRow + " .dropdown-item.text-danger").click();
      await page.waitForSelector(".swal2-confirm");
      await dialog(true);
      await until(async () => !(await Trigger.exists({ _id: trigger._id })));
      // Unknown results are shown without blindly retrying the command.
      await click("enable_disable");
      await page.waitForSelector(".swal2-confirm");
      await dialog(true);
      await waitIdle();
      agent.setUnknown(true);
      const before = agent.calls.length;
      await click("run");
      await page.waitForSelector(".swal2-confirm");
      await dialog(true);
      await page.waitForFunction(
        label => document.querySelector("[data-automation-results]").textContent === label,
        {},
        locales.vi.unknown_outcome
      );
      await waitIdle();
      assert.equal(agent.calls.length, before + 1);
      assert(await Run.exists({ scriptId: "browser_demo", state: "unknown" }));
      assert.equal(await page.evaluate(() => Object.keys(localStorage).some(k => /automation|script/i.test(k))), false);
      assert.equal(await page.evaluate(() => App.socket.listeners("android:automation-catalog").length), 1);
      await page.locator('[data-admin-subtab="android"]').click();
      await page.waitForFunction(() => !document.querySelector("[data-automation-manager]"));
      assert.equal(await page.evaluate(() => App.socket.listeners("android:automation-catalog").length), 0);
      await page.close();
      const reader = await User.create({
        name: "S3 Reader",
        username: "s3reader",
        email: "s3reader@example.invalid",
        passwordHash: "unused",
        role: "moderator",
        permissions: { admin: ["android.read"] },
        settings: { loginAlerts: false }
      });
      const readerToken = (await services.auth.createSession(reader, { get: () => "s3-reader", ip: "127.0.0.1" }))
        .token;
      const readPage = await open("en", 390, readerToken);
      for (const key of ["save", "enable_disable", "run", "validate"])
        assert.equal(await readPage.$eval('[data-automation-action="' + key + '"]', el => el.disabled), true);
      await readPage.waitForSelector('[data-table-id="admin.android-automation-runs"] [role="status"]');
      assert.equal((await readPage.$$("[data-automation-history] tr td:nth-child(2)")).length, 0);
      assert.equal(await readPage.$eval("[data-trigger-create]", el => el.disabled), true);
      assert.equal(await readPage.$eval("[data-batch-start]", el => el.disabled), true);
      await readPage.close();
      assert.deepEqual(errors, []);
    } finally {
      fs.rmSync(upload, { force: true });
      agent?.ws.close();
      await browser?.close();
      services.realtime.close();
      await require("../../services/realtimeCluster").stop();
      await services.cache.stop();
      if (server?.listening) await new Promise(resolve => server.close(resolve));
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
);
