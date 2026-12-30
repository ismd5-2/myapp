const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const puppeteer = require("puppeteer-core");

test(
  "Keyring review retries reads, summarizes the scope and blocks expired, cancelled or abandoned actions",
  { skip: !process.env.PASSKEY_BROWSER_BIN, timeout: 30000 },
  async () => {
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_BROWSER_BIN,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      await page.setContent("<main></main>");
      await page.addScriptTag({ path: path.resolve(__dirname, "../../admin-assets/js/keyring-center.js") });
      await page.evaluate(() => {
        const key = {
          available: true,
          versioned: true,
          activeId: "current",
          keys: [{ id: "old", mode: "decrypt-only" }]
        };
        const state = { failOnce: true, actions: [], confirm: true, expired: false };
        window.fixture = state;
        window.App = {
          t: (key, args) => (key === "nc.keyring_summary" ? args.count + " of " + args.total : key),
          formatDateTime: date => date,
          toast: () => {},
          socket: {
            on(event, listener) {
              if (event === "admin:keyring") state.changed = listener;
            },
            off(event) {
              if (event === "admin:keyring") delete state.changed;
            }
          },
          confirm: async () => state.confirm,
          ensureRecentAuth: async () => true,
          ui: {
            dataTable: () => ({
              ready: Promise.resolve(),
              reload() {},
              refresh() {},
              destroy() {}
            })
          },
          request: async (url, options) => {
            if (state.failOnce) {
              state.failOnce = false;
              throw new Error("fixture failure");
            }
            if (url.endsWith("/keyring")) return { data: { secrets: key, backup: { ...key, purpose: "backup" } } };
            state.actions.push([url.split("/").pop(), options.body]);
            if (url.endsWith("/preview"))
              return {
                data: {
                  id: "review",
                  status: "preview",
                  activeId: key.activeId,
                  host: "fixture",
                  expiresAt: new Date(Date.now() + (state.expired ? -1 : 60000)).toISOString(),
                  counts: [
                    {
                      collection: "users",
                      field: "settings.f2a.secret",
                      encrypted: 3,
                      needsRotation: 2,
                      cutoff: "internal"
                    },
                    { collection: "configs", field: "value", encrypted: 2, needsRotation: 0 }
                  ]
                }
              };
            return { data: { status: url.endsWith("/cancel") ? "cancelled" : "queued" } };
          }
        };
        state.cleanup = window.renderKeyringCenter(document.querySelector("main"), {
          has: () => true,
          alive: () => true
        });
      });
      const preview = "[data-keyring-preview]";
      const plan = "[data-keyring-plan]";
      const execute = "[data-keyring-execute]";
      assert.equal(await page.$eval(preview, button => button.disabled), true);
      await page.click("[data-keyring-refresh]");
      await page.waitForSelector(preview + ":enabled");
      await page.click(preview);
      const detail = await page.$eval(plan, panel => panel.textContent);
      assert.match(detail, /2 of 5/);
      assert.match(detail, /users.settings.f2a.secret/);
      assert.doesNotMatch(detail, /internal/);
      await page.evaluate(() => (window.fixture.confirm = false));
      await page.click(execute);
      assert.equal(await page.evaluate(() => window.fixture.actions.length), 1);
      await page.evaluate(() => (window.fixture.confirm = true));
      await page.click("[data-keyring-discard]");
      await page.waitForSelector(plan, { hidden: true });
      assert.equal(await page.$(execute), null);
      await page.evaluate(() => (window.fixture.expired = true));
      await page.click(preview);
      await page.waitForSelector(execute + ":disabled");
      await page.evaluate(() => (window.fixture.expired = false));
      await page.click(preview);
      await page.evaluate(() => {
        window.App.confirm = async () => {
          window.fixture.changed({ id: "review" });
          return true;
        };
      });
      await page.click(execute);
      await page.waitForSelector(plan, { hidden: true });
      await page.evaluate(() => {
        window.App.confirm = async () => true;
      });
      await page.click(preview);
      await page.click(execute);
      await page.waitForSelector(plan, { hidden: true });
      await page.click(preview);
      await page.evaluate(async () => {
        window.App.ensureRecentAuth = async () => {
          window.fixture.cleanup();
          return true;
        };
        await document.querySelector("[data-keyring-execute]").onclick();
      });
      assert.equal(await page.evaluate(() => "changed" in window.fixture), false);
      assert.deepEqual(await page.evaluate(() => window.fixture.actions), [
        ["preview", {}],
        ["cancel", {}],
        ["preview", {}],
        ["preview", {}],
        ["preview", {}],
        ["execute", { confirmed: true }],
        ["preview", {}]
      ]);
    } finally {
      await browser.close();
    }
  }
);
