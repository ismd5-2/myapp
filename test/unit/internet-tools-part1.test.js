const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pkg = require("../../services/addons/package");
const internet = require("../../services/addons/internetTools");
const example = require("../../services/addons/example");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Internet tools Part 1 addon packages are installable examples", async () => {
  for (const id of ["domain-dns", "ssl-checker", "ip-lookup", "ping-tcp"]) {
    assert.equal(example.has(id), true);
    const archive = await example(id);
    const parsed = await pkg.inspect(archive);
    assert.equal(parsed.manifest.id, id);
    assert.equal(parsed.manifest.version, "1.0.0");
    assert.deepEqual(parsed.manifest.permissions, []);
    assert.equal(parsed.files.size, 3);
  }

  const catalog = await example.list();
  for (const id of ["domain-dns", "ssl-checker", "ip-lookup", "ping-tcp"])
    assert.ok(catalog.some(item => item.id === id && item.filename === id + "-1.0.0.zip"));
});

test("Internet tools validate domains, ports and public network targets", () => {
  assert.equal(internet.domain("Example.COM."), "example.com");
  assert.equal(internet.host("8.8.8.8"), "8.8.8.8");
  assert.equal(internet.port("443"), 443);
  assert.equal(internet.publicIp("8.8.8.8"), true);
  assert.equal(internet.publicIp("1.1.1.1"), true);
  assert.equal(internet.publicIp("127.0.0.1"), false);
  assert.equal(internet.publicIp("10.0.0.1"), false);
  assert.equal(internet.publicIp("192.168.1.1"), false);
  assert.equal(internet.publicIp("::1"), false);
  assert.equal(internet.publicIp("2001:4860:4860::8888"), true);
  assert.throws(() => internet.domain("bad domain"));
  assert.throws(() => internet.port(70000));
});

test("Internet tools reject explicit private targets before opening sockets", async () => {
  await assert.rejects(internet.resolveHost("127.0.0.1"), error => error.statusCode === 403);
  await assert.rejects(internet.resolveHost("10.0.0.1"), error => error.statusCode === 403);
  await assert.rejects(internet.resolveHost("::1"), error => error.statusCode === 403);
});

test("Internet tools shared browser UI parses and exposes all Part 1 tools", () => {
  const ui = read("public/js/internet-tools.js");
  assert.doesNotThrow(() => new Function(ui));
  for (const id of ["domain-dns", "ssl-checker", "ip-lookup", "ping-tcp"]) assert.match(ui, new RegExp(id));
  assert.match(ui, /App\.actionNotice/);
  assert.match(ui, /btn btn-sm btn-primary/);
  assert.match(ui, /data-addon-mount/);
});

test("Internet tools host router is centrally registered and permission-gated by addon", () => {
  const router = read("routers/internetTools.js");
  const index = read("routers/index.js");
  const addons = read("routers/addons.js");
  const managerUi = read("public/js/addon-manager.js");

  assert.match(router, /router\.use\(auth/);
  assert.match(router, /manager\.allowed/);
  assert.match(router, /domainDns/);
  assert.match(router, /sslCheck/);
  assert.match(router, /ipLookup/);
  assert.match(router, /tcpCheck/);
  assert.match(index, /app\.use\("\/api\/addons\/internet-tools", internetTools\)/);
  assert.match(addons, /administration\.get\("\/examples"/);
  assert.match(managerUi, /request\("\/examples"\)/);
});
