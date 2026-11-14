/** Native addon isolation is tested in the same disposable app_ci database as the HTTP app. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const mongoose = require("mongoose");
const { ZipFile } = require("yazl");
const pkg = require("../../services/addons/package");
const manager = require("../../services/addons/manager");
const native = require("../../services/addons/native");
const Addon = require("../../models/Addon");
const UserAddon = require("../../models/UserAddon");

async function zip(files) {
  const archive = new ZipFile();
  for (const [name, contents] of Object.entries(files)) archive.addBuffer(Buffer.from(contents), name);
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    archive.outputStream.on("data", chunk => chunks.push(chunk));
    archive.outputStream.on("error", reject);
    archive.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  archive.end();
  return result;
}
function definition(version = "1.0.0", id = "lifecycle-probe") {
  return {
    apiVersion: 1,
    id,
    name: "Lifecycle probe",
    version,
    core: ">=1.2.3 <2.0.0",
    description: "Probe",
    entry: "server.js",
    ui: "ui.js",
    access: "user",
    permissions: [],
    settings: [],
    native: {
      entry: "host.js",
      routes: [
        { prefix: `/api/addons/${id}`, export: "api", public: false },
        { prefix: "/share/lifecycle-probe", export: "publicPages", public: true }
      ]
    },
    display: {
      template: "views/page.ejs",
      assets: ["assets/page.js", "assets/page.css", "assets/public.js"],
      publicAssets: ["assets/public.js"],
      styles: ["assets/page.css"]
    }
  };
}
async function sample(version = "1.0.0", { invalid = false, id = "lifecycle-probe" } = {}) {
  const manifest = definition(version, id);
  return zip({
    "addon.json": JSON.stringify(manifest),
    "server.js": "exports.handle = () => ({ok:true});",
    "ui.js": "/* addon owns its UI */",
    "middleware/version.js": `module.exports = (req,res,next) => { res.set('X-Addon-Version', '${version}'); next(); };`,
    "models/Item.js": "module.exports = host => host.model('Item', new host.mongoose.Schema({ value: String }));",
    "host.js": invalid
      ? "module.exports = () => ({});"
      : `module.exports = host => {
      const state = globalThis.__addonProbe;
      const Item = require('./models/Item')(host);
      const api = host.express.Router();
      api.use(require('./middleware/version'));
      api.get('/', async (req,res) => res.apiSuccess({ version: '${version}', base: req.baseUrl, query: req.query.q, count: await Item.countDocuments() }));
      api.post('/', async (req,res) => res.apiSuccess(await Item.create({value:req.body.value})));
      api.get('/slow', async (req,res) => { await new Promise(resolve => { state.release = resolve; state.ready(); }); res.apiSuccess({done:true}); });
      const publicPages = host.express.Router();
      publicPages.get('/', (req,res) => res.send('public probe'));
      let timer;
      return { api, publicPages,
        init() { state.started++; timer = setInterval(() => state.ticks++, 1000); timer.unref(); },
        stop() { clearInterval(timer); state.stopped++; },
        removeData() { return Item.deleteMany({}); }
      };
    };`,
    "views/page.ejs": "<p data-custom-template>Custom template: <%= addon.name %></p>",
    "assets/page.js": "/* private browser bundle */",
    "assets/page.css": ".addon-probe { color: #123456; }",
    "assets/public.js": "/* public browser bundle */"
  });
}
async function install(archive, actor) {
  const parsed = await pkg.inspect(archive);
  await require("../../services/addons/governance").approve(parsed, actor, { allowNative: true });
  return manager.install({ archive: archive.toString("base64"), digest: parsed.digest }, actor);
}
function imported(directory) {
  return Object.keys(require.cache).some(file => file.startsWith(directory + path.sep));
}

module.exports = async ({ base, authorized, actor }) => {
  const previousRoot = process.env.ADDON_ROOT;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "native-addons-"));
  process.env.ADDON_ROOT = root;
  const state = (globalThis.__addonProbe = { started: 0, stopped: 0, ticks: 0 });
  const request = (suffix, options = {}) => fetch(base + suffix, { headers: authorized, ...options });
  const modelName = "lifecycle-probe:Item";
  try {
    const archive = await sample();
    await manager.inspect(archive.toString("base64"));
    assert.equal(state.started, 0);
    assert.equal(mongoose.models[modelName], undefined);
    const doc = await install(archive, actor);
    const directory = manager.directory(doc._id, doc.digest);
    assert.equal(doc.enabled, false);
    assert.equal(imported(directory), false, "installation validation unloads disabled code");
    assert.equal(mongoose.models[modelName], undefined);
    assert.equal((await request("/api/addons/lifecycle-probe")).status, 404);
    assert.equal((await fetch(base + "/share/lifecycle-probe")).status, 404);
    assert.equal((await request("/api/addons/lifecycle-probe/assets/assets/page.js")).status, 404);

    await manager.enabled(doc._id, true);
    assert.equal(state.started, 1);
    assert.ok(mongoose.models[modelName]);
    assert.equal(imported(directory), true);
    let response = await request("/api/addons/lifecycle-probe?q=preserved");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Addon-Version"), "1.0.0");
    const mounted = (await response.json()).data;
    assert.equal(mounted.query, "preserved");
    assert.equal(mounted.base, "/api/addons/lifecycle-probe");
    assert.equal((await fetch(base + "/api/addons/lifecycle-probe")).status, 401);
    assert.equal((await fetch(base + "/share/lifecycle-probe")).status, 200);
    assert.equal((await request("/api/addons/lifecycle-probe/assets/assets/page.js")).status, 200);
    assert.equal((await fetch(base + "/api/addons/lifecycle-probe/assets/assets/page.js")).status, 404);
    assert.equal((await fetch(base + "/api/addons/lifecycle-probe/assets/assets/public.js")).status, 200);
    assert.equal((await request("/api/addons/lifecycle-probe/assets/host.js")).status, 404);
    response = await request("/api/addons/lifecycle-probe", {
      method: "POST",
      body: JSON.stringify({ value: "retain me" })
    });
    assert.equal(response.status, 200);

    response = await request("/api/admin/addons/lifecycle-probe/presentation", {
      method: "POST",
      body: JSON.stringify({
        presentation: {
          name: "Custom <name>",
          description: "Own description",
          html: "<h2>Own introduction</h2><script>bad()</script>"
        }
      })
    });
    assert.equal(response.status, 200);
    response = await request("/addons/lifecycle-probe");
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Custom &lt;name&gt;/);
    assert.match(html, /Own introduction/);
    assert.match(html, /data-custom-template/);
    assert.match(html, /assets\/assets\/page.css/);
    assert.doesNotMatch(html, /bad\(\)/);

    const conflict = await sample("1.0.0", { id: "conflict-probe" });
    await assert.rejects(install(conflict, actor), error => error.i18nKey === "addons.route_conflict");
    assert.equal(await Addon.exists({ _id: "conflict-probe" }), null);
    await assert.rejects(install(await sample("1.1.0", { invalid: true }), actor), /router export/);
    assert.equal((await manager.get(doc._id)).manifest.version, "1.0.0");
    assert.equal((await request("/api/addons/lifecycle-probe")).headers.get("X-Addon-Version"), "1.0.0");

    await install(await sample("1.1.0"), actor);
    assert.equal(imported(directory), false, "replacement removes the original module cache");
    response = await request("/api/addons/lifecycle-probe");
    assert.equal(response.headers.get("X-Addon-Version"), "1.1.0");
    assert.equal((await response.json()).data.count, 1);
    await manager.rollback(doc._id);
    assert.equal((await request("/api/addons/lifecycle-probe")).headers.get("X-Addon-Version"), "1.0.0");

    // Restart restores only enabled packages and their scheduler hooks.
    await native.stop();
    assert.equal(mongoose.models[modelName], undefined);
    await native.init();
    assert.ok(mongoose.models[modelName]);
    const ready = new Promise(resolve => {
      state.ready = resolve;
    });
    const slow = request("/api/addons/lifecycle-probe/slow");
    await ready;
    let disabled = false;
    const disabling = manager.enabled(doc._id, false).then(() => {
      disabled = true;
    });
    for (let attempt = 0; attempt < 100 && (await manager.get(doc._id)).enabled; attempt++)
      await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal((await manager.get(doc._id)).enabled, false);
    assert.equal(disabled, false, "disable drains the in-flight native response");
    assert.equal((await fetch(base + "/share/lifecycle-probe")).status, 404);
    state.release();
    assert.equal((await slow).status, 200);
    await disabling;
    assert.equal(mongoose.models[modelName], undefined);
    assert.equal(imported(directory), false);
    assert.equal(
      Object.values(require.cache).some(module =>
        module.children.some(child => child.filename?.startsWith(directory + path.sep))
      ),
      false,
      "unloaded packages are released from parent module references"
    );
    const starts = state.started;
    await native.init();
    assert.equal(state.started, starts, "disabled packages stay unloaded after restart");

    await fs.rm(path.join(directory, ".archive.zip"));
    const removed = await manager.uninstall(doc._id, { confirmation: doc._id });
    await assert.rejects(fs.stat(path.join(root, "packages", doc._id)), { code: "ENOENT" });
    const snapshot = JSON.parse(await manager.downloadBackup(removed.backup));
    assert.equal((await pkg.inspect(await manager.downloadBackup(snapshot.archive))).manifest.version, "1.0.0");
    assert.equal(removed.dataRetained, true);
    await install(archive, actor);
    await manager.enabled(doc._id, true);
    response = await request("/api/addons/lifecycle-probe");
    assert.equal((await response.json()).data.count, 1, "reinstall uses the same scoped collection");
    await manager.enabled(doc._id, false);
    await manager.uninstall(doc._id, { confirmation: doc._id, deleteData: true });
    assert.equal(await mongoose.connection.collection("addon_lifecycle-probe_item").countDocuments(), 0);

    // The official legacy QR package keeps its old Mongo collection, settings and menu pins.
    const files = {};
    for (const name of ["addon.json", "server.js", "ui.js"])
      files[name] = await fs.readFile(path.join(__dirname, "../fixtures/addons/legacy-qr-studio", name + ".txt"));
    const old = await install(await zip(files), actor);
    await fs.rm(path.join(manager.directory(old._id, old.digest), ".archive.zip"));
    await Addon.updateOne(
      { _id: old._id },
      { $set: { enabled: true, access: "moderator", presentation: { name: "Preserved QR" } } }
    );
    await UserAddon.create({ user: actor, addon: old._id, enabled: true });
    const item = {
      owner: actor,
      addon: "qr-studio",
      publicId: "legacy-native-probe",
      title: "Legacy QR",
      type: "link",
      content: { url: "https://example.invalid" },
      active: true,
      scanCount: 0,
      uniqueScanCount: 0,
      fileIds: []
    };
    await mongoose.connection.collection("addonqrcodes").insertOne(item);
    await native.init();
    await assert.rejects(manager.get(old._id), error => error.statusCode === 404);
    const migrated = await manager.get("media-studio");
    assert.equal(migrated.manifest.version, require("../../examples/addons/media-studio/addon.json").version);
    assert.ok(migrated.manifest.native);
    assert.equal(migrated.enabled, true);
    assert.equal(migrated.access, "moderator");
    assert.equal(migrated.presentation.name, "Preserved QR");
    assert.equal((await UserAddon.findOne({ addon: "media-studio", user: actor })).enabled, true);
    assert.equal(await UserAddon.findOne({ addon: old._id, user: actor }), null);
    assert.equal(await mongoose.connection.collection("addonqrcodes").countDocuments({ publicId: item.publicId }), 1);
    const legacySnapshot = JSON.parse(await manager.downloadBackup(migrated.lastBackup));
    assert.equal(legacySnapshot.addon._id, "qr-studio");
    assert.equal(
      (await pkg.inspect(await manager.downloadBackup(legacySnapshot.archive))).manifest.version,
      require("../../examples/addons/qr-studio/addon.json").version
    );
    assert.equal((await request("/api/addons/qr-studio/items")).status, 404);
    assert.equal((await request("/api/addons/media-studio/qr/items")).status, 200);
    await manager.enabled("media-studio", false);
    await manager.uninstall("media-studio", { confirmation: "media-studio", deleteData: true });
  } finally {
    state.release?.();
    await native.stop();
    await Addon.deleteMany({ _id: { $in: ["lifecycle-probe", "conflict-probe", "qr-studio", "media-studio"] } });
    await UserAddon.deleteMany({ addon: { $in: ["lifecycle-probe", "conflict-probe", "qr-studio", "media-studio"] } });
    delete globalThis.__addonProbe;
    if (previousRoot === undefined) delete process.env.ADDON_ROOT;
    else process.env.ADDON_ROOT = previousRoot;
    await fs.rm(root, { recursive: true, force: true });
  }
};
module.exports.zip = zip;
