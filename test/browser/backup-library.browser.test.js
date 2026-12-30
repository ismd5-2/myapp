"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const puppeteer = require("puppeteer-core");

test("backup library filters, cancellation, selection limit and partial bulk results", { timeout: 60000 }, async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    const { backup_library, ui_forms } = require("../../locales")("en");
    await page.setContent(
      '<html lang="en"><body data-admin-root><main data-backup-library class="backup-center"></main></body></html>'
    );
    for (const file of [
      "public/plugins/global/plugins.bundle.css",
      "public/css/style.bundle.css",
      "admin-assets/css/admin-navigation.css",
      "admin-assets/css/backup-center.css"
    ])
      await page.addStyleTag({ path: path.resolve(__dirname, "../..", file) });
    for (const file of [
      "public/plugins/global/plugins.bundle.js",
      "public/js/ui-components.js",
      "public/js/ui-forms.js",
      "admin-assets/js/ui-admin.js",
      "admin-assets/js/admin-backup-library.js"
    ])
      await page.addScriptTag({ path: path.resolve(__dirname, "../..", file) });
    await page.evaluate(
      async dictionary => {
        const node = (tag, text = "", cls = "") => {
          const el = document.createElement(tag);
          el.textContent = text;
          el.className = cls;
          return el;
        };
        const button = (text, action, cls = "btn btn-sm btn-light") => {
          const el = node("button", text, cls);
          el.type = "button";
          el.onclick = action;
          return el;
        };
        window.state = { calls: [], writes: [], notices: [], approved: false, forced: 0, approvals: 0, auth: 0 };
        Object.assign(App, {
          t: (key, vars = {}) =>
            (key.split(".").reduce((obj, k) => obj?.[k], dictionary) || key).replace(
              /\{\{(\w+)\}\}/g,
              (_, k) => vars[k]
            ),
          confirm: async () => {
            state.approvals++;
            return state.approved;
          },
          ensureRecentAuth: async () => {
            state.auth++;
            return true;
          },
          toast: message => state.notices.push(message),
          actionMenu: items => {
            const el = node("div");
            for (const item of items) if (item.action) el.append(button(item.label, item.action, "dropdown-item"));
            return el;
          }
        });
        const ctx = {
          App,
          node,
          button,
          hasGrant: grant => !state.grants || state.grants.includes(grant),
          input(value, type) {
            const el = node("input", "", type === "checkbox" ? "" : "form-control form-control-sm");
            el.type = type || "text";
            if (type !== "checkbox") el.value = value;
            return el;
          },
          field(parent, title, control) {
            const label = node("label", "", "d-block mb-3");
            label.append(node("span", title, "form-label"));
            label.append(control);
            parent.append(label);
            return control;
          }
        };
        const summary = {
          local: { count: 55, bytes: 1024, unknown: 1 },
          disk: { percent: 70, used: 700, free: 300 },
          history: [],
          stores: { local: "local", r2: "remote" },
          policies: { local: { daily: 7, weekly: 2, monthly: 1, enabled: false } }
        };
        const items = Array.from({ length: 55 }, (_, i) => ({
          id: "backup-" + i,
          bytes: i ? 1048576 : null,
          pinned: i === 4,
          note: "",
          name: i ? "" : "<img src=x>" + "a".repeat(80),
          tags: ["demo"]
        }));
        const read = async (url, options) => {
          if (url.endsWith("/points")) return [];
          if (url.endsWith("/bulk")) {
            state.writes.push(options.body);
            await library.changed();
            return {
              items: [
                { id: items[0].id, ok: true },
                { id: items[1].id, ok: false, reason: "backup_library.pinned" }
              ],
              unprocessed: 1
            };
          }
          const query = Object.fromEntries(new URL(url, "https://fixture.invalid").searchParams);
          state.calls.push(query);
          if (query.q === "hold")
            await new Promise(resolve => {
              state.pending = options.signal;
              state.finish = resolve;
            });
          if (query.kind === "r2") return { store: "remote", items: [], nextCursor: "continue" };
          const offset = Number(query.cursor || 0);
          if (offset === 25 && !state.retried) {
            state.retried = true;
            throw Error("Offline");
          }
          return {
            store: "local",
            items: query.q === "hold" ? [] : items.slice(offset, offset + 25),
            nextCursor: offset < 50 ? String(offset + 25) : null
          };
        };
        App.ui.mount(document.body);
        window.mount = async () => {
          state.controller?.abort();
          const { signal } = (state.controller = new AbortController());
          window.library = await window.renderBackupLibrary({
            ctx,
            host: document.querySelector("main"),
            active: () => !signal.aborted,
            signal,
            initialStatus: "unverified",
            read,
            refresh: async () => {},
            getDashboard: async ({ force }) => {
              if (force) state.forced++;
              return summary;
            }
          });
        };
        await mount();
      },
      { backup_library, ui_forms }
    );
    const row = "[data-library-backup] input";
    const action = key =>
      page.evaluate(text => {
        const entry = [...document.querySelectorAll("button")].find(btn => btn.textContent === text);
        if (!entry) throw Error("Button not found " + text);
        entry.click();
      }, backup_library[key]);
    const checked = () => page.$$eval(row + ":checked", els => els.length);
    const updates = () => page.$eval("[data-library-updates]", el => !el.hidden);
    const reads = () => page.evaluate(() => state.calls.length);
    assert.equal(await page.evaluate(() => state.calls[0].status), "unverified");
    assert.equal(await page.$("main img"), null);
    for (const width of [320, 390, 1280]) {
      await page.setViewport({ width, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    await page.click("main .form-check input");
    assert.equal(await checked(), 25);
    await action("more");
    await page.waitForFunction(() => document.body.textContent.includes("Offline"));
    await action("retry");
    await page.waitForSelector('[data-library-backup="backup-49"]');
    assert.deepEqual(await page.evaluate(() => state.calls.slice(-2).map(x => x.cursor)), ["25", "25"]);
    assert.equal(await page.$eval("main .form-check input", el => el.indeterminate), true);
    await action("more");
    await page.waitForSelector('[data-library-backup="backup-54"]');
    await page.click("main .form-check input");
    assert.equal(await checked(), 50);
    await page.$eval('[data-library-backup="backup-54"] input', el => el.click());
    assert.equal(await checked(), 50);
    // A mixed selection is blocked before confirmation or recent auth.
    await action("archive");
    assert.deepEqual(
      await page.evaluate(() => [state.approvals, state.auth, state.writes.length, state.notices.at(-1)]),
      [0, 0, 0, backup_library.pinnedSelection]
    );
    await action("clearSelection");
    assert.equal(await checked(), 0);
    await page.$$eval(row, els => els.slice(0, 3).forEach(el => el.click()));
    const beforeBulk = await reads();
    await page.evaluate(() => library.changed());
    assert.equal(await checked(), 3);
    assert.equal(await reads(), beforeBulk);
    assert.equal(await updates(), true);
    await action("archive");
    assert.equal(await page.evaluate(() => state.writes.length), 0);
    await page.evaluate(() => (state.approved = true));
    await action("archive");
    await page.waitForFunction(
      message => document.querySelector("main").textContent.includes(message),
      {},
      backup_library.skipped
    );
    assert.deepEqual(await page.evaluate(() => state.writes.map(call => call.items.map(x => x.id))), [
      ["backup-0", "backup-1", "backup-2"]
    ]);
    assert.equal(await page.evaluate(() => state.forced), 1);
    assert.equal(await updates(), false);
    await page.evaluate(() => library.changed());
    assert.equal(await reads(), beforeBulk + 1);
    assert.equal(await page.evaluate(text => document.body.textContent.includes(text), backup_library.skipped), true);
    await action("refresh");
    await page.waitForFunction(() => !document.querySelector("main").hasAttribute("aria-busy"));
    assert.equal(await updates(), false);
    const clean = await reads();
    await page.evaluate(() => library.changed());
    assert.equal(await reads(), clean + 1);
    await action("edit");
    const note = 'main input[maxlength="500"]';
    await page.type(note, "draft");
    await page.evaluate(() => library.changed());
    assert.equal(await page.$eval(note, el => el.value), "draft");
    assert.equal(await updates(), true);
    await page.evaluate(() => library.invalidate());
    assert.equal(await page.$(note), null);
    assert.equal(await updates(), false);
    const days = 'main input[type=number][min="1"]';
    await page.$eval(days, el => {
      el.value = "12";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.evaluate(() => library.changed());
    assert.equal(await updates(), true);
    assert.equal(await page.$eval(days, el => el.value), "12");
    await page.evaluate(() => library.invalidate());
    assert.equal(await page.$eval(days, el => el.value), "7");
    await page.$eval("[name=min]", el => (el.value = "2"));
    await page.$eval("[name=max]", el => (el.value = "1"));
    await page.type("[name=search]", "hold");
    const beforeSearch = await reads();
    await page.evaluate(() => library.changed());
    assert.equal(await reads(), beforeSearch);
    assert.equal(await updates(), true);
    await page.keyboard.press("Enter");
    await page.waitForFunction(message => state.notices.includes(message), {}, backup_library.badSizes);
    await page.$eval("[name=max]", el => (el.value = "3"));
    await page.focus("[name=search]");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => state.pending);
    await page.evaluate(() => library.changed());
    assert.equal(await page.evaluate(() => state.pending.aborted), false);
    assert.equal(await page.evaluate(() => state.calls.at(-1).min), "2097152");
    await page.evaluate(() => library.filter("duplicate"));
    assert.equal(await page.evaluate(() => state.pending.aborted), true);
    await page.evaluate(() => state.finish());
    assert.equal(await page.$$eval(row, els => els.length), 25);
    assert.equal(await page.evaluate(() => state.calls.at(-1).status), "duplicate");
    await page.select("[name=store]", "r2");
    await page.waitForFunction(message => document.body.textContent.includes(message), {}, backup_library.emptyPage);
    await action("reset");
    assert.equal(await page.evaluate(() => state.calls.at(-1).kind), "r2");
    await page.evaluate(async () => {
      state.grants = ["backups.read"];
      await mount();
    });
    assert.equal(await page.$eval(row, el => el.hidden), true);
    assert.equal(await page.$("[data-library-backup] button"), null);
    await page.evaluate(async () => {
      state.grants = ["backups.write", "trash.write"];
      await mount();
    });
    assert.equal(await page.$$eval("[data-library-backup]:first-child button", buttons => buttons.length), 1);
    await page.$eval(row, el => el.click());
    assert.deepEqual(await page.$$eval(".dropdown-item", buttons => buttons.map(el => el.textContent)), [
      backup_library.upload,
      backup_library.archive
    ]);
    await page.evaluate(async () => {
      state.grants.push("backups.download");
      await mount();
    });
    assert.equal(await page.$$eval("[data-library-backup]:first-child button", buttons => buttons.length), 2);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
