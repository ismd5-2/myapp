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
const AddonPublicShare = require("../../models/AddonPublicShare");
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
    await Promise.all([
      Addon.init(),
      AddonData.init(),
      UserAddon.init(),
      AddonPublicShare.init(),
      require("../../models/AddonLock").init()
    ]);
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
      manager.execute("personal-notes", { user: { id: "one", role: "user" }, body: { action: "list" } }),
      error => error.statusCode === 404
    );
    await manager.enabled("personal-notes", true);
    await manager.configure("personal-notes", { heading: "Configured" });

    await AddonData.create({
      _id: "personal-notes:legacy-user",
      addon: "personal-notes",
      owner: "legacy-user",
      values: { note: "legacy single note" },
      revision: 1
    });
    const migrated = await manager.execute("personal-notes", {
      user: { id: "legacy-user", role: "user" },
      body: { action: "list" }
    });
    assert.equal(migrated.notes.length, 1);
    const migratedData = await AddonData.findById("personal-notes:legacy-user").lean();
    assert.equal(Object.hasOwn(migratedData.values, "note"), false);
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: "legacy-user", role: "user" },
          body: { action: "get", id: migrated.notes[0].id }
        })
      ).text,
      "legacy single note"
    );

    const firstNote = await manager.execute("personal-notes", {
      user: { id: "one", role: "user" },
      body: {
        action: "save",
        title: "First note",
        text: "private note",
        images: [],
        passwordMode: "keep"
      }
    });
    assert.match(firstNote.id, /^[a-f0-9]{32}$/);

    const oneList = await manager.execute("personal-notes", {
      user: { id: "one", role: "user" },
      body: { action: "list" }
    });
    assert.equal(oneList.heading, "Configured");
    assert.equal(oneList.notes.length, 1);
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: "one", role: "user" },
          body: { action: "get", id: firstNote.id }
        })
      ).text,
      "private note"
    );
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: "two", role: "user" },
          body: { action: "list" }
        })
      ).notes.length,
      0
    );

    const tinyImage =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZrGQAAAAASUVORK5CYII=";
    const lockedNote = await manager.execute("personal-notes", {
      user: { id: "one", role: "user" },
      body: {
        action: "save",
        title: "Locked note",
        text: "secret text",
        images: [tinyImage],
        passwordMode: "set",
        newPassword: "note-password"
      }
    });
    assert.equal(lockedNote.locked, true);
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: "one", role: "user" },
          body: { action: "get", id: lockedNote.id }
        })
      ).error,
      "PASSWORD_REQUIRED"
    );
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: "one", role: "user" },
          body: { action: "get", id: lockedNote.id, password: "wrong-password" }
        })
      ).error,
      "PASSWORD_INVALID"
    );
    const unlocked = await manager.execute("personal-notes", {
      user: { id: "one", role: "user" },
      body: { action: "get", id: lockedNote.id, password: "note-password" }
    });
    assert.equal(unlocked.text, "secret text");
    assert.deepEqual(unlocked.images, [tinyImage]);

    const gallery = await manager.execute("personal-notes", {
      user: { id: "one", role: "user" },
      body: {
        action: "save",
        title: "Gallery",
        text: "ten images",
        images: Array(10).fill(tinyImage),
        passwordMode: "keep"
      }
    });
    assert.equal(gallery.imageCount, 10);
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: "one", role: "user" },
          body: {
            action: "save",
            title: "Too many images",
            text: "",
            images: Array(11).fill(tinyImage),
            passwordMode: "keep"
          }
        })
      ).error,
      "IMAGE_LIMIT"
    );

    const shared = await manager.execute("personal-notes", {
      user: { id: "one", role: "user" },
      body: { action: "share", id: firstNote.id, slug: "first-custom-link" }
    });
    assert.equal(shared.slug, "first-custom-link");
    assert.equal(await AddonPublicShare.countDocuments({ addon: "personal-notes" }), 1);

    const publicPage = await fetch(base + "/share/personal-notes/first-custom-link");
    assert.equal(publicPage.status, 200);
    const publicHtml = await publicPage.text();
    assert.match(publicHtml, /private note/);
    assert.match(publicHtml, /Chỉ xem|Read only/);
    assert.doesNotMatch(publicHtml, /data-addon-mount/);

    const secondNote = await manager.execute("personal-notes", {
      user: { id: "two", role: "user" },
      body: {
        action: "save",
        title: "Other user note",
        text: "other",
        images: [],
        passwordMode: "keep"
      }
    });
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: "two", role: "user" },
          body: { action: "share", id: secondNote.id, slug: "first-custom-link" }
        })
      ).error,
      "SHARE_SLUG_TAKEN"
    );
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: "one", role: "user" },
          body: { action: "share", id: gallery.id, slug: "first-custom-link" }
        })
      ).error,
      "SHARE_SLUG_TAKEN"
    );
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: "one", role: "user" },
          body: { action: "share", id: gallery.id, slug: "Bad Link" }
        })
      ).error,
      "INVALID_SHARE_SLUG"
    );
    assert.equal(
      (
        await fetch(base + "/share/personal-notes/first-custom-link", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: "attempted edit" })
        })
      ).status,
      404
    );

    const renamedShare = await manager.execute("personal-notes", {
      user: { id: "one", role: "user" },
      body: { action: "share", id: firstNote.id, slug: "renamed-note-link" }
    });
    assert.equal(renamedShare.slug, "renamed-note-link");
    assert.equal((await fetch(base + "/share/personal-notes/first-custom-link")).status, 404);
    assert.equal((await fetch(base + "/share/personal-notes/renamed-note-link")).status, 200);

    await manager.execute("personal-notes", {
      user: { id: "one", role: "user" },
      body: {
        action: "save",
        id: firstNote.id,
        title: "First note",
        text: "updated public text",
        images: [],
        passwordMode: "keep"
      }
    });
    assert.match(await (await fetch(base + "/share/personal-notes/renamed-note-link")).text(), /updated public text/);

    const lockedShare = await manager.execute("personal-notes", {
      user: { id: "one", role: "user" },
      body: {
        action: "share",
        id: lockedNote.id,
        password: "note-password",
        slug: "locked-public-note"
      }
    });
    assert.equal(lockedShare.shared, true);
    const lockedPublicPage = await fetch(base + "/share/personal-notes/locked-public-note");
    assert.equal(lockedPublicPage.status, 200);
    assert.match(await lockedPublicPage.text(), /secret text/);
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: "one", role: "user" },
          body: { action: "unshare", id: lockedNote.id, password: "note-password" }
        })
      ).shared,
      false
    );
    assert.equal((await fetch(base + "/share/personal-notes/locked-public-note")).status, 404);

    const nextZip = await updatedZip(parsed, "2.2.0");
    const next = await pkg.inspect(nextZip);
    const updated = await manager.install(
      { archive: nextZip.toString("base64"), digest: next.digest, trusted: true },
      actor
    );
    assert.equal(updated.manifest.version, "2.2.0");
    assert.equal(updated.settings.heading, "Configured");
    const snapshot = JSON.parse(await manager.downloadBackup(updated.lastBackup));
    const ownerSnapshot = snapshot.data.find(item => item.owner === "one");
    assert.ok(ownerSnapshot);
    assert.ok(Array.isArray(ownerSnapshot.values.index));
    assert.ok(Object.values(ownerSnapshot.values).some(value => value?.body === "updated public text"));
    assert.equal((await manager.rollback("personal-notes")).manifest.version, "2.1.0");
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: "one", role: "user" },
          body: { action: "get", id: firstNote.id }
        })
      ).text,
      "updated public text"
    );
    assert.equal((await fetch(base + "/share/personal-notes/renamed-note-link")).status, 200);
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

    const largeImage = "data:image/jpeg;base64," + "A".repeat(70 * 1024);
    const largePayload = await fetch(base + "/api/addons/personal-notes/run", {
      method: "POST",
      headers: authorized,
      body: JSON.stringify({
        action: "save",
        title: "HTTP image note",
        text: "payload above the default addon request limit",
        images: [largeImage],
        passwordMode: "keep"
      })
    });
    assert.equal(largePayload.status, 200, "storage:large addons accept an image payload above 64 KiB");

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
    assert.ok((await AddonPublicShare.countDocuments({ addon: "personal-notes" })) > 0);
    assert.equal((await fetch(base + "/share/personal-notes/renamed-note-link")).status, 404);
    await manager.install(item, actor);
    await manager.enabled("personal-notes", true);
    assert.equal((await fetch(base + "/share/personal-notes/renamed-note-link")).status, 200);
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: "one", role: "user" },
          body: { action: "get", id: firstNote.id }
        })
      ).text,
      "updated public text"
    );
    await manager.enabled("personal-notes", false);
    await assert.rejects(
      manager.uninstall("personal-notes", { confirmation: "wrong", deleteData: true }),
      error => error.statusCode === 400
    );
    await manager.uninstall("personal-notes", { confirmation: "personal-notes", deleteData: true });
    assert.equal(await AddonData.countDocuments({ addon: "personal-notes" }), 0);
    assert.equal(await AddonPublicShare.countDocuments({ addon: "personal-notes" }), 0);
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
