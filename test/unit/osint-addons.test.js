const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const osint = require("../../examples/addons/_shared/osint");
const queue = require("../../services/jobQueue");
const createJobs = require("../../services/addons/jobs");
const examples = require("../../services/addons/example");
const pkg = require("../../services/addons/package");

test("OSINT input cannot become options, commands, URLs or private domain targets", () => {
  assert.equal(osint.validateTarget("sherlock", "username", "quang_it"), "quang_it");
  assert.equal(osint.validateTarget("amass", "domain", "QuangIT.pro"), "quangit.pro");
  assert.equal(osint.validateTarget("epieos", "phone", "+84901234567"), "+84901234567");
  for (const target of [
    "--help",
    "https://example.com",
    "x;id",
    "localhost",
    "127.0.0.1",
    "x.internal",
    "x.local",
    "-x.com",
    "a.com\n--active"
  ]) {
    assert.throws(() => osint.validateTarget("amass", "domain", target));
  }
  assert.throws(() => osint.validateTarget("sherlock", "domain", "x.com"));
  assert.throws(() => osint.validateTarget("sherlock", "username", "user;id"));
});
test("OSINT endpoints are exact internal service names or official Epieos HTTPS", () => {
  assert.equal(osint.endpoint("sherlock", "http://osint-sherlock:8765/").host, "osint-sherlock:8765");
  assert.equal(osint.endpoint("epieos", "https://api.epieos.com/v1/lookup").hostname, "api.epieos.com");
  for (const url of [
    "http://127.0.0.1/",
    "https://epieos.com.evil.com/",
    "http://epieos.com/",
    "https://user:pass@epieos.com/",
    "https://epieos.com:8443/",
    "https://epieos.com/?token=x"
  ])
    assert.throws(() => osint.endpoint("epieos", url));
  assert.throws(() => osint.endpoint("amass", "http://osint-sherlock:8765/"));
});
test("provider response limits and HTTP failure are enforced before persistence", async () => {
  await assert.rejects(osint.boundedJson(new Response("abcdef"), 4), /limit/);
  await assert.rejects(osint.boundedJson(new Response("private detail", { status: 401 })), /worker_http_401/);
  assert.deepEqual(await osint.boundedJson(new Response('{"entries":[]}')), { entries: [] });
});
test("scoped job handlers abort on release and cannot unregister another registration", async () => {
  const jobs = createJobs("osint-sherlock", { jobsPerMinute: 3 });
  let signal;
  const name = jobs.register("scan", async (_, ctx) => {
    signal = ctx.signal;
    return "ok";
  });
  assert.equal(name, "addon.osint-sherlock.scan");
  assert(queue.registered().includes(name));
  assert.throws(() => jobs.register("scan", async () => {}));
  assert.throws(() => jobs.register("core.echo", async () => {}));
  assert.equal(
    queue.unregister(name, () => {}),
    false
  );
  jobs.release();
  assert(!queue.registered().includes(name));
  assert.equal(signal, undefined);
});
test("all five packages are catalogued, standalone, admin by default and core compatible", async () => {
  const catalog = await examples.list();
  for (const tool of ["sherlock", "spiderfoot", "epieos", "theharvester", "amass"]) {
    const id = "osint-" + tool;
    assert(catalog.some(item => item.id === id));
    const manifest = await examples.manifest(id);
    assert.equal(manifest.access, "admin");
    assert(manifest.permissions.includes("jobs:enqueue"));
    const archive = await examples(id);
    assert(archive.length > 1000);
    // The normal inspector validates all bundled entry/UI/view files.
    const result = await pkg.inspect(archive);
    assert.equal(result.manifest.id, id);
  }
});
test("OSINT frontend strings have managed vi/en parity and no polling loop", () => {
  const root = path.resolve(__dirname, "../..");
  const vi = JSON.parse(fs.readFileSync(path.join(root, "locales/vi.json"))).osint;
  const en = JSON.parse(fs.readFileSync(path.join(root, "locales/en.json"))).osint;
  assert.deepEqual(Object.keys(vi).sort(), Object.keys(en).sort());
  const ui = fs.readFileSync(path.join(root, "examples/addons/_shared/osint-ui.js"), "utf8");
  assert.match(ui, /App\.t/);
  assert.doesNotMatch(ui, /setInterval/);
  assert.match(ui, /off\("osint:changed"/);
  assert.match(ui, /preventDefault/);
});
