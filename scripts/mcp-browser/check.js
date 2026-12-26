"use strict";
// Test-only entry point. No HTTP control surface and no configurable target URL.
const { Client } = require("@modelcontextprotocol/client");
const { StdioClientTransport } = require("@modelcontextprotocol/client/stdio");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const pages = { guest: "/", user: "/profile", admin: "/admin?tab=core&coreTab=mcp" };
const tools = {
  playwright: [
    "browser_navigate",
    "browser_resize",
    "browser_evaluate",
    "browser_console_messages",
    "browser_network_requests"
  ],
  devtools: ["navigate_page", "resize_page", "evaluate_script", "list_console_messages", "list_network_requests"]
};
function argsFor(engine, base, executable, isolatedContainer = false) {
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(base) || new URL(base).origin !== base || !Object.hasOwn(tools, engine))
    throw Error("target");
  const bin = name => path.join(__dirname, "node_modules", ".bin", name);
  if (engine === "playwright")
    return [
      bin("playwright-mcp"),
      "--isolated",
      "--headless",
      "--browser",
      "chromium",
      "--executable-path",
      executable,
      "--allowed-origins",
      base,
      ...(isolatedContainer ? ["--no-sandbox"] : [])
    ];
  return [
    bin("chrome-devtools-mcp"),
    "--isolated",
    "--headless",
    "--no-page-id-routing",
    "--no-usage-statistics",
    "--no-performance-crux",
    "--executablePath",
    executable,
    "--allowedUrlPattern",
    base + "/*",
    "--allowedUrlPattern",
    base.replace("http:", "ws:") + "/socket.io/*",
    "--chromeArg=--disable-dev-shm-usage",
    ...(isolatedContainer ? ["--chromeArg=--no-sandbox"] : [])
  ];
}
// Fixed expression. Page data, text, URLs, request headers and script sources are never returned.
function measure() {
  const nav = performance.getEntriesByType("navigation")[0];
  const errors = performance.getEntriesByType("resource").filter(x => x.responseStatus >= 400).length;
  const route =
    location.pathname === "/admin" && document.querySelector("[data-mcp-state]")
      ? 3
      : location.pathname === "/profile"
        ? 2
        : location.pathname === "/"
          ? 1
          : 0;
  return (
    "qit_measure_" +
    [
      route,
      window.innerWidth,
      Math.max(0, document.documentElement.scrollWidth - innerWidth),
      Math.round(nav?.duration || 0),
      nav?.responseStatus || 0,
      errors,
      Number(document.body.innerText.trim().length > 0)
    ].join("_")
  );
}
function parseMetrics(text, route, width) {
  const match = /qit_measure_(\d+)_(\d+)_(\d+)_(\d+)_(\d+)_(\d+)_(\d+)/.exec(text);
  if (!match) throw Error("measurement");
  const [actual, w, overflow, loadMs, status, errors, visible] = match.slice(1).map(Number);
  return {
    loaded: actual === route && w === width && visible === 1 && status >= 200 && status < 300 && loadMs > 0,
    overflow,
    loadMs,
    status,
    errors
  };
}
async function scan(engine, base, entry, output) {
  const pw = engine === "playwright";
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qit-browser-"));
  const client = new Client(
    { name: "quangit-browser", version: "1.0.0" },
    { versionNegotiation: { mode: "legacy" }, logger: {} }
  );
  const args = argsFor(
    engine,
    base,
    process.env.PASSKEY_BROWSER_BIN || "/usr/bin/chromium",
    process.argv.includes("--isolated-container")
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args,
    cwd: tmp,
    env: { HOME: tmp, LANG: "en_US.UTF-8", TMPDIR: tmp },
    stderr: "ignore"
  });
  const signal = AbortSignal.timeout(120000);
  const options = { signal, timeout: 20000 };
  const rows = [];
  const call = async (name, params) => {
    const r = await client.request({ method: "tools/call", params: { name, arguments: params } }, options);
    if (r.isError) throw Error(name);
    return r.content;
  };
  const text = async (name, params) => (await call(name, params)).map(b => b.text || "").join("\n");
  try {
    await client.connect(transport, options);
    const names = (await client.request({ method: "tools/list" }, options)).tools.map(x => x.name);
    const needed = tools[engine];
    if (needed.some(n => !names.includes(n))) throw Error("capabilities");
    for (const [index, role] of Object.keys(pages).entries())
      for (const width of [390, 1280]) {
        await call(needed[1], { width, height: 900 });
        const url = entry(role);
        await call(needed[0], pw ? { url } : { type: "url", url });
        let item;
        const until = Date.now() + 8000;
        do {
          item = parseMetrics(await text(needed[2], { function: measure.toString() }), index + 1, width);
          if (item.loaded) break;
          await new Promise(resolve => setTimeout(resolve, 120));
        } while (Date.now() < until && !signal.aborted);
        const consoleLog = await text(needed[3], pw ? { level: "error" } : { types: ["error"] });
        const network = await text(needed[4], pw ? { static: false } : { pageSize: 100 });
        item.consoleErrors = (consoleLog.match(/\[error\]|\berror>|msgid=\d+\s+error\b/gi) || []).length;
        item.networkErrors = (network.match(/\b(?:FAILED|ERR_[A-Z_]+)\b|(?:=>|\[)\s*\[?[45]\d\d\b/gi) || []).length;
        if (output) {
          const shot = (
            await call(pw ? "browser_take_screenshot" : "take_screenshot", pw ? { type: "png" } : { format: "png" })
          ).find(x => x.type === "image" && x.mimeType === "image/png");
          if (!shot) throw Error("screenshot");
          fs.writeFileSync(
            path.join(output, [engine, role, width].join("-") + ".png"),
            Buffer.from(shot.data, "base64"),
            { mode: 0o600, flag: "wx" }
          );
        }
        rows.push({
          engine,
          role,
          width,
          ...item,
          ok: item.loaded && !item.overflow && !item.errors && !item.consoleErrors && !item.networkErrors
        });
      }
    return rows;
  } finally {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
async function main() {
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.MONGO_URI !== "mongodb://127.0.0.1:27017/app_ci" ||
    process.argv.slice(2).some(arg => !["--screenshots", "--isolated-container"].includes(arg))
  )
    throw Error("environment");
  process.env.LOG_LEVEL = "warn";
  const mongoose = require("mongoose"),
    app = require("../../app")();
  const { auth, realtime } = require("../../services");
  const { sessionCookies } = require("../../test/helpers/core-client");
  const server = require("node:http").createServer();
  const dbName = "app_ci_mcp_web_" + randomBytes(10).toString("hex");
  await mongoose.connect(process.env.MONGO_URI, { dbName, serverSelectionTimeoutMS: 3500 });
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "http://127.0.0.1:" + server.address().port;
    globalThis.configs = Object.freeze({
      site_url: base,
      setup_completed: true,
      analytics_enabled: false,
      single_login_session: false,
      site_language: "vi"
    });
    const entries = new Map(),
      cookies = { guest: [] };
    server.on("request", (req, res) => {
      const role = entries.get(req.url);
      if (!role) return app(req, res);
      entries.delete(req.url);
      res.writeHead(302, {
        "Set-Cookie": cookies[role],
        Location: pages[role],
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "no-store"
      });
      res.end();
    });
    realtime.init(server);
    for (const role of ["user", "admin"]) {
      const user = await require("../../models/User").create({
        name: "Test",
        username: "qit_" + role,
        email: role + "@example.invalid",
        passwordHash: "unused",
        permissions: { admin: role === "admin" ? ["mcp.write", "system.read", "system.write"] : [] },
        settings: { loginAlerts: false }
      });
      const { token } = await auth.createSession(user, { ip: "127.0.0.1", get: () => "MCP browser fixture" });
      cookies[role] = (await sessionCookies(base, token)).map(
        c => c.name + "=" + c.value + "; Path=/; HttpOnly; SameSite=Lax"
      );
      if (role === "admin") await require("../../test/helpers/admin-action")(token);
    }
    const entry = role => {
      const url = "/" + randomBytes(22).toString("hex");
      entries.set(url, role);
      return base + url;
    };
    const dir = process.argv.includes("--screenshots") ? fs.mkdtempSync(path.join(os.tmpdir(), "qit-shots-")) : null;
    const rows = [];
    for (const engine of Object.keys(tools)) {
      try {
        rows.push(...(await scan(engine, base, entry, dir)));
      } catch (e) {
        rows.push({
          engine,
          ok: false,
          reason: [...tools[engine], "measurement", "screenshot", "capabilities"].includes(e.message)
            ? e.message
            : "unavailable"
        });
      }
    }
    console.log(JSON.stringify({ version: 1, rows, shots: dir }));
    if (rows.some(r => !r.ok)) process.exitCode = 1;
  } finally {
    await realtime.close();
    server.close();
    await require("../../services/eventDeliveries").stop();
    if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}
if (require.main === module)
  main().catch(() => {
    console.error("MCP browser test unavailable. Check test settings, the local database and browser installation.");
    process.exitCode = 2;
  });
module.exports = { argsFor, parseMetrics };
