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
  ["/css/admin-navigation.css", ["admin-assets/css/admin-navigation.css", "text/css"]],
  ["/plugins/global/plugins.bundle.css", ["public/plugins/global/plugins.bundle.css", "text/css"]],
  [
    "/plugins/global/fonts/keenicons/keenicons-outline.woff",
    ["public/plugins/global/fonts/keenicons/keenicons-outline.woff", "font/woff"]
  ],
  [
    "/plugins/ssh-terminal/ssh-terminal.min.js",
    ["public/plugins/ssh-terminal/ssh-terminal.min.js", "application/javascript"]
  ],
  ["/plugins/ssh-terminal/xterm.css", ["public/plugins/ssh-terminal/xterm.css", "text/css"]],
  ["/api/admin/assets/css/admin-ssh-terminal.css", ["admin-assets/css/admin-ssh-terminal.css", "text/css"]]
]);

async function mount(page, url, width, language, dark) {
  await page.setViewport({ width, height: 840 });
  await page.goto(url);
  await page.evaluate(() => {
    window.config = { analytics: { enabled: false } };
  });
  await page.addScriptTag({ path: path.join(root, "public/plugins/global/plugins.bundle.js") });
  await page.addScriptTag({ path: path.join(root, "public/js/ui-feedback.js") });
  await page.addScriptTag({ path: path.join(root, "public/js/scripts.js") });
  const { frontend, setup, admin, activity } = require("../../locales/" + language + ".json");
  await page.evaluate(
    (dictionary, dark) => {
      document.documentElement.dataset.bsTheme = dark ? "dark" : "light";
      localStorage.removeItem("admin-ssh:theme");
      localStorage.removeItem("admin-ssh:font-size");
      window.messages = [];
      window.App.toast = message => window.messages.push(message);
      window.App.t = (key, values) => {
        const text = key.split(".").reduce((o, k) => o?.[k], dictionary);
        if (typeof text !== "string") throw Error("Missing " + key);
        return text.replace(/{{(\w+)}}/g, (_, name) => values[name]);
      };
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async value => {
            window.copied = value;
          }
        }
      });
      window.App.socket = {
        connected: true,
        handlers: {},
        emits: [],
        fingerprint: "SHA256:" + "a".repeat(43),
        on(name, callback) {
          this.handlers[name] = callback;
        },
        off(name, callback) {
          if (this.handlers[name] === callback) delete this.handlers[name];
        },
        timeout() {
          return this;
        },
        emit(name, payload, callback) {
          this.emits.push({ name, payload });
          if (this.hold === name) {
            this.reply = callback;
            return;
          }
          const fingerprint = this.fingerprint;
          if (name === "ssh:probe") callback(null, { fingerprint, verified: true, source: "saved", ...this.proof });
          if (name === "ssh:trust") callback(null, { fingerprint, verified: true });
          if (name === "ssh:connect")
            callback(null, {
              connected: true,
              host: payload.host,
              username: payload.username,
              port: payload.port,
              fingerprint
            });
        }
      };
    },
    { frontend: { admin_ssh: frontend.admin_ssh }, setup, admin: { ssh: admin.ssh }, activity },
    dark
  );
  await page.addScriptTag({ path: path.join(root, "admin-assets/js/admin-ssh.js") });
  await page.evaluate(() => {
    window.cleanup = window.renderSshTerminal(document.querySelector("#admin-main-panel"));
  });
  await page.waitForSelector(".ssh-terminal-output .xterm-screen", { timeout: 10000 });
  await page.evaluate(() => document.fonts.ready);
}

async function checkLayout(page) {
  assert.deepEqual(
    await page.evaluate(() => {
      const controls = document.querySelectorAll(
        ".ssh-workspace :is(input, button, select, .ssh-fingerprint, .ssh-terminal-output)"
      );
      return [...controls]
        .filter(el => {
          if (!el.clientWidth || el.closest(".ssh-keys, .xterm, .dropdown-menu")) return false;
          const box = el.getBoundingClientRect();
          return box.left < -1 || box.right > innerWidth + 1;
        })
        .map(el => el.className);
    }),
    []
  );
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
}

async function checkPendingSession(page) {
  const result = await page.evaluate(() => {
    const socket = App.socket;
    const probe = document.querySelector(".ssh-probe");
    const connect = document.querySelector(".ssh-submit");
    const trust = document.querySelector(".ssh-trust");
    const confirm = trust.querySelector("button");
    const host = document.querySelector(".ssh-target input");
    const form = document.querySelector(".ssh-connection-form");
    socket.hold = "ssh:probe";
    probe.click();
    host.value = "other.invalid";
    host.dispatchEvent(new Event("input"));
    socket.reply(null, { fingerprint: socket.fingerprint, verified: true });
    const staleBlocked = connect.disabled;
    socket.hold = "";
    socket.proof = { source: "managed", changed: true, verified: false };
    probe.click();
    const managedBlocked = connect.disabled && trust.hidden;
    socket.proof = { source: "", changed: false, verified: false };
    probe.click();
    const approvalRequired = connect.disabled && !trust.hidden && confirm.disabled;
    trust.querySelector("input").click();
    confirm.click();
    const verified = !connect.disabled && trust.hidden;
    const mode = form.querySelector("select");
    mode.value = "key";
    mode.dispatchEvent(new Event("change"));
    const key = form.querySelector("textarea");
    key.value = "fixture-key";
    socket.hold = "ssh:connect";
    socket.emits = [];
    form.requestSubmit();
    form.requestSubmit();
    const locked = host.disabled && connect.disabled && !key.value;
    const logins = socket.emits.filter(e => e.name === "ssh:connect");
    const singleLogin =
      logins.length === 1 && logins[0].payload.privateKey === "fixture-key" && logins[0].payload.password === "";
    socket.connected = false;
    socket.handlers.disconnect();
    socket.connected = true;
    socket.handlers.connect();
    socket.reply(null, { connected: true, host: "other.invalid", username: "test", port: 22 });
    const ignored = connect.disabled && !host.disabled && !document.querySelector(".ssh-online");
    return { staleBlocked, managedBlocked, approvalRequired, verified, locked, singleLogin, ignored };
  });
  assert.deepEqual(result, {
    staleBlocked: true,
    managedBlocked: true,
    approvalRequired: true,
    verified: true,
    locked: true,
    singleLogin: true,
    ignored: true
  });
}

async function checkTerminal(page) {
  const before = await page.evaluate(() => {
    const card = document.querySelector(".ssh-terminal-card");
    const text = getComputedStyle(card.querySelector(".ssh-terminal-output"));
    return [text.backgroundColor, text.color, card.dataset.sshTheme];
  });
  assert.deepEqual(before, ["rgb(11, 18, 32)", "rgb(237, 242, 255)", "midnight"]);
  await checkLayout(page);
  await page.evaluate(() => {
    const host = document.querySelector('input[placeholder^="server.example"]');
    host.value = "example.invalid";
    host.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.waitForSelector(".ssh-submit:enabled");
  await page.click(".ssh-fingerprint button");
  assert.equal(await page.evaluate(() => window.copied), "SHA256:" + "a".repeat(43));
  await checkLayout(page);
  await page.type('.ssh-field input[type="password"]', "fixture-password");
  await page.click(".ssh-submit");
  await page.waitForSelector(".ssh-online");
  assert.equal(await page.evaluate(() => document.querySelector('.ssh-field input[type="password"]').value), "");
  await page.evaluate(() => App.socket.handlers["ssh:output"]("\u001b[32mCONNECTED\u001b[0m\r\nlog-A\r\nlog-B\r\n"));
  await page.waitForFunction(() => document.querySelector(".xterm-rows").textContent.includes("log-B"));
  await checkLayout(page);
  await page.click(".ssh-snippets");
  await page.waitForSelector(".dropdown-menu.show");
  await page.click(".ssh-command-form .dropdown-item");
  assert.equal(await page.$(".ssh-command-form .dropdown-menu.show"), null);
  assert.equal(await page.$eval(".ssh-terminal-command", el => el.value), "hostname");
  assert.equal(await page.evaluate(() => App.socket.emits.some(x => x.name === "ssh:input")), false);
  await page.click('.ssh-command-form [type="submit"]');
  await page.click(".ssh-keys button");
  assert.deepEqual(
    await page.evaluate(() => App.socket.emits.filter(e => e.name === "ssh:input").map(e => e.payload)),
    ["hostname\n", "\x03"]
  );
  await page.click(".ssh-tools button:first-child");
  await page.type(".ssh-find input", "log-");
  await page.waitForFunction(() => document.querySelector(".ssh-find small").textContent === "1/2");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".ssh-find small").textContent === "2/2");
  await page.click(".ssh-tools button:nth-child(2)");
  assert.equal(await page.evaluate(() => window.copied), "log-");
  await page.click(".ssh-find button:last-child");
  await page.click(".ssh-tools button:nth-child(2)");
  assert.match(await page.evaluate(() => window.copied), /CONNECTED\nlog-A\nlog-B/);
  await page.select(".ssh-terminal-toolbar select", "daylight");
  await page.click(".ssh-font button:last-child");
  await page.click(".ssh-tools button[aria-pressed]");
  await page.waitForSelector(".ssh-terminal-expanded");
  const results = await page.evaluate(() => {
    const card = document.querySelector(".ssh-terminal-card");
    const text = getComputedStyle(card.querySelector(".ssh-terminal-output"));
    return {
      bg: text.backgroundColor,
      fg: text.color,
      resize: App.socket.emits.some(e => e.name === "ssh:resize"),
      theme: localStorage.getItem("admin-ssh:theme"),
      font: localStorage.getItem("admin-ssh:font-size"),
      expanded: Math.abs(card.getBoundingClientRect().height - innerHeight) < 2
    };
  });
  assert.deepEqual(results, {
    bg: "rgb(255, 253, 248)",
    fg: "rgb(23, 35, 53)",
    resize: true,
    theme: "daylight",
    font: "16",
    expanded: true
  });
  await checkLayout(page);
  if (page.viewport().width === 320) {
    await page.setViewport({ width: 320, height: 340 });
    await page.waitForSelector(".ssh-compact");
    const usable = await page.evaluate(
      () =>
        document.querySelector(".ssh-screen").clientHeight >= 135 &&
        document.querySelector(".ssh-command-form").getBoundingClientRect().bottom <= innerHeight
    );
    assert.equal(usable, true);
    await page.setViewport({ width: 320, height: 840 });
  }
  await page.keyboard.press("Escape");
  await page.waitForSelector(".ssh-terminal-expanded", { hidden: true });
  await page.evaluate(() => {
    const socket = App.socket;
    socket.connected = false;
    socket.handlers.disconnect();
    socket.connected = true;
    socket.handlers.connect();
  });
  assert.equal(await page.$eval(".ssh-submit", el => el.disabled), true);
  assert.equal(await page.$eval(".ssh-terminal-command", el => el.disabled), true);
  assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("fixture-password")), false);
}

test("SSH connection, interactive keys, local search and themes across mobile and desktop", async t => {
  const server = http.createServer((req, res) => {
    if (req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(`<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
      <link rel="stylesheet" href="/plugins/global/plugins.bundle.css">
      <link rel="stylesheet" href="/css/style.bundle.css"><link rel="stylesheet" href="/css/admin-navigation.css">
      </head><body><main data-admin-root><div data-admin-panel id="admin-main-panel" class="p-4 p-lg-6"></div></main></body></html>`);
    }
    const asset = route.get(req.url.split("?")[0]);
    if (!asset) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": asset[1] });
    fs.createReadStream(path.join(root, asset[0])).pipe(res);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROMIUM_PATH || process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  try {
    for (const [width, language, dark] of [
      [320, "vi", false],
      [390, "en", true],
      [1280, "vi", false]
    ]) {
      await t.test(width + "px " + language, async () => {
        const page = await browser.newPage();
        page.setDefaultTimeout(6500);
        const errors = [];
        page.on("pageerror", error => errors.push(error.stack));
        try {
          await mount(page, "http://127.0.0.1:" + server.address().port, width, language, dark);
          await checkTerminal(page);
          await checkPendingSession(page);
          await page.evaluate(() => window.cleanup());
          await page.waitForSelector(".ssh-terminal-output .xterm", { hidden: true });
          assert.deepEqual(await page.evaluate(() => Object.keys(App.socket.handlers)), []);
          assert.deepEqual(errors, []);
        } finally {
          await page.close();
        }
      });
    }
  } finally {
    await browser.close();
  }
});
