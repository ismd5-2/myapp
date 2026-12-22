"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const puppeteer = require("puppeteer-core");

const root = path.resolve(__dirname, "../..");
const route = new Map([
  ["/css/style.bundle.css", ["public/css/style.bundle.css", "text/css"]],
  [
    "/plugins/ssh-terminal/ssh-terminal.min.js",
    ["public/plugins/ssh-terminal/ssh-terminal.min.js", "application/javascript"]
  ],
  ["/plugins/ssh-terminal/xterm.css", ["public/plugins/ssh-terminal/xterm.css", "text/css"]],
  ["/api/admin/assets/css/admin-ssh-terminal.css", ["admin-assets/css/admin-ssh-terminal.css", "text/css"]]
]);

test("SSH renderer applies a readable theme and interactive terminal at mobile and desktop sizes", async () => {
  const server = http.createServer((req, res) => {
    const asset = route.get((req.url || "").split("?")[0]);
    if (!asset) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        '<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/css/style.bundle.css"></head><body><main id="panel"></main></body></html>'
      );
      return;
    }
    res.writeHead(200, { "Content-Type": asset[1] });
    fs.createReadStream(path.join(root, asset[0])).pipe(res);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    for (const width of [320, 390, 1280]) {
      const page = await browser.newPage();
      await page.setViewport({ width, height: 840 });
      const pageErrors = [];
      page.on("pageerror", error => pageErrors.push(error.message));
      await page.goto("http://127.0.0.1:" + server.address().port);
      await page.evaluate(() => {
        localStorage.removeItem("admin-ssh:theme");
        localStorage.removeItem("admin-ssh:font-size");
        window.App = {
          t: key => key,
          socket: {
            connected: true,
            handlers: {},
            emits: [],
            on(name, callback) {
              this.handlers[name] = callback;
            },
            off(name) {
              delete this.handlers[name];
            },
            emit(name, payload, callback) {
              this.emits.push({ name, payload });
              if (name === "ssh:probe")
                callback?.({
                  fingerprint: "SHA256:" + "a".repeat(43),
                  verified: true,
                  changed: false,
                  source: "saved"
                });
              if (name === "ssh:connect")
                callback?.({
                  connected: true,
                  host: "example.invalid",
                  port: 22,
                  username: "root",
                  fingerprint: "SHA256:" + "a".repeat(43)
                });
            }
          }
        };
      });
      await page.addScriptTag({ content: fs.readFileSync(path.join(root, "admin-assets/js/admin-ssh.js"), "utf8") });
      await page.evaluate(() => {
        window._sshCleanup = window.renderSshTerminal(document.querySelector("#panel"));
      });
      await page.waitForSelector(".ssh-terminal-output .xterm", { timeout: 15000 });
      const before = await page.evaluate(() => {
        const card = document.querySelector(".ssh-terminal-card");
        const output = card.querySelector(".ssh-terminal-output");
        const term = card.querySelector(".xterm");
        const text = getComputedStyle(output);
        return {
          bg: text.backgroundColor,
          fg: text.color,
          screen: Boolean(term.querySelector(".xterm-screen")),
          theme: card.dataset.sshTheme,
          horizontalOverflow: document.documentElement.scrollWidth > innerWidth
        };
      });
      assert.equal(before.bg, "rgb(11, 18, 32)");
      assert.equal(before.fg, "rgb(237, 242, 255)");
      assert.equal(before.screen, true);
      assert.equal(before.horizontalOverflow, false);
      await page.evaluate(() => {
        const card = document.querySelector(".ssh-terminal-card");
        const select = card.querySelector(".ssh-terminal-toolbar select");
        select.value = "daylight";
        select.dispatchEvent(new Event("change", { bubbles: true }));
        const host = document.querySelector('input[placeholder^="server.example"]');
        host.value = "example.invalid";
        host.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await page.waitForFunction(
        () =>
          document.querySelector(".ssh-terminal-card")?.dataset.sshTheme === "daylight" &&
          document.querySelector('button[type="submit"]')?.disabled === false
      );
      const after = await page.evaluate(() => {
        const card = document.querySelector(".ssh-terminal-card");
        const output = card.querySelector(".ssh-terminal-output");
        const text = getComputedStyle(output);
        const connect = [...document.querySelectorAll("button")].find(btn => btn.type === "submit");
        return { bg: text.backgroundColor, fg: text.color, theme: card.dataset.sshTheme, ready: !connect.disabled };
      });
      assert.equal(after.theme, "daylight");
      assert.equal(after.bg, "rgb(255, 253, 248)");
      assert.equal(after.fg, "rgb(23, 35, 53)");
      assert.equal(after.ready, true);
      await page.evaluate(() => {
        [...document.querySelectorAll("button")].find(btn => btn.type === "submit").click();
        window.App.socket.handlers["ssh:output"]?.("\u001b[32mCONNECTED\u001b[0m\r\n");
      });
      const results = await page.evaluate(() => {
        const events = window.App.socket.emits;
        const card = document.querySelector(".ssh-terminal-card");
        const toolbar = card.querySelector(".ssh-terminal-toolbar");
        toolbar.querySelector('[aria-label$="font_larger"]').click();
        toolbar.querySelector('[aria-label$="expand_terminal"]').click();
        return {
          connected: events.some(x => x.name === "ssh:connect"),
          resize: events.some(x => x.name === "ssh:resize"),
          expanded: card.classList.contains("ssh-terminal-expanded"),
          preference: localStorage.getItem("admin-ssh:theme"),
          font: localStorage.getItem("admin-ssh:font-size")
        };
      });
      assert.equal(results.connected, true);
      assert.equal(results.expanded, true);
      assert.equal(results.preference, "daylight");
      assert.equal(results.font, "16");
      assert.deepEqual(pageErrors, []);
      console.log("Terminal browser PASS", width, before, after, results);
      await page.evaluate(() => window._sshCleanup());
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
