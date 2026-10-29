const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const prettier = require("prettier");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");
const AppError = require("../../services/appError");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Internet tools Part 5 addon packages are self-contained installable examples", async () => {
  for (const id of ["timestamp-converter", "cron-expression", "regex-tester", "code-formatter"]) {
    assert.equal(example.has(id), true);
    const parsed = await pkg.inspect(await example(id));
    assert.equal(parsed.manifest.id, id);
    assert.equal(parsed.manifest.version, id === "code-formatter" ? "1.1.0" : "1.0.0");
    assert.equal(require("semver").satisfies(require("../../package.json").version, parsed.manifest.core), true);
    assert.deepEqual(parsed.manifest.permissions, []);
    assert.ok(parsed.files.has("assets/developer-tools.js"));
  }

  const formatterPackage = await pkg.inspect(await example("code-formatter"));
  assert.equal(formatterPackage.manifest.native.entry, "host.js");
  assert.equal(formatterPackage.manifest.native.routes[0].prefix, "/api/addons/internet-tools/code-formatter");
  assert.ok(formatterPackage.files.has("host.js"));
  assert.ok(formatterPackage.files.has("routers/codeFormatter.js"));
  assert.ok(formatterPackage.files.has("services/codeFormatter.js"));
});

test("Code Formatter keeps Prettier and bounded conservative minifiers inside the addon", async () => {
  const factory = require("../../examples/addons/code-formatter/services/codeFormatter");
  const formatter = factory({
    libraries: { prettier },
    services: { AppError }
  });

  const js = await formatter.format("const x={a:1,b:2};", "javascript");
  assert.match(js, /const x = \{ a: 1, b: 2 \};/);

  assert.equal(formatter.minifyCss("/* x */ body { color: red; }"), "body{color:red}");
  assert.equal(
    formatter.minifyHtml("<div>  Hello </div>\n<!-- remove --><span> World </span>"),
    "<div> Hello </div><span> World </span>"
  );
  assert.equal(await formatter.minify("const a = 1;\n\nconst b = 2;", "javascript"), "const a = 1;\nconst b = 2;");
  await assert.rejects(formatter.minify("x".repeat(formatter.MAX_CODE_BYTES + 1), "css"));
});

test("Part 5 browser bundle parses and exposes timestamp, cron, regex and formatter workflows", () => {
  const ui = read("examples/addons/_shared/assets/developer-tools.js");
  assert.doesNotThrow(() => new Function(ui));

  assert.match(ui, /Intl\.DateTimeFormat/);
  assert.match(ui, /unixSeconds/);
  assert.match(ui, /cronField/);
  assert.match(ui, /nextCronRuns/);
  assert.match(ui, /dayWildcard/);
  assert.match(ui, /dayMatch \|\| weekdayMatch/);
  assert.match(ui, /new RegExp/);
  assert.match(ui, /captures/);
  assert.match(ui, /\/api\/addons\/internet-tools\/code-formatter/);
  assert.match(ui, /App\.actionMenu/);
  assert.match(ui, /App\.toast/);
});

test("Part 5 loaders use revisioned addon assets instead of core public JavaScript", () => {
  for (const id of ["timestamp-converter", "cron-expression", "regex-tester", "code-formatter"]) {
    const loader = read("examples/addons/" + id + "/ui.js");
    assert.match(loader, /AddonBundleRevisions/);
    assert.match(loader, new RegExp("/api/addons/" + id + "/assets/assets/developer-tools\\.js"));
    assert.doesNotMatch(loader, /\/js\/developer-tools\.js/);
  }
});

test("Code Formatter native route is addon-owned and uses host-provided Prettier", () => {
  const manifest = JSON.parse(read("examples/addons/code-formatter/addon.json"));
  const host = read("examples/addons/code-formatter/host.js");
  const router = read("examples/addons/code-formatter/routers/codeFormatter.js");
  const service = read("examples/addons/code-formatter/services/codeFormatter.js");
  const native = read("services/addons/native.js");

  assert.equal(manifest.native.routes[0].public, false);
  assert.match(host, /services\/codeFormatter/);
  assert.match(router, /rateLimit/);
  assert.match(router, /formatter\[action\]/);
  assert.equal(
    JSON.parse(read("examples/addons/code-formatter/addon.json")).limits.find(item => item.key === "codeBytes").default,
    524288
  );
  assert.match(service, /host\.libraries\.prettier/);
  assert.match(service, /prettier\.format/);
  assert.match(native, /get prettier\(\)/);
});
