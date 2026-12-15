const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

const part10 = ["share-clipboard", "temporary-file-share", "pastebin", "internet-toolbox"];
const all40 = [
  "domain-dns",
  "ssl-checker",
  "ip-lookup",
  "ping-tcp",
  "http-status",
  "http-headers",
  "uptime-monitor",
  "port-checker",
  "redirect-tester",
  "url-codec",
  "json-tools",
  "base64-tools",
  "hash-generator",
  "uuid-generator",
  "password-generator",
  "jwt-decoder",
  "timestamp-converter",
  "cron-expression",
  "regex-tester",
  "code-formatter",
  "markdown-editor",
  "text-tools",
  "image-tools",
  "favicon-generator",
  "qr-studio",
  "webhook-tester",
  "request-builder",
  "email-tools",
  "meta-checker",
  "robots-sitemap",
  "technology-detector",
  "user-agent-parser",
  "subnet-calculator",
  "dns-ssl-monitor",
  "website-screenshot",
  "source-viewer",
  "share-clipboard",
  "temporary-file-share",
  "pastebin",
  "internet-toolbox"
];

test("40 functions remain buildable but only real composite utilities are public in the catalog", async () => {
  const catalog = await example.list();
  const publicIds = new Set(catalog.map(item => item.id));
  const composites = [
    "domain-network",
    "website-monitor",
    "developer-toolbox",
    "media-studio",
    "api-tools",
    "website-inspector",
    "quick-share",
    "internet-toolbox"
  ];

  for (const id of all40) assert.equal(example.has(id), true, id);
  for (const id of all40.filter(id => id !== "internet-toolbox"))
    assert.equal(publicIds.has(id), false, "legacy component leaked into catalog: " + id);
  for (const id of composites) assert.equal(publicIds.has(id), true, "missing composite: " + id);
});

test("Internet tools Part 10 addon packages are independently installable", async () => {
  for (const id of part10) {
    const parsed = await pkg.inspect(await example(id));
    assert.equal(parsed.manifest.id, id);
    assert.equal(parsed.manifest.version, id === "internet-toolbox" ? "1.1.0" : "1.2.0");
    assert.equal(require("semver").satisfies(require("../../package.json").version, parsed.manifest.core), true);
  }

  for (const id of ["share-clipboard", "temporary-file-share", "pastebin"]) {
    const parsed = await pkg.inspect(await example(id));
    assert.deepEqual(parsed.manifest.permissions, ["public:share"]);
    assert.ok(parsed.files.has("host.js"));
    assert.ok(parsed.files.has("models/ShareItem.js"));
    assert.ok(parsed.files.has("services/share-items.js"));
    assert.ok(parsed.files.has("assets/share-items.js"));
    assert.ok(parsed.files.has("assets/share-items-public.js"));
    assert.ok(parsed.files.has("views/public-share.ejs"));
  }

  const toolbox = await pkg.inspect(await example("internet-toolbox"));
  assert.deepEqual(toolbox.manifest.permissions, []);
  assert.equal(toolbox.manifest.native, undefined);
  assert.ok(toolbox.files.has("assets/internet-toolbox.js"));
});

test("Part 10 share service bounds expiry, size and download counts", () => {
  const service = read("examples/addons/_shared/services/share-items.js");
  const model = read("examples/addons/_shared/models/ShareItem.js");

  assert.equal(
    JSON.parse(read("examples/addons/quick-share/addon.json")).limits.find(item => item.key === "shareItems").default,
    100
  );
  assert.equal(
    JSON.parse(read("examples/addons/quick-share/addon.json")).limits.find(item => item.key === "clipboardFileBytes")
      .default,
    2097152
  );
  assert.equal(
    JSON.parse(read("examples/addons/quick-share/addon.json")).limits.find(item => item.key === "temporaryFileBytes")
      .default,
    10485760
  );
  assert.equal(
    JSON.parse(read("examples/addons/quick-share/addon.json")).limits.find(item => item.key === "shareExpiryMinutes")
      .default,
    43200
  );
  assert.equal(
    JSON.parse(read("examples/addons/quick-share/addon.json")).limits.find(item => item.key === "shareDownloadCount")
      .default,
    10000
  );
  assert.match(
    service,
    /findOneAndUpdate\(\s*availableFilter\(id\),\s*\{ \$inc: \{ downloads: 1 \} \},\s*\{ returnDocument: "after" \}/
  );
  assert.match(service, /publicShares\.set/);
  assert.match(model, /expiresAt/);
  assert.match(model, /maxDownloads/);
  assert.match(model, /downloads/);
  assert.match(model, /data: \{ type: Buffer, select: false \}/);
});

test("Part 10 native host separates authenticated management from public shares", () => {
  const host = read("examples/addons/_shared/native/share-items-host.js");

  assert.match(host, /api\.use\(auth/);
  assert.match(host, /manager\.allowed/);
  assert.match(host, /publicPages\.use\(rateLimit/);
  assert.match(host, /publicShares\.verifyPassword/);
  assert.match(host, /host\.libraries\.qrcode\.toDataURL/);
  assert.match(host, /application\/octet-stream/);
  assert.match(host, /Content-Security-Policy/);
  assert.match(host, /removeData: service\.removeData/);
});

test("Part 10 browser bundles parse and use current Metronic action conventions", () => {
  const owner = read("examples/addons/_shared/assets/share-items.js");
  const publicUi = read("examples/addons/_shared/assets/share-items-public.js");
  const toolbox = read("examples/addons/_shared/assets/internet-toolbox.js");

  assert.doesNotThrow(() => new Function(owner));
  assert.doesNotThrow(() => new Function(publicUi));
  assert.doesNotThrow(() => new Function(toolbox));

  assert.match(owner, /editingItem\?\.protected/);
  assert.match(owner, /passwordMode/);
  assert.match(owner, /App\.actionMenu/);
  assert.match(owner, /App\.confirm/);
  assert.match(owner, /App\.toast/);
  assert.match(owner, /btn btn-sm btn-primary/);
  assert.doesNotMatch(owner, /(^|[^.\w])confirm\(/m);
  assert.doesNotMatch(owner, /(^|[^.\w])alert\(/m);

  assert.match(publicUi, /textContent/);
  assert.match(publicUi, /appendHighlighted/);
  assert.doesNotMatch(publicUi, /innerHTML\s*=\s*(?:data|current)\./);

  assert.match(toolbox, /localStorage/);
  assert.match(toolbox, /favorites/);
  assert.match(toolbox, /recent/);
  assert.match(toolbox, /\/api\/addons/);
  assert.match(toolbox, /Network/);
  assert.match(toolbox, /Developer/);
  assert.match(toolbox, /Content/);
  assert.match(toolbox, /Share/);
});

test("Part 10 loaders are revision-aware and use addon-private assets", () => {
  const assets = {
    "share-clipboard": "share-items.js",
    "temporary-file-share": "share-items.js",
    pastebin: "share-items.js",
    "internet-toolbox": "internet-toolbox.js"
  };
  for (const [id, asset] of Object.entries(assets)) {
    const ui = read("examples/addons/" + id + "/ui.js");
    assert.match(ui, /AddonBundleRevisions/);
    assert.match(ui, new RegExp("/api/addons/" + id + "/assets/assets/" + asset.replace(".", "\\.")));
  }
});
