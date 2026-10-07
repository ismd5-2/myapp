const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const ids = ["webhook-tester", "request-builder", "email-tools"];

test("Internet tools Part 7 native addons are installable self-contained packages", async () => {
  for (const id of ids) {
    assert.equal(example.has(id), true);
    const parsed = await pkg.inspect(await example(id));
    assert.equal(parsed.manifest.id, id);
    assert.equal(parsed.manifest.version, id === "webhook-tester" ? "1.0.1" : "1.0.0");
    assert.match(parsed.manifest.core, />=1\.12\.1/);
    assert.ok(parsed.manifest.native);
    assert.ok(parsed.files.has("host.js"));
    assert.ok(parsed.files.has("services/network-developer.js"));
    assert.ok(parsed.files.has("assets/network-developer-tools.js"));
  }

  const webhook = await pkg.inspect(await example("webhook-tester"));
  assert.deepEqual(webhook.manifest.permissions, ["public:share"]);
  assert.ok(webhook.manifest.native.routes.some(route => route.prefix === "/share/webhook" && route.public));
});

test("Part 7 shared browser bundle parses and follows Metronic action conventions", () => {
  const ui = read("examples/addons/_shared/assets/network-developer-tools.js");
  assert.doesNotThrow(() => new Function(ui));
  for (const id of ["webhook-tester", "request-builder", "email-tools"]) assert.match(ui, new RegExp(id));
  assert.match(ui, /App\.actionMenu/);
  assert.match(ui, /App\.actionNotice/);
  assert.match(ui, /btn btn-sm btn-primary/);
  assert.doesNotMatch(ui, /setInterval/);
  assert.match(ui, /webhook:changed/);
  assert.match(ui, /socket\?\.on\("connect", refreshLive\)/);
  assert.match(ui, /Response headers/);
  assert.match(ui, /DMARC/);
  assert.match(ui, /MTA-STS/);
});

test("Request Builder host service blocks private targets and strips dangerous transport headers", () => {
  const source = read("examples/addons/_shared/services/network-developer.js");
  assert.match(source, /internet_tools\.private_target/);
  assert.match(source, /localhost/);
  assert.match(source, /192 && b === 168/);
  assert.match(source, /content-length/);
  assert.match(source, /transfer-encoding/);
  assert.match(source, /proxy-connection/);
  assert.match(source, /cookie/);
  assert.match(source, /MAX_REQUEST_BODY = 256 \* 1024/);
  assert.match(source, /MAX_RESPONSE_BODY = 512 \* 1024/);
  assert.match(source, /redirectCount <= 5/);
  assert.match(source, /resolvePublicHost\(current\.hostname\)/);
  assert.doesNotMatch(source, /child_process|\.execFile\(|\.spawn\(|\.spawnSync\(/);
});

test("Webhook Tester bounds retention and redacts credential-bearing request headers", () => {
  const source = read("examples/addons/_shared/services/network-developer.js");
  const host = read("examples/addons/_shared/native/network-developer-host.js");
  const csrf = read("middleware/csrf.js");

  assert.match(source, /countDocuments\(\{ owner \}\)\) >= 10/);
  assert.match(source, /skip\(100\)/);
  assert.match(source, /MAX_WEBHOOK_BODY = 64 \* 1024/);
  assert.match(source, /authorization" \? "\[redacted\]"/);
  assert.match(source, /expireAfterSeconds: 0/);
  assert.doesNotMatch(source, /expiresAt: \{ type: Date, required: true, index: true \}/);
  assert.equal((source.match(/expireAfterSeconds: 0/g) || []).length, 2);
  assert.match(host, /publicPages\.use\("\/:slug"/);
  assert.match(host, /service\.captureWebhook/);
  assert.match(csrf, /\^\\\/share\\\/webhook\\\//);
});

test("Email Tools checks mail DNS without attempting mailbox enumeration or SMTP delivery", () => {
  const source = read("examples/addons/_shared/services/network-developer.js");
  assert.match(source, /resolveMx/);
  assert.match(source, /_dmarc\./);
  assert.match(source, /_mta-sts\./);
  assert.match(source, /v=spf1/);
  assert.doesNotMatch(source, /nodemailer|smtp|sendMail|VRFY|RCPT TO/);
});

test("Part 7 loaders use revisioned private addon assets", () => {
  for (const id of ids) {
    const loader = read("examples/addons/" + id + "/ui.js");
    assert.match(loader, /AddonBundleRevisions/);
    assert.match(loader, new RegExp("/api/addons/" + id + "/assets/assets/network-developer-tools\\.js"));
  }
});
