const { sessionCookies } = require("../helpers/core-client");
const test = require("node:test");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const mongoose = require("mongoose");
const bcrypt = require("bcrypt");
const createApp = require("../../app");
const User = require("../../models/User");
const auth = require("../../services/auth");
const layout = require("../../services/siteLayout");
const realtime = require("../../services/realtime");

test("browser studio drafts, dialog cancellation, visual edits and delegated access", { timeout: 120000 }, async t => {
  const uri = process.env.MONGO_URI || "";
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:27017\/app_ci$/);
  await mongoose.connect(uri, { dbName: "app_ci_studio_browser" });
  await mongoose.connection.dropDatabase();
  const previousUrl = process.env.APP_URL;
  const server = createApp().listen(0, "127.0.0.1");
  realtime.init(server);
  let browser;
  try {
    await new Promise(resolve => server.once("listening", resolve));
    // Use the address the fixture actually bound, including on IPv6-first hosts.
    const base = "http://127.0.0.1:" + server.address().port;
    process.env.APP_URL = base;
    globalThis.configs = Object.freeze({
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false,
      site_url: base,
      site_language: "vi"
    });
    const passwordHash = await bcrypt.hash("studio-browser-password", 8);
    const owner = await User.create({
      name: "Owner",
      username: "studio_owner",
      email: "owner@example.invalid",
      passwordHash,
      role: "admin",
      settings: { loginAlerts: false }
    });
    const viewer = await User.create({
      name: "Viewer",
      username: "studio_viewer",
      email: "viewer@example.invalid",
      passwordHash,
      permissions: { login: true, admin: ["layout.read"] },
      settings: { loginAlerts: false }
    });
    const context = { get: () => "Browser test", ip: "127.0.0.1" };
    const session = await auth.createSession(owner, context);
    const viewerSession = await auth.createSession(viewer, context);
    let state = await layout.get();
    state = await layout.mutate(
      {
        revision: state.revision,
        draft: {
          ...state.draft,
          css: "",
          js: "",
          homepage: {
            enabled: true,
            mode: "full",
            html: '<section><h1 id="visual-heading">Original heading</h1></section>'
          }
        }
      },
      owner._id,
      "save"
    );
    browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    await page.setCookie(...(await sessionCookies(base, session.token)), { name: "lang", value: "vi", url: base });
    await page.setRequestInterception(true);
    const mutations = [],
      failures = [],
      errors = [],
      consoleErrors = [];
    page.on("request", request => {
      if (!request.url().startsWith(base + "/")) return request.abort();
      if (request.url().includes("/api/admin/") && request.method() !== "GET") mutations.push(request.url());
      request.continue();
    });
    page.on("response", response => {
      if (response.url().includes("/api/admin/") && response.status() >= 400)
        failures.push([response.status(), response.url()]);
    });
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      if (["error", "warn"].includes(message.type())) consoleErrors.push(message.text());
    });
    const clickSelector = async selector => {
      // Result toasts pause their timer on hover; leave them before waiting for a clear hit target.
      await page.mouse.move(0, 0);
      await page.waitForSelector(selector, { visible: true });
      await page.$eval(selector, element => element.scrollIntoView({ block: "center" }));
      // Reacquire nodes after renders; wait for Popper and any overlapping toast.
      try {
        await page
          .locator(selector)
          .filter(element => {
            const rect = element.getBoundingClientRect();
            return (
              !element.closest("[inert]") &&
              element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
            );
          })
          .click();
      } catch (error) {
        t.diagnostic(
          JSON.stringify({
            selector,
            target: await page.$eval(selector, element => {
              const rect = element.getBoundingClientRect();
              const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
              return {
                rect: rect.toJSON(),
                inert: !!element.closest("[inert]"),
                hit: hit?.outerHTML.slice(0, 500),
                active: document.activeElement?.outerHTML.slice(0, 500)
              };
            })
          })
        );
        throw error;
      }
    };
    const click = text =>
      clickSelector(
        `xpath///*[@data-appearance-studio]//*[self::button or self::a][normalize-space(.)=${JSON.stringify(text)}]`
      );
    async function openPanel(side) {
      const toggle = "[data-studio-open=" + side + "]";
      if (await page.$eval(toggle, el => el.getClientRects().length)) {
        await clickSelector(toggle);
        await page.waitForSelector("[data-studio-panel=" + side + "].drawer-on");
        return true;
      }
      return false;
    }
    async function choosePage(label) {
      const narrow = await openPanel("start");
      await click(label);
      if (narrow) await page.waitForFunction(() => !document.querySelector("[data-studio-panel].drawer-on"));
    }
    async function menuAction(label, text) {
      await click(label);
      const toggle = await page.$(
        `xpath///*[@data-appearance-studio]//button[@data-bs-toggle="dropdown"][normalize-space(.)=${JSON.stringify(label)}]`
      );
      try {
        await page.waitForFunction(button => button.getAttribute("aria-expanded") === "true", {}, toggle);
        // Exercise Bootstrap keyboard navigation without scrolling a moving Popper menu.
        const labels = await toggle.evaluate(button =>
          [...button.parentElement.querySelectorAll(".dropdown-item:not(.disabled)")].map(item =>
            item.textContent.trim()
          )
        );
        const index = labels.indexOf(text);
        assert.notEqual(index, -1, `Missing menu action: ${text}`);
        for (let i = 0; i <= index; i++) await page.keyboard.press("ArrowDown");
        await page.waitForFunction(text => document.activeElement?.textContent.trim() === text, {}, text);
        await page.keyboard.press("Enter");
      } finally {
        await toggle.dispose();
      }
    }
    const draftAction = text => menuAction("Thao tác bản nháp", text);
    const editorAction = text => menuAction("Công cụ chỉnh sửa", text);
    async function ready() {
      await page.waitForSelector("[data-studio-source]");
      await page.waitForFunction(() => !document.querySelector("[data-appearance-studio]").inert);
    }
    const reviewAction = async key => {
      const selector = '[data-review-action="' + key + '"]';
      await page.waitForFunction(
        selector => {
          const item = document.querySelector(selector);
          return item && !item.disabled && item.offsetHeight > 0;
        },
        {},
        selector
      );
      await page.$eval(selector, el => el.click());
    };
    const step = async number => {
      await page.waitForSelector('[data-studio-review][data-review-step="' + number + '"]');
    };
    await t.test(
      "save keeps public assets unchanged, and cancelling at each review step sends no mutation",
      async () => {
        await page.goto(base + "/admin?tab=layout&editor=css", { waitUntil: "domcontentloaded" });
        await ready();
        const original = await (await fetch(base + "/custom/custom.css")).text();
        await page.$eval("[data-studio-source]", source => {
          source.value = "body { --browser-studio: saved; }";
          source.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const saved = page.waitForResponse(response => response.url().endsWith("/layout/save"));
        await draftAction("Lưu nháp");
        assert.equal((await saved).status(), 200);
        await ready();
        assert.equal(await (await fetch(base + "/custom/custom.css")).text(), original);
        const count = mutations.length;
        for (const target of [1, 2, 3]) {
          await click("Xuất bản");
          await step(1);
          for (let i = 1; i < target; i++) {
            await reviewAction("next");
            await step(i + 1);
          }
          await reviewAction("cancel");
          await ready();
          assert.equal(mutations.length, count);
        }
        await page.$eval("[data-studio-source]", source => {
          source.value = "body { --browser-studio: published; }";
          source.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await click("Xuất bản");
        await reviewAction("next");
        await step(2);
        assert.equal(await page.$eval('[data-review-action="next"]', el => el.disabled), true);
        await reviewAction("cancel");
        await ready();
        assert.equal(mutations.length, count);
        await click("Xuất bản");
        await reviewAction("next");
        await step(2);
        await reviewAction("save");
        await reviewAction("next");
        await step(3);
        const reviewed = (await layout.get()).revision;
        assert.equal(mutations.length, count + 1);
        await page.$eval("[data-review-note]", el => (el.value = "Browser publication"));
        const published = page.waitForResponse(response => response.url().endsWith("/layout/publish"));
        await reviewAction("publish");
        const publicationResponse = await published;
        if (publicationResponse.status() !== 200)
          t.diagnostic(JSON.stringify({ code: (await layout.get()).draft, errors }));
        assert.equal(publicationResponse.status(), 200);
        await ready();
        assert.match(await (await fetch(base + "/custom/custom.css")).text(), /--browser-studio: published/);
        assert.deepEqual(JSON.parse(publicationResponse.request().postData()), {
          revision: reviewed,
          note: "Browser publication"
        });
        assert.match(await page.$eval("[data-studio-version]", row => row.textContent), /Browser publication/);
        const unchanged = await layout.get();
        await page.$eval(
          "[data-studio-version] .dropdown-toggle, [data-studio-version] [data-bs-toggle=dropdown]",
          el => el.click()
        );
        await page.evaluate(() =>
          [...document.querySelectorAll("[data-studio-version] button, [data-studio-version] a")]
            .find(el => el.textContent.trim() === App.t("studio_pro.history_preview"))
            .click()
        );
        await page.waitForSelector("iframe[data-history-preview]");
        await ready();
        assert.deepEqual((await layout.get()).draft, unchanged.draft);
        assert.equal((await layout.get()).revision, unchanged.revision);
      }
    );
    await t.test("visual editing uses a script-free sandbox and saves clean HTML", async () => {
      // Reproduce the pointer remaining over feedback after a publish dialog closes.
      await page.locator(".app-toast-host .app-toast:last-child").hover();
      await choosePage("Trang chủ");
      await editorAction("Chỉnh sửa trực quan");
      await page.waitForFunction(() =>
        document
          .querySelector('iframe[title="Xem trước giao diện"]')
          ?.contentDocument?.querySelector("#appearance-preview-content[contenteditable=true]")
      );
      assert.equal(
        await page.$eval('iframe[title="Xem trước giao diện"]', frame => frame.getAttribute("sandbox")),
        "allow-same-origin"
      );
      await page.$eval('iframe[title="Xem trước giao diện"]', frame => {
        const root = frame.contentDocument.querySelector("#appearance-preview-content");
        root.querySelector("h1").textContent = "Visually updated heading";
        root.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const saved = page.waitForResponse(response => response.url().endsWith("/layout/save"));
      await draftAction("Lưu nháp");
      assert.equal((await saved).status(), 200);
      await ready();
      const latest = await layout.get();
      assert.match(latest.draft.homepage.html, /Visually updated heading/);
      assert.doesNotMatch(latest.draft.homepage.html, /draggable=|contenteditable=/);
      const shortcutSaved = page.waitForResponse(response => response.url().endsWith("/layout/save"));
      await page.keyboard.down("Control");
      await page.keyboard.press("s");
      await page.keyboard.up("Control");
      assert.equal((await shortcutSaved).status(), 200);
      await ready();
    });
    await t.test("Canvas and Code insert blocks into the active document as single history steps", async () => {
      const action = async key => {
        await page.$eval('[data-studio-action="' + key + '"]', el => el.click());
        await ready();
      };
      const read = () => page.$eval("[data-studio-source]", el => el.value);
      await action("library");
      const before = await read();
      await action("block_cta");
      const inserted = await read();
      assert.match(inserted, /{{siteName}}/);
      assert.equal(
        await page.$eval("[data-studio-primary-preview]", frame =>
          frame.contentDocument.querySelector("#appearance-preview-content").textContent.includes("{{siteName}}")
        ),
        true
      );
      await action("undo");
      assert.equal(await read(), before);
      await action("redo");
      assert.equal(await read(), inserted);
      await page.$eval('[data-studio-mode="canvas"]', el => el.click());
      await page.waitForFunction(
        () =>
          document
            .querySelector("[data-studio-primary-preview]")
            .contentDocument?.querySelector("#appearance-preview-content")?.isContentEditable
      );
      await page.$eval("#studio-main-panel", panel =>
        [...panel.querySelectorAll(".dropdown-item")]
          .find(el => el.textContent.trim() === App.t("studio_pro.block_footer"))
          .click()
      );
      await ready();
      const saved = page.waitForResponse(r => r.url().endsWith("/layout/save"));
      await draftAction("Lưu nháp");
      assert.equal((await saved).status(), 200);
      await ready();
      const html = (await layout.get()).draft.homepage.html;
      assert.match(html, /Visually updated heading/);
      assert.match(html, /{{siteDescription}}/);
      assert.match(html, /<footer[^>]*>.*{{year}}/);
      assert.doesNotMatch(html, /draggable=|contenteditable=|data-q-studio-selected-/);
      await page.reload({ waitUntil: "domcontentloaded" });
      await ready();
      assert.equal(await read(), html);
      await action("library");
      await page.$eval("[data-studio-source]", el => {
        el.value = "<div>replace</div>";
        el.setSelectionRange(5, 12);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await action("block_cta");
      assert.match(await read(), /^<div><section.*{{siteName}}.*<\/section><\/div>$/);
      await action("undo");
      assert.equal(await read(), "<div>replace</div>");
      await action("redo");
      assert.doesNotMatch(await read(), /replace/);
    });
    await t.test("The website catalog filters and inserts without switching safe HTML to full HTML", async () => {
      await ready();
      const result = await page.evaluate(async () => {
        const full = document.querySelector("[data-studio-full]");
        if (full.checked) full.click();
        document.querySelector('[data-studio-action="library"]').click();
        const box = document.querySelector("[data-website-blocks]");
        const search = box.querySelector("input[type=search]");
        search.value = App.t("studio_pro.block_grid");
        search.dispatchEvent(new Event("input"));
        const found = [...box.querySelectorAll("[data-block-key]")]
          .filter(el => !el.hidden)
          .map(el => el.dataset.blockKey);
        search.value = "";
        search.dispatchEvent(new Event("input"));
        box.querySelector('[data-block-category="layout"]').click();
        const filtered = box.querySelector("[data-block-key=faq]").hidden;
        box.querySelector('[data-block-category="all"]').click();
        const item = box.querySelector("[data-block-key=grid]");
        item.querySelector("[data-block-field=columns]").value = "4";
        item.querySelector("[data-block-field=title]").value = "Studio grid";
        item.querySelector('[data-studio-action="block_grid"]').click();
        return { found, filtered };
      });
      await ready();
      assert.deepEqual(result, { found: ["grid"], filtered: true });
      assert.equal(await page.$eval("[data-studio-full]", el => el.checked), false);
      const source = await page.$eval("[data-studio-source]", el => el.value);
      assert.match(source, /Studio grid/);
      assert.equal((source.match(/col-md-3/g) || []).length, 4);
      page.once("dialog", dialog => dialog.accept());
      await page.reload({ waitUntil: "domcontentloaded" });
      await ready();
    });
    await t.test("JavaScript preview runs in an opaque sandbox and cannot access the admin page", async () => {
      await choosePage("JavaScript");
      await page.$eval("[data-studio-source]", source => {
        source.value = `
          window.studioPreviewRan = true;
          try { parent.document; window.studioParentDenied = false; }
          catch { window.studioParentDenied = true; }
        `;
        source.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const scriptToggle =
        'xpath///*[@data-appearance-studio]//label[normalize-space(.)="Chạy JavaScript trong xem trước"]/input';
      const close = await openPanel("end");
      await clickSelector(scriptToggle);
      if (close) await page.keyboard.press("Escape");
      assert.equal(await page.$eval(scriptToggle, input => input.checked), true);
      const previewed = page.waitForResponse(response => response.url().endsWith("/layout/preview"));
      await editorAction("Xem trước");
      const { data } = await (await previewed).json();
      assert.match(data.draft.js, /studioPreviewRan/);
      assert.equal(JSON.parse((await previewed).request().postData()).runScripts, true);
      assert.equal(
        await page.$eval('iframe[title="Xem trước giao diện"]', frame => frame.getAttribute("sandbox")),
        "allow-scripts"
      );
      const previewFrame = await page.waitForFrame(frame => frame.url() === base + data.url);
      try {
        await previewFrame.waitForFunction(() => window.studioPreviewRan === true);
      } catch (error) {
        t.diagnostic(
          JSON.stringify({
            consoleErrors,
            errors,
            data,
            preview: await previewFrame.content(),
            frameUrl: previewFrame.url()
          })
        );
        throw error;
      }
      assert.equal(await previewFrame.evaluate(() => window.studioParentDenied), true);
      assert.equal(await page.$eval('iframe[title="Xem trước giao diện"]', frame => frame.contentDocument), null);
      const saved = page.waitForResponse(response => response.url().endsWith("/layout/save"));
      await draftAction("Lưu nháp");
      assert.equal((await saved).status(), 200);
      await ready();
    });
    await t.test("autosave preserves changes during a slow save and stops on conflict", async () => {
      await page.goto(base + "/admin?tab=layout&editor=css", { waitUntil: "domcontentloaded" });
      await ready();
      await page.evaluate(() => {
        const request = App.request;
        window.studioSaves = [];
        App.request = async (url, options) => {
          if (!url.endsWith("/layout/save")) return request(url, options);
          window.studioSaves.push(options.body.draft.css);
          if (window.studioSaves.length === 3) throw Object.assign(new Error("Offline"), { status: 503 });
          if (window.studioSaves.length === 5) throw Object.assign(new Error("Conflict"), { status: 409 });
          const result = await request(url, options);
          if (window.studioSaves.length === 1) await new Promise(resolve => (window.releaseSave = resolve));
          return result;
        };
        document.querySelector("[data-studio-autosave]").click();
      });
      const type = value =>
        page.$eval(
          "[data-studio-source]",
          (el, text) => {
            el.value = text;
            el.dispatchEvent(new Event("input", { bubbles: true }));
          },
          value
        );
      const shortcut = async () => {
        await page.keyboard.down("Control");
        await page.keyboard.press("s");
        await page.keyboard.up("Control");
      };
      const writes = () => page.evaluate(() => window.studioSaves);
      await type("/* A */");
      await shortcut();
      await page.waitForFunction(() => !!window.releaseSave);
      await type("/* B */");
      await type("/* C */");
      await new Promise(resolve => setTimeout(resolve, 1450));
      assert.deepEqual(await writes(), ["/* A */"]);
      await page.evaluate(() => window.releaseSave());
      await ready();
      assert.deepEqual(await writes(), ["/* A */", "/* C */"]);
      assert.equal((await layout.get()).draft.css, "/* C */");
      await type("/* retry */");
      await page.waitForSelector("[data-studio-retry]", { visible: true });
      await page.$eval("[data-studio-retry]", button => button.click());
      await ready();
      assert.equal((await layout.get()).draft.css, "/* retry */");
      await type("/* conflict */");
      await shortcut();
      await ready();
      await type("/* local */");
      await new Promise(resolve => setTimeout(resolve, 1450));
      assert.equal((await writes()).length, 5);
      assert.ok(await page.$("[data-studio-conflict] [data-conflict-action=download]"));
      assert.equal(await page.$eval("[data-studio-autosave]", el => el.disabled), true);
      assert.equal(await page.$eval("[data-studio-source]", el => el.value), "/* local */");
      assert.equal((await layout.get()).draft.css, "/* retry */");
      page.once("dialog", dialog => dialog.accept());
      await page.reload({ waitUntil: "domcontentloaded" });
      await ready();
    });
    await t.test("Monaco keeps one active website model, formats selections and releases read-only diffs", async () => {
      const code = slot =>
        page.waitForSelector('[data-studio-monaco="' + slot + '"] .monaco-editor', { visible: true });
      const tab = async slot => {
        await page.$eval("#studio-tab-" + slot, el => el.click());
        await ready();
        await code(slot);
      };
      await code("css");
      const text = "/* Tiếng Việt 🌐 */\n.a{color:red}\n/* còn nguyên */";
      await page.evaluate(value => {
        const [ed] = monaco.editor.getEditors();
        ed.setValue(value);
        ed.setSelection(new monaco.Range(2, 1, 2, 14));
      }, text);
      await editorAction("Định dạng");
      await page.waitForFunction(() => document.querySelector("[data-studio-source]").value.includes("color: red;"));
      const current = await page.evaluate(() => monaco.editor.getModels()[0].getValue());
      assert.match(current, /^\/\* Tiếng Việt 🌐 \*\/\n\.a \{[\s\S]+\}\n\/\* còn nguyên \*\/$/);
      await page.$eval('[data-studio-action="compare_published"]', el => el.click());
      await page.$eval('[data-studio-diff="css"]', el => (el.open = true));
      await page.waitForSelector('[data-studio-action="line_diff"]');
      await page.$eval('[data-studio-action="line_diff"]', el => el.click());
      await page.waitForFunction(() => monaco.editor.getDiffEditors().length === 1);
      assert.equal(
        await page.evaluate(() => {
          const d = monaco.editor.getDiffEditors()[0];
          return (
            [d.getOriginalEditor(), d.getModifiedEditor()].every(e =>
              e.getOption(monaco.editor.EditorOption.readOnly)
            ) && d.getModel().modified.getValue() === document.querySelector("[data-studio-source]").value
          );
        }),
        true
      );
      await page.$eval("[data-studio-comparison]", el => (el.open = false));
      await page.waitForFunction(() => monaco.editor.getModels().length === 1);
      await tab("js");
      await page.evaluate(() => monaco.editor.getEditors()[0].setValue("const ok = 1;\nconst = ;"));
      await page.waitForFunction(() => monaco.editor.getModelMarkers({}).some(m => m.startLineNumber === 2));
      await tab("head");
      assert.equal(await page.evaluate(() => monaco.editor.getModels()[0].getLanguageId()), "html");
      await tab("css");
      assert.deepEqual(await page.evaluate(() => monaco.editor.getModels().map(m => m.getValue())), [current]);
      await page.evaluate(() => monaco.editor.getEditors()[0].setValue("ế".repeat(100000)));
      await page.waitForSelector("[data-studio-source]", { visible: true });
      assert.equal(await page.$eval("[data-studio-source]", el => el.value), "ế".repeat(100000));
      assert.equal(await page.evaluate(() => monaco.editor.getModels().length), 0);
      page.once("dialog", dialog => dialog.accept());
      await page.goto(base + "/admin?tab=layout&studioMonaco=classic", { waitUntil: "domcontentloaded" });
      await ready();
      assert.equal(await page.evaluate(() => !!window.monaco), false);
    });
    await t.test("a second real session must resolve concurrent edits and cannot publish by merging", async () => {
      const collaborator = await User.create({
        name: "Second Editor",
        username: "studio_collaborator",
        email: "collaborator@example.invalid",
        passwordHash,
        role: "admin",
        settings: { loginAlerts: false }
      });
      const other = await auth.createSession(collaborator, context);
      const alternate = await browser.createBrowserContext();
      try {
        await alternate.setCookie(...(await sessionCookies(base, other.token)));
        const peer = await alternate.newPage();
        await peer.goto(base + "/admin?tab=layout&editor=css", { waitUntil: "domcontentloaded" });
        await peer.waitForSelector("[data-studio-source]");
        await page.goto(base + "/admin?tab=layout&editor=css", { waitUntil: "domcontentloaded" });
        await ready();
        await page.waitForFunction(() => window.App.socket?.connected === true);
        const original = await layout.get();
        const write = (p, value) =>
          p.$eval(
            "[data-studio-source]",
            (el, code) => {
              el.value = code;
              el.dispatchEvent(new Event("input", { bubbles: true }));
            },
            value
          );
        const savePeer = async value => {
          await write(peer, value);
          const saved = peer.waitForResponse(r => r.url().endsWith("/layout/save"));
          await peer.$eval('[data-studio-command="save"]', el => el.click());
          assert.equal((await saved).status(), 200);
          await peer.waitForFunction(() => !document.querySelector("[data-appearance-studio]").inert);
        };
        const resolve = async () => {
          await page.waitForSelector('[data-studio-conflict] [data-conflict-action="review"]', { visible: true });
          await page.$eval('[data-conflict-action="review"]', el => el.click());
          await page.waitForSelector('[data-merge-field="css"]');
          assert.equal(await page.$eval('[data-merge-action="save"]', btn => btn.disabled), true);
          await page.$eval('[data-merge-field="css"] input[value="local"]', radio => radio.click());
        };
        await write(page, "/* personal */");
        await savePeer("/* other */");
        await resolve();
        await savePeer("/* third revision */");
        await page.waitForSelector("[data-merge-stale]", { visible: true });
        assert.equal(await page.$eval('[data-merge-action="save"]', btn => btn.disabled), true);
        await page.$eval('[data-merge-action="cancel"]', btn => btn.click());
        await ready();
        await resolve();
        const saved = page.waitForResponse(r => r.url().endsWith("/layout/save"));
        const preview = page.waitForResponse(r => r.url().endsWith("/layout/preview"));
        await page.$eval('[data-merge-action="save"]', btn => btn.click());
        assert.equal((await saved).status(), 200);
        assert.equal((await preview).status(), 200);
        await ready();
        const result = await layout.get();
        assert.equal(result.draft.css, "/* personal */");
        assert.deepEqual(result.published, original.published);
        assert.equal(result.revision, original.revision + 3);
        assert.ok(await page.$('[data-conflict-action="personal"]'));
      } finally {
        await alternate.close();
      }
    });

    await t.test(
      "Only a confirmed page switches to blocks and direct source edits archive its previous tree",
      async () => {
        const before = await layout.get();
        const html = "<p>{{pageTitle}} ♫</p>";
        before.draft.pages.push({ slug: "chosen", enabled: true, mode: "safe", title: "Chosen", html });
        await layout.mutate({ revision: before.revision, draft: before.draft }, owner._id, "save");
        await page.goto(base + "/admin?tab=layout&editor=page:chosen&studioMonaco=classic", {
          waitUntil: "domcontentloaded"
        });
        await ready();
        const act = async (key, confirm) => {
          await page.$eval('[data-tree-action="' + key + '"]', el => el.click());
          const selector = confirm ? ".swal2-confirm" : ".swal2-cancel";
          await page.waitForSelector(selector, { visible: true });
          await page.$eval(selector, el => el.click());
          await page.waitForSelector(".swal2-container", { hidden: true });
          await ready();
        };
        const save = async () => {
          const saved = page.waitForResponse(r => r.url().endsWith("/layout/save"));
          await page.keyboard.down("Control");
          await page.keyboard.press("s");
          await page.keyboard.up("Control");
          assert.equal((await saved).status(), 200);
          await ready();
        };
        await act("tree_convert", false);
        assert.ok(await page.$('[data-studio-tree="legacy"]'));
        await act("tree_convert", true);
        assert.equal(await page.$eval("[data-studio-source]", el => el.readOnly), true);
        await save();
        await page.reload({ waitUntil: "domcontentloaded" });
        await ready();
        assert.ok(await page.$('[data-studio-tree="active"]'));
        await act("tree_archive", true);
        assert.equal(await page.$eval("[data-studio-source]", el => el.readOnly), false);
        await page.$eval("[data-studio-source]", el => {
          el.value = "<p>Manual</p>";
          el.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await save();
        const saved = await layout.get(),
          chosen = saved.draft.pages.find(p => p.slug === "chosen");
        assert.equal(chosen.html, "<p>Manual</p>");
        assert.equal(chosen.builder.state, "archived");
        assert.equal(chosen.builder.original, html);
        await act("tree_resume", true);
        await save();
        assert.equal((await layout.get()).draft.pages.find(p => p.slug === "chosen").html, html);
        assert.deepEqual((await layout.get()).published, before.published);
      }
    );

    await t.test("Canvas drag, touch, keyboard, responsive options and history survive reload", async () => {
      const { tree } = require("../../admin-assets/js/studio-blocks");
      const builder = tree.fromHtml("<p>Content</p>", "copy");
      builder.roots.unshift(tree.node("grid", "grid"), tree.node("flex", "flex"));
      const before = await layout.get();
      before.draft.pages.push({
        slug: "canvas",
        enabled: true,
        mode: "safe",
        title: "Canvas",
        builder,
        html: tree.render(builder)
      });
      await layout.mutate({ revision: before.revision, draft: before.draft }, owner._id, "save");
      const editor = await browser.newPage();
      try {
        await editor.setViewport({ width: 1280, height: 980, hasTouch: true });
        editor.setDefaultTimeout(15000);
        editor.on("pageerror", e => errors.push(e.message));
        await editor.goto(base + "/admin?tab=layout&editor=page:canvas&studioMonaco=classic", {
          waitUntil: "domcontentloaded"
        });
        const canvas = "[data-builder-canvas]";
        const choose = id => '[data-builder-select="' + id + '"]';
        const click = selector => editor.$eval(selector, el => el.click());
        const command = key => click('[data-builder-command="' + key + '"]');
        const inside = async (child, parent) =>
          editor
            .$eval(
              choose(child),
              el =>
                el
                  .closest("section")
                  .parentElement.closest("section.studio-structure-block")
                  ?.querySelector("[data-builder-row]").dataset.builderRow || "root"
            )
            .then(id => assert.equal(id, parent));
        const drag = async (from, to, touch) => {
          await editor.$eval(canvas, el => el.scrollIntoView({ block: "center", behavior: "instant" }));
          const center = selector =>
            editor.$eval(selector, el => {
              const r = el.getBoundingClientRect();
              return [Math.floor(r.left + r.width / 2), Math.floor(r.top + r.height / 2)];
            });
          const start = await center('[data-builder-drag="' + from + '"]'),
            end = await center(choose(to));
          if (touch) {
            await editor.touchscreen.touchStart(...start);
            await editor.touchscreen.touchMove(...end);
            await editor.touchscreen.touchEnd();
          } else {
            await editor.mouse.move(...start);
            await editor.mouse.down();
            await editor.mouse.move(...end, { steps: 5 });
            await editor.mouse.up();
          }
        };
        await editor.waitForSelector(canvas);
        await drag("copy", "flex", false);
        await inside("copy", "flex");
        await editor.focus(choose("copy"));
        await editor.keyboard.down("Alt");
        await editor.keyboard.press("ArrowLeft");
        await inside("copy", "root");
        await editor.keyboard.press("ArrowRight");
        await editor.keyboard.up("Alt");
        await inside("copy", "flex");
        await drag("flex", "grid", true);
        await inside("flex", "grid");
        const history = async key => {
          await click('[data-studio-action="' + key + '"]');
          await editor.waitForSelector(canvas);
        };
        await history("undo");
        await inside("flex", "root");
        await history("redo");
        await inside("flex", "grid");
        await click(choose("grid"));
        await command("tablet");
        await editor.select('[data-builder-field="columns"]', "3");
        await editor.select('[data-builder-field="gap"]', "2");
        await command("desktop");
        await editor.select('[data-builder-field="visibility"]', "hidden");
        await editor.type('[data-builder-field="name"]', "Sections");
        await command("lock");
        assert.equal(await editor.$eval('[data-builder-drag="copy"]', el => el.disabled), true);
        const save = editor.waitForResponse(r => r.url().endsWith("/layout/save"));
        await editor.keyboard.down("Control");
        await editor.keyboard.press("s");
        await editor.keyboard.up("Control");
        assert.equal((await save).status(), 200);
        await editor.waitForFunction(() => !document.querySelector("[data-appearance-studio]").inert);
        await editor.reload({ waitUntil: "domcontentloaded" });
        await editor.waitForSelector(canvas);
        await inside("copy", "flex");
        await inside("flex", "grid");
        const after = await layout.get(),
          result = after.draft.pages.find(p => p.slug === "canvas");
        const grid = result.builder.roots[0];
        assert.equal(grid.name, "Sections");
        assert.equal(grid.locked, true);
        assert.deepEqual(grid.responsive, { tablet: { columns: 3, gap: 2 }, desktop: { hidden: true } });
        assert.equal(result.html, tree.render(result.builder));
        assert.deepEqual(after.published, before.published);
      } finally {
        await editor.close();
      }
    });
    await t.test("delegated readers open the studio without forbidden requests or writable controls", async () => {
      await page.setCookie(...(await sessionCookies(base, viewerSession.token)));
      await page.goto(base + "/admin?tab=layout", { waitUntil: "domcontentloaded" });
      await ready();
      assert.equal(await page.$eval("[data-studio-source]", source => source.readOnly), true);
      const visualState = await layout.get();
      await page.$eval('[data-studio-action="device_390"]', el => el.click());
      const checked = page.waitForResponse(r => r.url().endsWith("/layout/visual-check"), { timeout: 40000 });
      await page.$eval("[data-studio-visual-check]", el => el.click());
      const response = await checked;
      assert.equal(response.status(), 200);
      const result = (await response.json()).data;
      assert.equal(result.revision, visualState.revision);
      assert.equal(result.width, 390);
      assert.ok(result.changedPixels > 0);
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll("[data-studio-visual-report] img")].filter(img => img.naturalWidth).length === 3
      );
      await page.$eval('[data-studio-action="device_768"]', el => el.click());
      assert.equal(await page.$("[data-studio-visual-report]"), null);
      assert.equal((await layout.get()).revision, visualState.revision);
      assert.equal(
        await page.evaluate(() => !!window.monaco || !!document.querySelector('script[src*="studio-monaco"]')),
        false
      );
      await page.$eval('[data-studio-action="compare_published"]', el => el.click());
      await page.$eval("[data-studio-diff]", el => (el.open = true));
      await page.waitForSelector("[data-studio-diff] pre");
      assert.equal(await page.$$eval('[data-studio-action="line_diff"]', list => list.length), 0);
      await page.$eval('[data-studio-action="library"]', el => el.click());
      assert.ok(
        await page.$eval(
          "[data-website-blocks]",
          box =>
            box.querySelectorAll("[data-block-key]").length === 13 &&
            [...box.querySelectorAll('[data-studio-action^="block_"]')].every(btn => btn.disabled)
        )
      );
      assert.equal(
        await page.$eval(
          "[data-appearance-studio]",
          studio =>
            [...studio.querySelectorAll("button")].find(button => button.textContent.trim() === "Xuất bản").disabled
        ),
        true
      );
      const count = mutations.length;
      await page.keyboard.down("Control");
      await page.keyboard.press("s");
      await page.keyboard.up("Control");
      await draftAction("Xem trước toàn trang");
      await page.waitForFunction(
        () => !!document.querySelector('iframe[title="Xem trước giao diện"]')?.getAttribute("src")
      );
      assert.equal(mutations.slice(count).filter(url => !url.endsWith("/layout/preview")).length, 0);
      assert.deepEqual(failures, []);
      assert.deepEqual(errors, []);
    });
  } finally {
    await browser?.close();
    if (previousUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = previousUrl;
    await new Promise(resolve => realtime.io.close(resolve));
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
