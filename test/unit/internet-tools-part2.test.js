const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");
const internet = require("../../services/addons/internetTools");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Internet tools Part 2 addon packages are installable examples", async () => {
  for (const id of ["http-status", "http-headers", "uptime-monitor", "port-checker"]) {
    assert.equal(example.has(id), true);
    const parsed = await pkg.inspect(await example(id));
    assert.equal(parsed.manifest.id, id);
    assert.equal(parsed.manifest.version, "1.0.0");
    assert.deepEqual(parsed.manifest.permissions, []);
    assert.equal(parsed.files.size, 3);
  }
});

test("HTTP utilities validate protocols, credentials and bounded port lists", async () => {
  assert.equal(internet.safeHttpUrl("https://example.com/a?b=1").protocol, "https:");
  assert.throws(() => internet.safeHttpUrl("ftp://example.com"));
  assert.throws(() => internet.safeHttpUrl("https://user:pass@example.com"));
  await assert.rejects(internet.resolveHost("192.168.10.20"), error => error.statusCode === 403);
  await assert.rejects(
    internet.portCheck(
      "8.8.8.8",
      Array.from({ length: 13 }, (_, index) => index + 1)
    ),
    error => error.statusCode === 400
  );
});

test("Part 2 browser bundles parse and follow compact action conventions", () => {
  const shared = read("public/js/internet-tools.js");
  const uptime = read("public/js/uptime-monitor.js");

  assert.doesNotThrow(() => new Function(shared));
  assert.doesNotThrow(() => new Function(uptime));
  for (const id of ["http-status", "http-headers", "port-checker"]) assert.match(shared, new RegExp(id));
  assert.match(shared, /textarea/);
  assert.match(shared, /renderHttpStatus/);
  assert.match(shared, /renderHeaders/);
  assert.match(shared, /renderPorts/);

  assert.match(uptime, /App\.actionMenu/);
  assert.match(uptime, /App\.actionNotice/);
  assert.match(uptime, /btn btn-sm btn-primary/);
  assert.match(uptime, /Recent history|Lịch sử gần đây/);
});

test("Uptime monitor host service is persistent, scheduled and lifecycle-safe", () => {
  const model = read("models/InternetMonitor.js");
  const service = read("services/addons/internetMonitor.js");
  const services = read("services/index.js");
  const server = read("server.js");
  const manager = read("services/addons/manager.js");

  assert.match(model, /kind: \{ type: String, enum: \["uptime", "dns", "ssl"\]/);
  assert.match(model, /history/);
  assert.match(service, /setInterval/);
  assert.match(service, /notification/);
  assert.match(service, /InternetMonitor\.updateMany\(\{ running: true \}/);
  assert.match(service, /removeAddon/);
  assert.match(services, /internetMonitor/);
  assert.match(server, /services\.internetMonitor\.init\(\)/);
  assert.match(server, /services\.internetMonitor\.stop/);
  assert.match(manager, /addonId === "uptime-monitor"/);
});

test("Part 2 API routes are addon-gated and expose uptime CRUD", () => {
  const router = read("routers/internetTools.js");
  for (const id of ["http-status", "http-headers", "uptime-monitor", "port-checker"])
    assert.match(router, new RegExp(id));
  assert.match(router, /manager\.allowed/);
  assert.match(router, /uptime-monitor\/monitors/);
  assert.match(router, /monitors\.create/);
  assert.match(router, /monitors\.update/);
  assert.match(router, /monitors\.remove/);
  assert.match(router, /monitors\.runNow/);
});
