/** Runs within the disposable Mongo fixture; no mail, push or external network is used. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { ZipFile } = require("yazl");
const manager = require("../../services/addons/manager");
const Addon = require("../../models/Addon");
const AddonData = require("../../models/AddonData");
const UserAddon = require("../../models/UserAddon");
const pkg = require("../../services/addons/package");
async function updatedZip(parsed, version) {
  const zip = new ZipFile();
  for (const [name, value] of parsed.files)
    zip.addBuffer(name === "addon.json" ? Buffer.from(JSON.stringify({ ...parsed.manifest, version })) : value, name);
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    zip.outputStream.on("data", chunk => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
  zip.end();
  return result;
}
module.exports = async ({ base, authorized, actor }) => {
  const oldRoot = process.env.ADDON_ROOT;
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "addon-lifecycle-"));
  process.env.ADDON_ROOT = temp;
  try {
    await Promise.all([Addon.init(), AddonData.init(), UserAddon.init(), require("../../models/AddonLock").init()]);
    const sample = await require("../../services/addons/example")();
    const parsed = await pkg.inspect(sample);
    const archive = sample.toString("base64");
    const inspected = await manager.inspect(archive);
    assert.equal(inspected.installedVersion, null);
    const item = { archive, digest: parsed.digest, trusted: true };
    await assert.rejects(manager.install({ ...item, trusted: false }, actor), error => error.statusCode === 400);
    await assert.rejects(manager.install({ ...item, digest: "wrong" }, actor), error => error.statusCode === 400);
    assert.equal((await manager.install(item, actor)).enabled, false);
    await assert.rejects(
      manager.execute("personal-notes", { user: { id: "one", role: "user" }, body: { action: "load" } }),
      error => error.statusCode === 404
    );
    await manager.enabled("personal-notes", true);
    await manager.configure("personal-notes", { heading: "Configured" });
    await manager.execute("personal-notes", {
      user: { id: "one", role: "user" },
      body: { action: "save", text: "private note" }
    });
    assert.equal(
      (await manager.execute("personal-notes", { user: { id: "two", role: "user" }, body: { action: "load" } })).text,
      ""
    );
    const nextZip = await updatedZip(parsed, "1.1.0");
    const next = await pkg.inspect(nextZip);
    const updated = await manager.install(
      { archive: nextZip.toString("base64"), digest: next.digest, trusted: true },
      actor
    );
    assert.equal(updated.manifest.version, "1.1.0");
    assert.equal(updated.settings.heading, "Configured");
    const snapshot = JSON.parse(await manager.downloadBackup(updated.lastBackup));
    assert.equal(snapshot.data[0].values.note, "private note");
    assert.equal((await manager.rollback("personal-notes")).manifest.version, "1.0.0");
    assert.equal(
      (await manager.execute("personal-notes", { user: { id: "one", role: "user" }, body: { action: "load" } })).text,
      "private note"
    );
    const guest = await fetch(base + "/api/admin/addons");
    assert.equal(guest.status, 401);
    const listing = await fetch(base + "/api/admin/addons", { headers: authorized });
    assert.equal(listing.status, 200);
    const csrf = await fetch(base + "/api/admin/addons/personal-notes/enabled", {
      method: "POST",
      headers: { cookie: authorized.cookie, "content-type": "application/json" },
      body: JSON.stringify({ enabled: false })
    });
    assert.equal(csrf.status, 403);
    const initialCatalog = await fetch(base + "/api/addons", { headers: authorized });
    const initialCatalogData = (await initialCatalog.json()).data;
    assert.equal(initialCatalogData.find(item => item.id === "personal-notes").userEnabled, false);

    const managePage = await fetch(base + "/addons/manage", { headers: authorized });
    assert.equal(managePage.status, 200);
    assert.match(await managePage.text(), /data-addon-manage/);

    const page = await fetch(base + "/addons/personal-notes", { headers: authorized });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /data-addon-page="personal-notes"/);

    const openedPreference = await UserAddon.findOne({ user: actor, addon: "personal-notes" }).lean();
    assert.equal(openedPreference.enabled, true);

    const openedCatalog = await fetch(base + "/api/addons", { headers: authorized });
    const openedCatalogData = (await openedCatalog.json()).data;
    assert.equal(openedCatalogData.find(item => item.id === "personal-notes").userEnabled, true);

    const noCsrfPreference = await fetch(base + "/api/addons/personal-notes/enabled", {
      method: "POST",
      headers: { cookie: authorized.cookie, "content-type": "application/json" },
      body: JSON.stringify({ enabled: false })
    });
    assert.equal(noCsrfPreference.status, 403);

    const disabledPreference = await fetch(base + "/api/addons/personal-notes/enabled", {
      method: "POST",
      headers: authorized,
      body: JSON.stringify({ enabled: false })
    });
    assert.equal(disabledPreference.status, 200);
    assert.equal((await disabledPreference.json()).data.enabled, false);
    assert.equal((await UserAddon.findOne({ user: actor, addon: "personal-notes" }).lean()).enabled, false);

    const reopenedPage = await fetch(base + "/addons/personal-notes", { headers: authorized });
    assert.equal(reopenedPage.status, 200);
    assert.equal((await UserAddon.findOne({ user: actor, addon: "personal-notes" }).lean()).enabled, true);
    await assert.rejects(
      manager.uninstall("personal-notes", { confirmation: "personal-notes" }),
      error => error.statusCode === 409
    );
    await manager.enabled("personal-notes", false);
    await assert.rejects(manager.asset("personal-notes", { role: "user" }), error => error.statusCode === 404);
    const removed = await manager.uninstall("personal-notes", { confirmation: "personal-notes" });
    assert.equal(removed.dataRetained, true);
    assert.equal(await UserAddon.countDocuments({ addon: "personal-notes" }), 0);
    await manager.install(item, actor);
    await manager.enabled("personal-notes", true);
    assert.equal(
      (await manager.execute("personal-notes", { user: { id: "one", role: "user" }, body: { action: "load" } })).text,
      "private note"
    );
    await manager.enabled("personal-notes", false);
    await assert.rejects(
      manager.uninstall("personal-notes", { confirmation: "wrong", deleteData: true }),
      error => error.statusCode === 400
    );
    await manager.uninstall("personal-notes", { confirmation: "personal-notes", deleteData: true });
    assert.equal(await AddonData.countDocuments({ addon: "personal-notes" }), 0);
    let unlock;
    const first = manager.withLock(
      "test-locked",
      () =>
        new Promise(resolve => {
          unlock = resolve;
        })
    );
    while (!unlock) await new Promise(resolve => setImmediate(resolve));
    try {
      await assert.rejects(
        manager.withLock("test-locked", async () => {}),
        error => error.statusCode === 409
      );
    } finally {
      unlock();
      await first;
    }
  } finally {
    if (oldRoot === undefined) delete process.env.ADDON_ROOT;
    else process.env.ADDON_ROOT = oldRoot;
    await fs.rm(temp, { recursive: true, force: true });
  }
};
