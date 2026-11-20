/** Isolated Metronic composers: no production session, provider or recipient. */
const fs = require("node:fs");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");

async function main() {
  const browser = await puppeteer.launch({
    executablePath: "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    for (const lang of ["vi", "en"]) {
      for (const width of [390, 1280]) {
        const page = await browser.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.setViewport({ width, height: 900 });
        await page.setContent(
          "<style>" +
            fs.readFileSync("public/default/css/style.bundle.css", "utf8") +
            '</style><main class="container-fluid p-5"><div id="panel"></div></main>'
        );
        await page.evaluate(
          dictionary => {
            const node = (tag, text = "", cls = "") => {
              const element = document.createElement(tag);
              element.className = cls;
              element.textContent = text;
              return element;
            };
            const button = (label, action, cls) => {
              const element = node("button", label, cls);
              element.type = "button";
              element.addEventListener("click", action);
              return element;
            };
            const input = (value = "", type = "text") => {
              const element = node("input", "", "form-control");
              element.type = type;
              if (type === "checkbox") element.checked = value === true;
              else element.value = value;
              return element;
            };
            const select = (values, current) => {
              const element = node("select", "", "form-select");
              for (const value of values) {
                const option = node("option", value);
                option.value = value;
                element.append(option);
              }
              element.value = current;
              return element;
            };
            const panel = document.querySelector("#panel");
            window.calls = [];
            window.notices = [];
            window.confirmChoice = true;
            window.failSend = false;
            window.renderLoginMethodsSettings = () => {};
            window.App = {
              t: (key, vars = {}) => {
                const text = key.split(".").reduce((value, part) => value?.[part], dictionary);
                if (typeof text !== "string") throw new Error("Missing translation: " + key);
                return text.replace(/{{\s*([^}\s]+)\s*}}/g, (_, name) => String(vars[name] ?? ""));
              },
              toast: (message, error) => window.notices.push({ message, error }),
              confirm: async () => window.confirmChoice,
              loadModal: async (_, __, body) => window.calls.push({ url: "preview", body })
            };
            const request = async (url, options = {}) => {
              window.calls.push({ url, ...options });
              if (url.startsWith("/api/admin/users"))
                return {
                  items: [
                    { _id: "a".repeat(24), name: '<img src=x onerror="window.xss=true">', email: "fixture@example.com" }
                  ]
                };
              if (url === "/api/system/languages")
                return [
                  { code: "vi", name: "Tiếng Việt" },
                  { code: "en", name: "English" }
                ];
              if (url === "/api/admin/site-settings" && !options.method)
                return {
                  appName: "Test",
                  announcement: { enabled: true, title: "Existing", content: "Existing body" }
                };
              if (url === "/api/admin/notifications" && window.failSend) throw new Error("Fixture error");
              return {};
            };
            window.AdminModuleRegistry = {
              define: (_, factory) => {
                const words = new Proxy({}, { get: (_, key) => String(key) });
                window.module = factory({
                  App: window.App,
                  vi: true,
                  words,
                  root: panel,
                  panel,
                  node,
                  button,
                  input,
                  select,
                  field: (form, label, control) => form.append(node("label", label), control),
                  request,
                  note: window.App.toast,
                  heading: title => panel.append(node("h2", title)),
                  hasGrant: () => false,
                  loadScript: async () => {}
                });
              }
            };
          },
          JSON.parse(fs.readFileSync("locales/" + lang + ".json", "utf8"))
        );
        await page.addScriptTag({ path: "admin-assets/js/admin/website.js" });
        await page.evaluate(() => window.module.views.notifications());
        await page.evaluate(() => {
          const form = document.querySelector("[data-notification-composer]");
          const selects = form.querySelectorAll("select");
          selects[0].value = "a".repeat(24);
          const inputs = form.querySelectorAll('input[type="text"]');
          inputs[1].value = '<img src=x onerror="window.xss=true">';
          form.querySelector("textarea").value = "First line\nSecond line";
          for (const control of form.querySelectorAll("input, textarea")) control.dispatchEvent(new Event("input"));
        });
        assert.equal(await page.evaluate(() => window.xss), undefined);
        assert.equal(await page.$("[data-notification-preview] img"), null);
        assert(await page.$eval("[data-notification-preview]", node => node.textContent.includes("First line")));
        assert(await page.$eval("[data-character-count]", node => !node.textContent.includes("{{")));
        await page.evaluate(() => {
          window.confirmChoice = false;
          document
            .querySelector("[data-notification-composer]")
            .dispatchEvent(new Event("submit", { cancelable: true }));
        });
        await page.waitForFunction(
          () => !document.querySelector('[data-notification-composer] button[type="submit"]').disabled
        );
        assert.equal(
          await page.evaluate(() => window.calls.filter(call => call.url === "/api/admin/notifications").length),
          0
        );
        await page.evaluate(() => {
          window.confirmChoice = true;
          window.failSend = true;
          document
            .querySelector("[data-notification-composer]")
            .dispatchEvent(new Event("submit", { cancelable: true }));
        });
        await page.waitForFunction(() => window.notices.some(item => item.error));
        assert.equal(
          await page.$eval("[data-notification-composer] textarea", node => node.value),
          "First line\nSecond line"
        );
        await page.evaluate(() => {
          window.failSend = false;
          const form = document.querySelector("[data-notification-composer]");
          form.dispatchEvent(new Event("submit", { cancelable: true }));
          form.dispatchEvent(new Event("submit", { cancelable: true }));
        });
        await page.waitForFunction(() => document.querySelector("[data-notification-composer] textarea").value === "");
        const sends = await page.evaluate(() => window.calls.filter(call => call.url === "/api/admin/notifications"));
        assert.equal(sends.length, 2); // One deliberate failed attempt plus one successful attempt.
        assert.equal(sends[1].body.category, "system");
        assert.equal(sends[1].body.userId, "a".repeat(24));
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await page.evaluate(() => window.module.views.site());
        await page.click('[data-site-settings-tab="announcement"]');
        await page.evaluate(() => {
          const pane = document.querySelector('[data-site-settings-pane="announcement"]');
          const textarea = pane.querySelector("textarea");
          textarea.value = "Changed <script>window.xss=true</script>";
          textarea.dispatchEvent(new Event("input"));
          const checks = pane.querySelectorAll('input[type="checkbox"]');
          checks[1].checked = true;
          pane.querySelector("form").dispatchEvent(new Event("submit", { cancelable: true }));
          pane.querySelector("form").dispatchEvent(new Event("submit", { cancelable: true }));
        });
        await page.waitForFunction(() => !document.querySelector('[data-site-settings-save="announcement"]').disabled);
        const saves = await page.evaluate(() =>
          window.calls.filter(call => call.url === "/api/admin/site-settings" && call.method === "PUT")
        );
        assert.equal(saves.length, 1);
        assert.equal(saves[0].body.announcementReshow, true);
        assert.equal(
          await page
            .$eval('[data-site-settings-pane="announcement"] input[type="checkbox"]:disabled', () => true)
            .catch(() => false),
          false
        );
        assert.equal(await page.evaluate(() => window.xss), undefined);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        assert.deepEqual(errors, []);
        await page.close();
      }
    }
    console.log(
      "Notification composers: vi/en 390/1280, safe preview, counters, cancel/error/duplicate send, announcement reshow PASS"
    );
  } finally {
    await browser.close();
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
