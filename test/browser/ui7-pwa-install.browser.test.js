"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path"),
  puppeteer = require("puppeteer-core");
test("PWA install survives AJAX button replacement and consumes a prompt once", { timeout: 30000 }, async () => {
  const script = fs.readFileSync(path.join(__dirname, "../../public/js/pwa.js"));
  const server = http.createServer((req, res) => {
    if (req.url === "/js/pwa.js") {
      res.setHeader("Content-Type", "text/javascript");
      return res.end(script);
    }
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><script defer src="/js/pwa.js"></script><main></main>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await puppeteer.launch({
    executablePath: process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:" + server.address().port, { waitUntil: "load" });
    const state = await page.evaluate(async () => {
      let calls = 0;
      const prompt = new Event("beforeinstallprompt", { cancelable: true });
      prompt.prompt = async () => {
        calls++;
      };
      prompt.userChoice = Promise.resolve({ outcome: "accepted" });
      window.dispatchEvent(prompt);
      const create = () => {
        const button = document.createElement("button");
        button.dataset.pwaInstall = "";
        button.hidden = true;
        document.querySelector("main").replaceChildren(button);
        window.dispatchEvent(new CustomEvent("app:page-loaded"));
        return button;
      };
      const first = create(),
        firstVisible = !first.hidden;
      const next = create(),
        nextVisible = !next.hidden;
      next.click();
      await Promise.resolve();
      const consumed = next.hidden && calls === 1;
      next.click();
      window.dispatchEvent(new Event("appinstalled"));
      return { prevented: prompt.defaultPrevented, firstVisible, nextVisible, consumed, calls, hidden: next.hidden };
    });
    assert.deepEqual(state, {
      prevented: true,
      firstVisible: true,
      nextVisible: true,
      consumed: true,
      calls: 1,
      hidden: true
    });
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
