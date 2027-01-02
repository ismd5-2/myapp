const fs = require("node:fs");
const http = require("node:http");
const assert = require("node:assert/strict");
const puppeteer = require("puppeteer-core");
const template = require("../../services/announcementTemplate");
const languages = require("../../services/languages");
const store = require("../../services/localeStore");
const catalog = require("../../services/languageCatalog");
const queue = require("../../services/jobQueue");
async function main() {
  let state = {
    version: 1,
    languages: { zh: { code: "zh", name: "中文", messages: {} }, ja: { code: "ja", name: "日本語", messages: {} } },
    keys: []
  };
  store.read = () => state;
  store.update = callback => {
    const next = structuredClone(state);
    const result = callback(next);
    state = next;
    return result;
  };
  const jobs = [];
  queue.enqueue = async (name, payload) => {
    jobs.push(payload);
    return { _id: String(jobs.length) };
  };
  globalThis.configs = { app_name: "Test Website" };
  const requests = [];
  const source =
    '<style>#notice{color:rgb(10,20,30)}</style><h3 id="notice"><%= t("site_announcement.close") %></h3><p id="client"></p><button id="action">Run</button><script>document.getElementById("client").textContent=App.t("site_announcement.hide_1_day");document.getElementById("action").onclick=()=>document.body.dataset.clicked="yes";window.parentAccess=false;try{window.parentAccess=!!parent.document.body;}catch{}</script>';
  const scripts = fs.readFileSync("public/js/scripts.js", "utf8");
  const start = scripts.indexOf("loadModal: async (type");
  const end = scripts.indexOf("\n    }\n  });", start);
  const loadModal = scripts.slice(start, end + 6).replace("loadModal: ", "");
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname === "/") {
        res.setHeader(
          "Content-Security-Policy",
          "default-src 'self';script-src 'self' 'nonce-testnonce';style-src 'self' 'unsafe-inline';frame-src 'self';object-src 'none';base-uri 'self'"
        );
        res.end(
          '<!doctype html><html><head><script nonce="testnonce">window.bootstrap={Modal:{getOrCreateInstance:element=>({show(){element.style.display="block";element.classList.add("show");},dispose(){}})}};</script><link rel="stylesheet" href="/public/default/css/style.bundle.css"></head><body><main class="container-fluid p-4"><div id="panel"></div></main><div class="app-modals"></div><script nonce="testnonce" src="/harness.js"></script></body></html>'
        );
        return;
      }
      if (url.pathname === "/harness.js") {
        res.setHeader("Content-Type", "application/javascript");
        const dictionary = JSON.stringify(require("../../locales")("en"));
        res.end(
          'window.calls=[];window.notices=[];window.handlers={};window.App={t:(key,vars={})=>String(key.split(".").reduce((v,k)=>v?.[k],' +
            dictionary +
            ')??key).replace(/{{\\s*([^}\\s]+)\\s*}}/g,(_,key)=>String(vars[key]??"")),refreshTranslations:async()=>{},confirm:async()=>true,toast:(text,error)=>notices.push({text,error}),actionMenu:(items)=>{const div=document.createElement("div");for(const item of items){if(!item.label)continue;const b=document.createElement("button");b.type="button";b.textContent=item.label;b.onclick=item.action;div.append(b);}return div;},socket:{on:(name,fn)=>handlers[name]=fn,off:(name)=>delete handlers[name]},request:async(url,options={})=>{calls.push({url,...options});const r=await fetch(url,{method:options.method||"GET",headers:{"Content-Type":"application/json"},body:options.body?JSON.stringify(options.body):undefined});const data=await r.json();if(!r.ok)throw new Error("Request failed");return {data};}};const request=App.request;App.loadModal=' +
            loadModal +
            ";"
        );
        return;
      }
      if (url.pathname.startsWith("/media/flags/")) {
        res.setHeader("Content-Type", "image/svg+xml");
        res.end(fs.readFileSync("public" + url.pathname));
        return;
      }
      if (url.pathname.startsWith("/public/") || url.pathname === "/api/admin/assets/js/language-editor.js") {
        const file =
          url.pathname === "/api/admin/assets/js/language-editor.js"
            ? "admin-assets/js/language-editor.js"
            : url.pathname.slice(1);
        res.setHeader("Content-Type", file.endsWith(".css") ? "text/css" : "application/javascript");
        res.end(fs.readFileSync(file));
        return;
      }
      let body = "";
      for await (const chunk of req) body += chunk;
      const input = body ? JSON.parse(body) : {};
      requests.push({ url: url.pathname, input });
      res.setHeader("Content-Type", "application/json");
      if (url.pathname === "/api/fragments/modal") {
        const payload = await require("../../services/fragments").modal(
          {
            body: { preview: true, format: "template", content: source, language: input.language || "en" },
            user: { role: "admin" },
            lang: "en",
            t: require("../../services/i18n").translator("en")
          },
          "site",
          "announcement"
        );
        res.end(JSON.stringify(payload));
        return;
      }
      if (url.pathname === "/fixture/translation") {
        const target = state.languages[input.code];
        let messages = target.messages;
        const parts = input.key.split(".");
        for (const part of parts.slice(0, -1)) messages = messages[part] ||= {};
        messages[parts.at(-1)] = "Automatic translation";
        target.translation = {
          ...target.translation,
          revision: (target.translation?.revision || 0) + 1,
          status: "running"
        };
        res.end("{}");
        return;
      }
      if (url.pathname === "/api/admin/languages/schema") {
        res.end(
          JSON.stringify(
            url.searchParams.has("compact") ? catalog.summary(url.searchParams.has("countries")) : languages.schema()
          )
        );
        return;
      }
      const match = url.pathname.match(
        /^\/api\/admin\/languages\/([a-zA-Z-]+)\/(catalog|draft|publish|compare|mode|import|batch)$/
      );
      if (match) {
        const [, code, action] = match;
        let result;
        if (action === "catalog") result = catalog.page(code, Object.fromEntries(url.searchParams));
        if (action === "draft")
          result = req.method === "GET" ? catalog.draft(code, "editor") : catalog.saveDraft(code, "editor", input);
        if (action === "import") result = { changes: catalog.importRows(code, input) };
        if (action === "batch") result = { count: catalog.missing(code, input.filter).length };
        if (action === "mode") result = await require("../../services/languageTranslation").changeMode(code, input);
        if (action === "publish") result = catalog.publish(code, "editor", input);
        if (action === "compare") result = input.keys.map(catalog.context(state, code).describe);
        res.end(JSON.stringify(result));
        return;
      }
      if (url.pathname === "/api/admin/languages/keys") {
        res.end(JSON.stringify(await languages.addKey(input)));
        return;
      }
      if (url.pathname === "/api/admin/languages" && req.method === "POST") {
        res.end(JSON.stringify(await languages.save(input, true)));
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    } catch (error) {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: error.message }));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage();
      await page.setViewport({ width, height: 900 });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(base);
      await page.evaluate(() => App.loadModal("site", "announcement", { preview: true, language: "en" }));
      await page.waitForFunction(() => document.querySelector("iframe")?.contentWindow);
      const frame = page.frames().find(frame => frame.parentFrame());
      await frame.waitForSelector("#client");
      assert.equal(await frame.$eval("#notice", node => node.textContent), "Close");
      assert.equal(await frame.$eval("#client", node => node.textContent), "Hide for 1 day");
      assert.equal(await frame.$eval("#notice", node => getComputedStyle(node).color), "rgb(10, 20, 30)");
      await frame.click("#action");
      assert.equal(await frame.evaluate(() => document.body.dataset.clicked), "yes");
      assert.equal(await frame.evaluate(() => window.parentAccess), false);
      await page.evaluate(() => document.querySelector(".app-modals").replaceChildren());
      await page.addScriptTag({ url: base + "/api/admin/assets/js/language-editor.js" });
      await page.evaluate(() => renderLanguageEditor(document.getElementById("panel")));
      assert.deepEqual(await page.$$eval("[data-translation-mode]", inputs => inputs.map(input => input.value)), [
        "auto",
        "review",
        "manual"
      ]);
      assert.equal(await page.$eval("[data-translation-mode]:checked", input => input.value), "review");
      const row = '[data-language-row="ja"]';
      const menu = await page.$$eval(row + " button", buttons => buttons.map(item => item.textContent));
      for (const format of ["XLSX", "JSON", "CSV"]) assert.ok(menu.includes("Export " + format));
      if (width === 390) {
        await page.$eval(row, item =>
          [...item.querySelectorAll("button")]
            .find(button => button.textContent === App.t("language_catalog.import"))
            .click()
        );
        await page.waitForFunction(() => document.activeElement === document.querySelector("[data-language-import]"));
        assert.equal(await page.$eval("[data-language-code]", input => input.value), "ja");
        await page.$eval("[data-language-import]", input => {
          const transfer = new DataTransfer();
          const data = { code: "ja", revision: 0, translations: [{ key: "login", value: "ログイン" }] };
          transfer.items.add(new File([JSON.stringify(data)], "translations-ja.json", { type: "application/json" }));
          input.files = transfer.files;
          [...input.closest("details").querySelectorAll("button")]
            .find(button => button.textContent === App.t("language_catalog.import"))
            .click();
        });
        await page.waitForSelector('[data-edit-key="login"]');
        await page.click('[data-edit-key="login"]');
        assert.equal(await page.$eval('[data-translation-key="login"]', input => input.value), "ログイン");
        assert.equal(state.languages.ja.messages.login, undefined);
        await page.$eval("[data-automatic-translation]", panel => (panel.open = true));
        await page.select("[data-translation-target]", "zh");
        await page.waitForFunction(
          () =>
            document.querySelector("[data-language-code]").value === "zh" &&
            !document.querySelector("[data-translation-target]").closest("[inert]")
        );
        await page.type("[data-translation-search]", "login");
        await page.click("[data-translation-batch]");
        await page.waitForFunction(() => calls.some(call => call.url.endsWith("/zh/batch")));
        assert.equal(requests.find(item => item.url.endsWith("/zh/batch")).input.filter.q, "login");
        await page.waitForFunction(() => !document.querySelector("[data-translation-target]").closest("[inert]"));

        await page.evaluate(() =>
          [...document.querySelectorAll("button")].find(b => b.textContent === "Add translation key").click()
        );
        await page.type("[data-new-translation-key]", "system.modal_notification");
        await page.type('[data-new-key-language="vi"]', "Đây là thông báo");
        await page.click('[data-language-key-form] button[type="submit"]');
        await page.waitForFunction(() =>
          notices.some(item => item.text === App.t("frontend.language_editor.key_and_translations_added"))
        );
        assert.deepEqual(
          jobs.slice(0, 3).map(item => item.code),
          ["en", "zh", "ja"]
        );
        assert.equal(requests.find(item => item.url.endsWith("/keys")).input.autoTranslate, true);
        await page.evaluate(() =>
          [...document.querySelectorAll("button")].find(b => b.textContent === "Add language").click()
        );
        await page.waitForFunction(() => !document.querySelector("[data-language-code]").disabled);
        await page.click('[data-translation-mode="auto"]');
        await page.select("[data-language-country]", "de");
        assert.equal(await page.$eval("[data-language-code]", input => input.value), "de");
        assert.equal(await page.$eval("[data-language-name]", input => input.value), "Deutsch");
        await page.click("[data-language-save]");
        await page.waitForFunction(
          () =>
            document.querySelector("[data-language-code]").disabled &&
            notices.some(item => item.text === App.t("frontend.language_editor.language_saved")) &&
            document.querySelector("[data-catalog-key]")
        );
        await page.$eval("[data-automatic-translation]", panel => (panel.open = true));
        assert.equal(jobs.at(-1).code, "de");
        assert.equal(jobs.at(-1).mode, "auto");
        assert.equal(state.languages.de.translation.mode, "auto");
        await page.click('[data-translation-mode="manual"]');
        await page.click("[data-apply-mode]");
        await page.waitForFunction(() => notices.some(item => item.text === App.t("language_auto.saved")));
        await page.waitForFunction(() => document.querySelector("[data-apply-mode]").hidden);
        assert.equal(state.languages.de.translation.mode, "manual");
        await page.click("[data-translation-edit-mode]");
        const keys = await page.evaluate(() =>
          [...document.querySelectorAll("textarea[data-translation-key]")]
            .filter(input => !input.placeholder.includes("{{"))
            .slice(0, 2)
            .map(input => input.dataset.translationKey)
        );
        await page.focus('textarea[data-translation-key="' + keys[0] + '"]');
        await page.type('textarea[data-translation-key="' + keys[0] + '"]', "Manual draft");
        await page.evaluate(async key => {
          await fetch("/fixture/translation", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code: "de", key })
          });
          handlers["admin:languages"]();
          handlers["connect"]();
        }, keys[1]);
        await page.waitForFunction(
          key =>
            document.querySelector('textarea[data-translation-key="' + key + '"]').value === "Automatic translation",
          {},
          keys[1]
        );
        assert.equal(
          await page.$eval('textarea[data-translation-key="' + keys[0] + '"]', input => input.value),
          "Manual draft"
        );
        assert.equal(await page.evaluate(() => document.activeElement.dataset.translationKey), keys[0]);
        await page.click("[data-language-save]");
        await page.waitForSelector("[data-language-publish]", { visible: true });
        const saved = requests.find(item => item.url.endsWith("/de/draft") && item.input.changes);
        assert.equal(saved.input.changes.length, 1);
        assert.notEqual(require("../../services/i18n").translate("de", keys[0]), "Manual draft");
        await page.click("[data-language-publish]");
        await page.waitForFunction(
          () =>
            notices.some(item => item.text === App.t("frontend.language_editor.language_saved")) &&
            !document.querySelector("[data-language-publish]")
        );
        assert.equal(require("../../services/i18n").translate("de", keys[0]), "Manual draft");
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.evaluate(() => document.getElementById("panel").replaceChildren());
      await page.waitForFunction(() => !handlers["admin:languages"] && !handlers["connect"]);
      assert.deepEqual(errors, []);
      await page.close();
    }
    console.log(
      "Announcement template EJS/i18n/CSS/JS under strict CSP, isolated frame; language auto-key/auto-language forms and draft publication and cleanup at 320/390/1280 PASS"
    );
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
