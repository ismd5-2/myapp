const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pkg = require("../../services/addons/package");
const example = require("../../services/addons/example");

const root = path.resolve(__dirname, "../..");
const read = file => localizedSource(fs.readFileSync(path.join(root, file), "utf8"));

test("40 Internet functions are consolidated into seven real composites plus Internet Toolbox", () => {
  const groups = require("../../services/addons/groups").list();
  const members = groups.flatMap(group => group.members);

  assert.equal(groups.length, 7);
  assert.equal(members.length, 39);
  assert.equal(new Set(members).size, 39);
  assert.ok(!members.includes("internet-toolbox"));

  const monitor = groups.find(group => group.id === "website-monitor");
  assert.deepEqual(monitor.members, ["uptime-monitor", "dns-ssl-monitor"]);

  assert.equal(example.publicHas("website-monitor"), true);
  assert.equal(example.publicHas("uptime-monitor"), false);
  assert.equal(example.publicHas("dns-ssl-monitor"), false);
  assert.equal(example.publicHas("internet-toolbox"), true);
});

test("Website Monitor is one installable addon package containing both monitor implementations", async () => {
  const parsed = await pkg.inspect(await example("website-monitor"));

  assert.equal(parsed.manifest.id, "website-monitor");
  assert.ok(parsed.files.has("components/uptime-monitor/host.js"));
  assert.ok(parsed.files.has("components/dns-ssl-monitor/host.js"));
  assert.ok(parsed.files.has("components/uptime-monitor/assets/uptime-monitor.js"));
  assert.ok(parsed.files.has("components/dns-ssl-monitor/assets/dns-ssl-monitor.js"));
  assert.ok(parsed.files.has("host.js"));
  assert.ok(parsed.files.has("assets/composite-ui.js"));
});

test("all real composite packages are valid installable addon ZIPs", async () => {
  for (const group of require("../../services/addons/groups").list()) {
    const parsed = await pkg.inspect(await example(group.id));
    assert.equal(parsed.manifest.id, group.id);
    for (const member of group.members)
      assert.ok(parsed.files.has("components/" + member + "/addon.json"), group.id + " missing " + member);
  }
});

test("Utility Library installs composites directly instead of installing virtual member groups", () => {
  const router = read("routers/addons.js");
  const view = read("views/themes/default/addons/examples.ejs");
  const library = read("public/js/addon-examples.js");

  assert.doesNotMatch(router, /addon\.group\.install/);
  assert.doesNotMatch(router, /pages\.get\("\/groups\/:id"/);
  assert.doesNotMatch(router, /examples\/:id\/enabled/);
  assert.match(router, /example\.publicHas\(req\.params\.id\)/);
  assert.match(view, /data-example-search/);
  assert.match(view, /d-flex flex-column gap-4/);
  assert.match(library, /form-check form-switch/);
  const i18n = require("../../services/i18n");
  for (const lang of ["vi", "en"]) {
    const html = require("ejs").render(view, { lang, t: key => i18n.translate(lang, key) });
    assert.match(html, lang === "vi" ? /Tìm tiện ích/ : /Search addons/);
    assert.ok(html.includes('placeholder="' + i18n.translate(lang, "addons.search") + '"'));
  }
});

test("composite migration backs up and removes old addon registrations", () => {
  const manager = read("services/addons/manager.js");
  const native = read("services/addons/native.js");
  const catalog = read("public/js/addon-catalog.js") + read("public/js/addon-manage.js");

  assert.match(manager, /async function migrateComposites/);
  assert.match(manager, /backups\.push\(\{ id: legacy\._id, backup: await backup\(legacy\) \}\)/);
  assert.match(manager, /Addon\.deleteMany\(\{ _id: \{ \$in: group\.members \} \}\)/);
  assert.match(manager, /fs\.rm\(path\.join\(root\(\), "packages", member\)/);
  assert.match(native, /await manager\.migrateComposites\(\)/);
  assert.match(catalog, /Hiện ở menu nhanh/);
  assert.match(catalog, /form-check form-switch/);
});
