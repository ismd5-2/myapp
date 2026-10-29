const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const ids = ["subnet-calculator", "dns-ssl-monitor", "website-screenshot", "source-viewer"];

test("Internet tools Part 9 addon packages are independently installable", async () => {
  for (const id of ids) {
    assert.equal(example.has(id), true);
    const parsed = await pkg.inspect(await example(id));
    assert.equal(parsed.manifest.id, id);
    assert.ok(require("semver").gte(parsed.manifest.version, "1.0.0"));
    assert.equal(require("semver").satisfies(require("../../package.json").version, parsed.manifest.core), true);
    assert.deepEqual(parsed.manifest.permissions, []);
  }

  const subnet = await pkg.inspect(await example("subnet-calculator"));
  assert.equal(subnet.manifest.native, undefined);
  assert.ok(subnet.files.has("assets/part9-tools.js"));

  const monitor = await pkg.inspect(await example("dns-ssl-monitor"));
  assert.ok(monitor.files.has("models/DnsSslMonitor.js"));
  assert.ok(monitor.files.has("services/monitor.js"));
  assert.ok(monitor.files.has("services/internetTools.js"));
  assert.ok(monitor.files.has("assets/dns-ssl-monitor.js"));

  for (const id of ["website-screenshot", "source-viewer"]) {
    const parsed = await pkg.inspect(await example(id));
    assert.ok(parsed.files.has("host.js"));
    assert.ok(parsed.files.has("services/web-inspector.js"));
    assert.ok(parsed.files.has("assets/part9-tools.js"));
  }
});

test("Part 9 shared browser bundle parses and keeps subnet math client-side", () => {
  const ui = read("examples/addons/_shared/assets/part9-tools.js");
  assert.doesNotThrow(() => new Function(ui));
  assert.match(ui, /function ipv4Number/);
  assert.match(ui, /function prefixMask/);
  assert.match(ui, /subnet-calculator/);
  assert.match(ui, /website-screenshot/);
  assert.match(ui, /source-viewer/);
  assert.match(ui, /btn btn-sm btn-primary/);
  assert.match(ui, /App\.actionMenu/);
  assert.match(ui, /App\.toast/);

  const subnetSection = ui.slice(ui.indexOf("function subnet"), ui.indexOf("function screenshot"));
  assert.doesNotMatch(subnetSection, /App\.request/);
});

test("Website screenshot validates a public target before handing it to the fixed provider", () => {
  const host = read("examples/addons/_shared/native/part9-web-host.js");
  assert.match(host, /inspector\.fetchText\(req\.body\?\.url/);
  assert.match(host, /image\.thum\.io/);
  assert.match(host, /response\.finalUrl/);
  assert.match(host, /api\.use\(auth/);
  assert.match(host, /rateLimit/);
  assert.doesNotMatch(host, /publicPages/);
});

test("Source Viewer is bounded and browser output never injects remote HTML", () => {
  const host = read("examples/addons/_shared/native/part9-web-host.js");
  const ui = read("examples/addons/_shared/assets/part9-tools.js");

  assert.match(host, /512 \* 1024/);
  assert.match(host, /source: response\.body/);
  assert.match(ui, /source\.readOnly = true/);
  assert.match(ui, /source\.value = String\(data\.source/);
  assert.doesNotMatch(ui, /innerHTML\s*=\s*data\.source/);
  assert.match(ui, /source\.html\.txt/);
});

test("DNS SSL monitor has bounded lifecycle, ownership and notification history", () => {
  const model = read("examples/addons/dns-ssl-monitor/models/DnsSslMonitor.js");
  const service = read("examples/addons/dns-ssl-monitor/services/monitor.js");
  const host = read("examples/addons/dns-ssl-monitor/host.js");

  assert.match(model, /intervalMinutes: \{ type: Number, min: 5, max: 1440/);
  assert.match(model, /lastExpiryAlertDays/);
  assert.match(model, /history/);

  assert.match(service, /DnsSslMonitor\.findOne\(\{ _id: id, owner \}\)/);
  assert.match(service, /manager\.allowed/);
  assert.match(service, /tools\.domainDns/);
  assert.match(service, /tools\.sslCheck/);
  assert.match(service, /setInterval/);
  assert.match(service, /notification/);
  assert.match(service, /expiryThresholds = new Set\(\[14, 7, 3, 1, 0\]\)/);
  assert.match(service, /Promise\.allSettled\(\[\.\.\.pending\]\)/);
  assert.match(service, /DnsSslMonitor\.deleteMany/);

  assert.match(host, /api\.use\(auth/);
  assert.match(host, /service\.runNow/);
  assert.match(host, /init: service\.init/);
  assert.match(host, /stop: service\.stop/);
  assert.match(host, /removeData: service\.removeData/);
});

test("DNS SSL monitor UI follows current Metronic action and dialog conventions", () => {
  const ui = read("examples/addons/dns-ssl-monitor/assets/dns-ssl-monitor.js");
  assert.doesNotThrow(() => new Function(ui));
  assert.match(ui, /App\.actionMenu/);
  assert.match(ui, /App\.confirm/);
  assert.match(ui, /App\.toast/);
  assert.match(ui, /btn btn-sm btn-primary/);
  assert.match(ui, /Recent history|Lịch sử gần đây/);
  assert.doesNotMatch(ui, /(^|[^.\w])confirm\(/m);
  assert.doesNotMatch(ui, /(^|[^.\w])alert\(/m);
});

test("Part 9 loaders are revision-aware and use addon-private assets", () => {
  const expected = {
    "subnet-calculator": "part9-tools.js",
    "dns-ssl-monitor": "dns-ssl-monitor.js",
    "website-screenshot": "part9-tools.js",
    "source-viewer": "part9-tools.js"
  };
  for (const [id, asset] of Object.entries(expected)) {
    const ui = read("examples/addons/" + id + "/ui.js");
    assert.match(ui, /AddonBundleRevisions/);
    assert.match(ui, new RegExp("/api/addons/" + id + "/assets/assets/" + asset.replace(".", "\\.")));
  }
});
