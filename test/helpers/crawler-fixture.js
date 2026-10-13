/** Disposable real Mongo/app/addon harness; outbound network is a controlled local fixture. */
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const dns = require("node:dns/promises");
const crypto = require("node:crypto");
const services = require("../../services");
const User = require("../../models/User");
const manager = require("../../services/addons/manager");
const native = require("../../services/addons/native");
const queue = require("../../services/jobQueue");
const example = require("../../services/addons/example");
const pkg = require("../../services/addons/package");
const governance = require("../../services/addons/governance");
const { httpClient, until } = require("./core-client");
async function setup(dbName) {
  const uri = process.env.CRAWLER_MONGO_URI || process.env.MONGO_URI || "";
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:2701[78]\/app_ci$/);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "crawler-app-"));
  const oldRoot = process.env.ADDON_ROOT;
  process.env.ADDON_ROOT = root;
  await mongoose.connect(uri, { dbName });
  await mongoose.connection.dropDatabase();
  globalThis.configs = Object.freeze({
    setup_completed: true,
    analytics_enabled: false,
    single_login_session: false,
    site_language: "vi"
  });
  const oldRequest = http.request,
    oldLookup = dns.lookup;
  const seen = [];
  const fixture = http.createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    seen.push({ url: req.url, method: req.method, headers: req.headers, body });
    const send = (type, value, status = 200) => {
      res.writeHead(status, { "content-type": type });
      res.end(value);
    };
    if (req.url === "/login") {
      res.setHeader("set-cookie", "session=ready; Path=/");
      return send("text/html", "logged in");
    }
    if (req.url === "/robots.txt") return send("text/plain", "User-agent: *\nAllow: /");
    if (req.url === "/slow") return setTimeout(() => send("text/html", "<html>slow</html>"), 2000).unref();
    if (req.url === "/style.css") return send("text/css", "body{color:red}");
    if (req.url === "/child") return send("text/html", "<html><h1>Child</h1></html>");
    if (req.headers.cookie !== "session=ready" || req.headers.authorization !== "Bearer target-secret")
      return send("text/html", "login", 401);
    return send(
      "text/html",
      '<html><title>Fixture</title><h1>Test</h1><a href="/child">Child</a><link rel="stylesheet" href="/style.css"></html>'
    );
  });
  await new Promise(r => fixture.listen(0, "127.0.0.1", r));
  const target = "http://crawler.fixture.invalid:" + fixture.address().port;
  dns.lookup = async (name, ...args) =>
    name === "crawler.fixture.invalid" ? [{ address: "8.8.8.8", family: 4 }] : oldLookup(name, ...args);
  http.request = function (url, options, callback) {
    if (url instanceof URL && url.hostname === "crawler.fixture.invalid") {
      const local = new URL(url);
      local.hostname = "127.0.0.1";
      options = { ...options };
      delete options.lookup;
      return oldRequest.call(this, local, options, callback);
    }
    return oldRequest.call(this, url, options, callback);
  };
  const app = require("../../app")();
  const server = app.listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  const base = "http://localhost:" + server.address().port;
  process.env.APP_URL = base;
  globalThis.configs = Object.freeze({ ...globalThis.configs, site_url: base });
  services.realtime.init(server);
  const users = await User.create(
    ["admin", "one", "two"].map(name => ({
      name,
      username: "crawler_" + name,
      email: name + "@crawler.invalid",
      passwordHash: "unused",
      role: name === "admin" ? "admin" : "user",
      settings: { loginAlerts: false }
    }))
  );
  const sessions = [],
    clients = [];
  for (const user of users) {
    const session = await services.auth.createSession(user, { get: () => "Crawler test", ip: "127.0.0.1" });
    sessions.push(session);
    clients.push(await httpClient(base, session.token));
  }
  const archive = await example("website-crawler"),
    parsed = await pkg.inspect(archive);
  await governance.approve(parsed, users[0]._id, { allowNative: true });
  const policy = await manager.inspect(archive.toString("base64"));
  await manager.install(
    {
      archive: archive.toString("base64"),
      digest: parsed.digest,
      capabilityApproval: policy.capabilityDiff.fingerprint
    },
    users[0]._id
  );
  await manager.enabled("website-crawler", true);
  await require("../../services/addons/reconcile").start();
  const Job = mongoose.model("website-crawler:CrawlJob");
  const request = () => ({
    requestId: crypto.randomUUID(),
    url: target,
    auth: { type: "bearer", token: "target-secret" },
    login: { url: "/login", body: "username=test&password=private" },
    maxPages: 2,
    delayMs: 100
  });
  return {
    root,
    base,
    target,
    users,
    sessions,
    clients,
    Job,
    queue,
    manager,
    native,
    seen,
    request,
    until,
    async close() {
      await queue.drain({ timeoutMs: 1000 });
      await native.stop();
      await services.realtime.close();
      await services.realtimeCluster.stop();
      await new Promise(r => server.close(r));
      fixture.closeAllConnections();
      await new Promise(r => fixture.close(r));
      http.request = oldRequest;
      dns.lookup = oldLookup;
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
      await fs.rm(root, { recursive: true, force: true });
      if (oldRoot === undefined) delete process.env.ADDON_ROOT;
      else process.env.ADDON_ROOT = oldRoot;
    }
  };
}
module.exports = { setup };
