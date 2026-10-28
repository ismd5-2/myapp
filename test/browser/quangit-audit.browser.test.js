const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const ejs = require("ejs");
const root = path.resolve(__dirname, "../..");
const browserBin = process.env.PASSKEY_BROWSER_BIN || "";

test(
  "QUANGIT UI: failed dialog asset retries; login inputs have associated labels in the viewport matrix",
  {
    skip: !browserBin && "requires PASSKEY_BROWSER_BIN"
  },
  async () => {
    const app = express();
    let scriptRequests = 0;
    app.get("/plugins/global/plugins.bundle.js", (_req, res) => {
      if (++scriptRequests === 1) return res.status(503).end();
      res.type("js").send("window.Swal={fire:async()=>({isConfirmed:true})};");
    });
    app.get("/feedback", (_req, res) =>
      res.send(
        '<html><body><script>window.App={t:k=>k};</script><script src="/js/ui-feedback.js"></script></body></html>'
      )
    );
    app.get("/login", (req, res) => {
      const lang = req.query.lang === "en" ? "en" : "vi";
      const dictionary = JSON.parse(fs.readFileSync(path.join(root, "locales", lang + ".json"), "utf8"));
      const t = key => key.split(".").reduce((o, k) => o?.[k], dictionary) || key;
      const template = fs
        .readFileSync(path.join(root, "views/themes/default/auth/login.ejs"), "utf8")
        .replace(/<%-\s*include\([\s\S]*?\)%>/g, "")
        .replace(/<script\b[\s\S]*?<\/script>/g, "");
      const site = new Proxy(
        { site_name: "QUANGIT", site_url: "", site_logo: "/media/logos/default-small.svg" },
        { get: (o, k) => o[k] || "" }
      );
      const html = ejs.render(template, {
        i18n: { language: lang, t },
        csrfToken: "fixture",
        systemData: { dynamicConfig: site }
      });
      res.send(
        html.replace(
          "<html lang=",
          '<html data-bs-theme="' + (req.query.theme === "dark" ? "dark" : "light") + '" lang='
        )
      );
    });
    app.use(express.static(path.join(root, "public")));
    const server = app.listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + server.address().port;
    const browser = await require("puppeteer-core").launch({
      executablePath: browserBin,
      headless: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    try {
      const page = await browser.newPage();
      await page.goto(base + "/feedback", { waitUntil: "networkidle0" });
      assert.equal(await page.evaluate(() => App.confirm("first")), false);
      assert.equal(await page.evaluate(() => App.confirm("retry")), true);
      assert.equal(scriptRequests, 2);
      for (const lang of ["vi", "en"])
        for (const theme of ["light", "dark"])
          for (const width of [320, 390, 1280]) {
            await page.setViewport({ width, height: 900 });
            await page.goto(base + "/login?lang=" + lang + "&theme=" + theme, { waitUntil: "networkidle0" });
            const result = await page.evaluate(() => ({
              overflow: document.documentElement.scrollWidth > innerWidth,
              labelled: ["username", "password", "twoFactorCode"].every(name => {
                const input = document.querySelector('[name="' + name + '"]');
                return input?.labels?.length > 0 && input.labels[0].textContent.trim().length > 0;
              })
            }));
            assert.equal(result.labelled, true, [lang, theme, width].join("/"));
            assert.equal(result.overflow, false, [lang, theme, width].join("/"));
          }
    } finally {
      await browser.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }
);
