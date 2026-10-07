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
const AddonQrCode = require("../helpers/addon-source").model("qr-studio", "AddonQrCode");
const AddonQrScan = require("../helpers/addon-source").model("qr-studio", "AddonQrScan");
const AddonQrFile = require("../helpers/addon-source").model("qr-studio", "AddonQrFile");
const pkg = require("../../services/addons/package");

function csrfHeaders(response) {
  const values =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie") || ""];
  const cookies = values.filter(Boolean).map(value => value.split(";")[0]);
  const tokenCookie = cookies.find(value => value.startsWith("csrf_token="));
  assert.ok(tokenCookie, "public page issues a CSRF cookie");
  return {
    cookie: cookies.join("; "),
    "content-type": "application/json",
    "x-csrf-token": decodeURIComponent(tokenCookie.slice("csrf_token=".length))
  };
}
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
  const ownerOne = String(actor);
  const oldRoot = process.env.ADDON_ROOT;
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "addon-lifecycle-"));
  process.env.ADDON_ROOT = temp;
  try {
    await Promise.all([
      Addon.init(),
      AddonData.init(),
      UserAddon.init(),
      AddonPublicShare.init(),
      AddonQrCode.init(),
      AddonQrScan.init(),
      AddonQrFile.init(),
      require("../../models/AddonLock").init()
    ]);
    const sample = await require("../../services/addons/example")();
    const parsed = await pkg.inspect(sample);
    const archive = sample.toString("base64");
    const inspected = await manager.inspect(archive);
    assert.equal(inspected.installedVersion, null);
    const item = { archive, digest: parsed.digest };
    assert.equal(inspected.trust.trusted, true);
    assert.equal(inspected.trust.source, "official");
    await assert.rejects(manager.install({ ...item, digest: "wrong" }, actor), error => error.statusCode === 400);
    assert.equal((await manager.install(item, actor)).enabled, false);
    await assert.rejects(
      manager.execute("personal-notes", { user: { id: ownerOne, role: "user" }, body: { action: "list" } }),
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
      user: { id: ownerOne, role: "user" },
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
      user: { id: ownerOne, role: "user" },
      body: { action: "list" }
    });
    assert.equal(oneList.heading, "Configured");
    assert.equal(oneList.notes.length, 1);
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: ownerOne, role: "user" },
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
      user: { id: ownerOne, role: "user" },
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
          user: { id: ownerOne, role: "user" },
          body: { action: "get", id: lockedNote.id }
        })
      ).error,
      "PASSWORD_REQUIRED"
    );
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: ownerOne, role: "user" },
          body: { action: "get", id: lockedNote.id, password: "wrong-password" }
        })
      ).error,
      "PASSWORD_INVALID"
    );
    const unlocked = await manager.execute("personal-notes", {
      user: { id: ownerOne, role: "user" },
      body: { action: "get", id: lockedNote.id, password: "note-password" }
    });
    assert.equal(unlocked.text, "secret text");
    assert.deepEqual(unlocked.images, [tinyImage]);

    const gallery = await manager.execute("personal-notes", {
      user: { id: ownerOne, role: "user" },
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
          user: { id: ownerOne, role: "user" },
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
      user: { id: ownerOne, role: "user" },
      body: {
        action: "share",
        id: firstNote.id,
        slug: "first-custom-link",
        sharePasswordMode: "set",
        sharePassword: "share-password",
        allowEdit: true
      }
    });
    assert.equal(shared.slug, "first-custom-link");
    assert.equal(shared.shareProtected, true);
    assert.equal(shared.shareAllowEdit, true);
    assert.equal(await AddonPublicShare.countDocuments({ addon: "personal-notes" }), 1);

    const publicPage = await fetch(base + "/share/notes/first-custom-link");
    assert.equal(publicPage.status, 200);
    const publicHtml = await publicPage.text();
    assert.match(publicHtml, /data-public-note-share/);
    assert.doesNotMatch(publicHtml, /private note/);
    assert.doesNotMatch(publicHtml, /data-addon-mount/);
    const publicHeaders = csrfHeaders(publicPage);

    const wrongUnlock = await fetch(base + "/share/notes/first-custom-link/unlock", {
      method: "POST",
      headers: publicHeaders,
      body: JSON.stringify({ password: "wrong-password" })
    });
    assert.equal(wrongUnlock.status, 401);

    const unlockedShare = await fetch(base + "/share/notes/first-custom-link/unlock", {
      method: "POST",
      headers: publicHeaders,
      body: JSON.stringify({ password: "share-password" })
    });
    assert.equal(unlockedShare.status, 200);
    const unlockedShareData = (await unlockedShare.json()).data;
    assert.equal(unlockedShareData.data.text, "private note");
    assert.equal(unlockedShareData.allowEdit, true);

    const legacyShare = await fetch(base + "/share/personal-notes/first-custom-link", { redirect: "manual" });
    assert.equal(legacyShare.status, 301);
    assert.equal(legacyShare.headers.get("location"), "/share/notes/first-custom-link");

    await manager.access("personal-notes", "moderator");
    const publicEdit = await fetch(base + "/share/notes/first-custom-link/edit", {
      method: "POST",
      headers: publicHeaders,
      body: JSON.stringify({
        password: "share-password",
        title: "Edited publicly",
        text: "public edit",
        images: [tinyImage]
      })
    });
    assert.equal(publicEdit.status, 200, "share editing uses the owner actual role for moderator-restricted addons");
    await manager.access("personal-notes", "user");
    assert.equal((await publicEdit.json()).data.data.text, "public edit");
    const ownerAfterPublicEdit = await manager.execute("personal-notes", {
      user: { id: ownerOne, role: "user" },
      body: { action: "get", id: firstNote.id }
    });
    assert.equal(ownerAfterPublicEdit.title, "Edited publicly");
    assert.equal(ownerAfterPublicEdit.text, "public edit");
    assert.deepEqual(ownerAfterPublicEdit.images, [tinyImage]);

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
          user: { id: ownerOne, role: "user" },
          body: { action: "share", id: gallery.id, slug: "first-custom-link" }
        })
      ).error,
      "SHARE_SLUG_TAKEN"
    );
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: ownerOne, role: "user" },
          body: { action: "share", id: gallery.id, slug: "Bad Link" }
        })
      ).error,
      "INVALID_SHARE_SLUG"
    );

    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: ownerOne, role: "user" },
          body: {
            action: "share",
            id: lockedNote.id,
            password: "note-password",
            slug: "locked-edit-note",
            allowEdit: true
          }
        })
      ).error,
      "SHARE_EDIT_LOCKED_NOTE"
    );

    const renamedShare = await manager.execute("personal-notes", {
      user: { id: ownerOne, role: "user" },
      body: {
        action: "share",
        id: firstNote.id,
        slug: "renamed-note-link",
        sharePasswordMode: "keep",
        allowEdit: true
      }
    });
    assert.equal(renamedShare.slug, "renamed-note-link");
    assert.equal(renamedShare.shareProtected, true);
    assert.equal((await fetch(base + "/share/notes/first-custom-link")).status, 404);
    const renamedPage = await fetch(base + "/share/notes/renamed-note-link");
    assert.equal(renamedPage.status, 200);
    const renamedHeaders = csrfHeaders(renamedPage);
    const renamedUnlock = await fetch(base + "/share/notes/renamed-note-link/unlock", {
      method: "POST",
      headers: renamedHeaders,
      body: JSON.stringify({ password: "share-password" })
    });
    assert.equal(renamedUnlock.status, 200);

    await manager.execute("personal-notes", {
      user: { id: ownerOne, role: "user" },
      body: {
        action: "save",
        id: firstNote.id,
        title: "First note",
        text: "updated public text",
        images: [],
        passwordMode: "keep"
      }
    });
    const syncedUnlock = await fetch(base + "/share/notes/renamed-note-link/unlock", {
      method: "POST",
      headers: renamedHeaders,
      body: JSON.stringify({ password: "share-password" })
    });
    assert.equal((await syncedUnlock.json()).data.data.text, "updated public text");

    const lockedShare = await manager.execute("personal-notes", {
      user: { id: ownerOne, role: "user" },
      body: {
        action: "share",
        id: lockedNote.id,
        password: "note-password",
        slug: "locked-public-note",
        sharePasswordMode: "set",
        sharePassword: "locked-share",
        allowEdit: false
      }
    });
    assert.equal(lockedShare.shared, true);
    const lockedPublicPage = await fetch(base + "/share/notes/locked-public-note");
    assert.equal(lockedPublicPage.status, 200);
    const lockedHeaders = csrfHeaders(lockedPublicPage);
    const lockedUnlock = await fetch(base + "/share/notes/locked-public-note/unlock", {
      method: "POST",
      headers: lockedHeaders,
      body: JSON.stringify({ password: "locked-share" })
    });
    assert.equal(lockedUnlock.status, 200);
    assert.equal((await lockedUnlock.json()).data.data.text, "secret text");
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: ownerOne, role: "user" },
          body: { action: "unshare", id: lockedNote.id, password: "note-password" }
        })
      ).shared,
      false
    );
    assert.equal((await fetch(base + "/share/notes/locked-public-note")).status, 404);

    const nextVersion = require("semver").inc(parsed.manifest.version, "minor");
    const nextZip = await updatedZip(parsed, nextVersion);
    const next = await pkg.inspect(nextZip);
    await require("../../services/addons/governance").approve(next, actor, {
      allowNative: Boolean(next.manifest.native)
    });
    const updated = await manager.install({ archive: nextZip.toString("base64"), digest: next.digest }, actor);
    assert.equal(updated.manifest.version, nextVersion);
    assert.equal(updated.settings.heading, "Configured");
    const snapshot = JSON.parse(await manager.downloadBackup(updated.lastBackup));
    const ownerSnapshot = snapshot.data.find(item => item.owner === ownerOne);
    assert.ok(ownerSnapshot);
    assert.ok(Array.isArray(ownerSnapshot.values.index));
    assert.ok(Object.values(ownerSnapshot.values).some(value => value?.body === "updated public text"));
    assert.equal((await manager.rollback("personal-notes")).manifest.version, parsed.manifest.version);
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: ownerOne, role: "user" },
          body: { action: "get", id: firstNote.id }
        })
      ).text,
      "updated public text"
    );
    assert.equal((await fetch(base + "/share/notes/renamed-note-link")).status, 200);
    const guest = await fetch(base + "/api/admin/addons");
    assert.equal(guest.status, 401);
    const listing = await fetch(base + "/api/admin/addons", { headers: authorized });
    assert.equal(listing.status, 200);

    const examplePage = await fetch(base + "/addons/examples", { headers: authorized });
    assert.equal(examplePage.status, 200);
    assert.match(await examplePage.text(), /data-addon-examples/);
    const exampleList = await fetch(base + "/api/admin/addons/examples", { headers: authorized });
    assert.equal(exampleList.status, 200);
    const exampleItems = (await exampleList.json()).data;
    assert.equal(exampleItems.find(item => item.id === "personal-notes").action, "installed");
    const directExampleInstall = await fetch(base + "/api/admin/addons/examples/developer-toolbox/install", {
      method: "POST",
      headers: authorized,
      body: JSON.stringify({})
    });
    assert.equal(directExampleInstall.status, 200);
    assert.equal((await directExampleInstall.json()).data._id, "developer-toolbox");
    assert.equal((await Addon.findById("developer-toolbox").lean()).enabled, false);
    await manager.uninstall("developer-toolbox", { confirmation: "developer-toolbox", deleteData: true });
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
    assert.equal((await fetch(base + "/share/notes/renamed-note-link")).status, 404);
    await manager.install(item, actor);
    await manager.enabled("personal-notes", true);
    assert.equal((await fetch(base + "/share/notes/renamed-note-link")).status, 200);
    assert.equal(
      (
        await manager.execute("personal-notes", {
          user: { id: ownerOne, role: "user" },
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
    const shortSample = await require("../../services/addons/example")("url-shortener");
    const shortParsed = await pkg.inspect(shortSample);
    const shortItem = {
      archive: shortSample.toString("base64"),
      digest: shortParsed.digest,
      trusted: true
    };
    assert.equal((await manager.install(shortItem, actor)).manifest.version, shortParsed.manifest.version);
    await manager.enabled("url-shortener", true);

    const shortLink = await manager.execute("url-shortener", {
      user: { id: ownerOne, role: "user" },
      body: {
        action: "save",
        title: "OpenAI",
        targetUrl: "https://openai.com/",
        slug: "my-openai-link",
        passwordMode: "set",
        password: "url-password"
      }
    });
    assert.equal(shortLink.slug, "my-openai-link");
    assert.equal(shortLink.passwordProtected, true);

    const shortPage = await fetch(base + "/share/url/my-openai-link");
    assert.equal(shortPage.status, 200);
    assert.match(await shortPage.text(), /data-public-url-share/);
    const shortHeaders = csrfHeaders(shortPage);
    const wrongShortUnlock = await fetch(base + "/share/url/my-openai-link/unlock", {
      method: "POST",
      headers: shortHeaders,
      body: JSON.stringify({ password: "wrong" })
    });
    assert.equal(wrongShortUnlock.status, 401);
    const shortUnlock = await fetch(base + "/share/url/my-openai-link/unlock", {
      method: "POST",
      headers: shortHeaders,
      body: JSON.stringify({ password: "url-password" })
    });
    assert.equal(shortUnlock.status, 200);
    assert.equal((await shortUnlock.json()).data.data.targetUrl, "https://openai.com/");

    const openShort = await manager.execute("url-shortener", {
      user: { id: ownerOne, role: "user" },
      body: {
        action: "save",
        title: "",
        targetUrl: "https://example.com/path",
        slug: "open-short-link",
        passwordMode: "keep"
      }
    });
    assert.equal(openShort.passwordProtected, false);
    const openShortPage = await fetch(base + "/share/url/open-short-link");
    const openShortHeaders = csrfHeaders(openShortPage);
    const openShortUnlock = await fetch(base + "/share/url/open-short-link/unlock", {
      method: "POST",
      headers: openShortHeaders,
      body: JSON.stringify({})
    });
    assert.equal(openShortUnlock.status, 200);
    assert.equal((await openShortUnlock.json()).data.data.targetUrl, "https://example.com/path");

    await manager.enabled("url-shortener", false);
    await manager.uninstall("url-shortener", { confirmation: "url-shortener", deleteData: true });
    assert.equal(await AddonPublicShare.countDocuments({ addon: "url-shortener" }), 0);

    const qrSample = await require("../../services/addons/example")("qr-studio");
    const qrParsed = await pkg.inspect(qrSample);
    const qrItem = {
      archive: qrSample.toString("base64"),
      digest: qrParsed.digest,
      trusted: true
    };
    assert.equal((await manager.install(qrItem, actor)).manifest.version, qrParsed.manifest.version);
    await manager.enabled("qr-studio", true);

    const qrPage = await fetch(base + "/addons/qr-studio", { headers: authorized });
    assert.equal(qrPage.status, 200);
    assert.match(await qrPage.text(), /data-addon-page="qr-studio"/);

    const createQr = await fetch(base + "/api/addons/qr-studio/items", {
      method: "POST",
      headers: authorized,
      body: JSON.stringify({
        title: "CI dynamic link",
        folder: "Campaign",
        customSlug: "Menu QR CI",
        type: "link",
        content: { url: "https://example.com/first" },
        design: {
          foreground: "#111111",
          background: "#ffffff",
          pattern: "rounded",
          eye: "circle",
          frame: "label",
          frameText: "SCAN ME",
          logoMode: "type",
          logoScale: 0.2
        },
        active: true
      })
    });
    assert.equal(createQr.status, 201);
    const qrCode = (await createQr.json()).data;
    assert.match(qrCode.publicId, /^[a-f0-9]{24}$/);
    assert.equal(qrCode.customSlug, "menu-qr-ci");

    const duplicateSlug = await fetch(base + "/api/addons/qr-studio/items", {
      method: "POST",
      headers: authorized,
      body: JSON.stringify({
        title: "Duplicate custom URL",
        customSlug: "menu-qr-ci",
        type: "link",
        content: { url: "https://example.com/duplicate" },
        design: {}
      })
    });
    assert.equal(duplicateSlug.status, 409);

    const renderQr = await fetch(base + "/api/addons/qr-studio/items/" + qrCode._id + "/render", {
      headers: authorized
    });
    assert.equal(renderQr.status, 200);
    const renderData = (await renderQr.json()).data;
    assert.match(renderData.url, /\/share\/qr\/menu-qr-ci$/);
    assert.equal(renderData.matrix.data.length, renderData.matrix.size * renderData.matrix.size);

    const firstQrOpen = await fetch(base + "/share/qr/menu-qr-ci", {
      redirect: "manual",
      headers: { "user-agent": "Mozilla/5.0 (Linux; Android 16) Chrome/140.0", "accept-language": "vi-VN" }
    });
    assert.equal(firstQrOpen.status, 302);
    assert.equal(firstQrOpen.headers.get("location"), "https://example.com/first");

    const legacyQrData = await fetch(base + "/share/qr/" + qrCode.publicId + "/data");
    assert.equal(legacyQrData.status, 200);

    const qrData = await fetch(base + "/share/qr/menu-qr-ci/data");
    assert.equal(qrData.status, 200);
    assert.equal((await qrData.json()).data.content.url, "https://example.com/first");

    const secondQrOpen = await fetch(base + "/share/qr/menu-qr-ci", {
      redirect: "manual",
      headers: { "user-agent": "Mozilla/5.0 (Linux; Android 16) Chrome/140.0", "accept-language": "vi-VN" }
    });
    assert.equal(secondQrOpen.status, 302);
    assert.equal(secondQrOpen.headers.get("location"), "https://example.com/first");

    const qrStats = await fetch(base + "/api/addons/qr-studio/items/" + qrCode._id + "/stats?days=30", {
      headers: authorized
    });
    assert.equal(qrStats.status, 200);
    const qrStatsData = (await qrStats.json()).data;
    assert.equal(qrStatsData.summary.total, 2);
    assert.equal(qrStatsData.summary.unique, 1);
    assert.equal(qrStatsData.devices[0].name, "Mobile");

    const updateQr = await fetch(base + "/api/addons/qr-studio/items/" + qrCode._id, {
      method: "PUT",
      headers: authorized,
      body: JSON.stringify({
        customSlug: "QR Chiến Dịch Mới",
        content: { url: "https://example.com/updated" }
      })
    });
    assert.equal(updateQr.status, 200);
    const updatedQr = (await updateQr.json()).data;
    assert.equal(updatedQr.publicId, qrCode.publicId);
    assert.equal(updatedQr.customSlug, "qr-chien-dich-moi");
    assert.equal((await fetch(base + "/share/qr/menu-qr-ci")).status, 404);
    const updatedQrData = await fetch(base + "/share/qr/qr-chien-dich-moi/data");
    assert.equal((await updatedQrData.json()).data.content.url, "https://example.com/updated");
    const updatedQrOpen = await fetch(base + "/share/qr/qr-chien-dich-moi", { redirect: "manual" });
    assert.equal(updatedQrOpen.status, 302);
    assert.equal(updatedQrOpen.headers.get("location"), "https://example.com/updated");
    const legacyUpdatedQrData = await fetch(base + "/share/qr/" + qrCode.publicId + "/data");
    assert.equal((await legacyUpdatedQrData.json()).data.content.url, "https://example.com/updated");

    const disableQr = await fetch(base + "/api/addons/qr-studio/items/" + qrCode._id + "/toggle", {
      method: "POST",
      headers: authorized,
      body: JSON.stringify({ active: false })
    });
    assert.equal(disableQr.status, 200);
    const disabledQrPage = await fetch(base + "/share/qr/qr-chien-dich-moi");
    assert.equal(disabledQrPage.status, 200);
    assert.match(await disabledQrPage.text(), /data-state="disabled"/);
    assert.equal((await fetch(base + "/share/qr/qr-chien-dich-moi/data")).status, 410);

    await fetch(base + "/api/addons/qr-studio/items/" + qrCode._id + "/toggle", {
      method: "POST",
      headers: authorized,
      body: JSON.stringify({ active: true })
    });

    const imageBytes = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489", "hex");
    const uploadHeaders = {
      ...authorized,
      "content-type": "image/png",
      "x-qr-file-kind": "image",
      "x-qr-file-name": encodeURIComponent("pixel.png")
    };
    const uploadQrImage = await fetch(base + "/api/addons/qr-studio/files", {
      method: "POST",
      headers: uploadHeaders,
      body: imageBytes
    });
    assert.equal(uploadQrImage.status, 201);
    const uploadedQrImage = (await uploadQrImage.json()).data;

    const imageQrResponse = await fetch(base + "/api/addons/qr-studio/items", {
      method: "POST",
      headers: authorized,
      body: JSON.stringify({
        title: "CI image",
        type: "image",
        content: { fileIds: [uploadedQrImage._id] },
        design: { foreground: "#000000", background: "#ffffff", pattern: "square", eye: "square" }
      })
    });
    assert.equal(imageQrResponse.status, 201);
    const imageQr = (await imageQrResponse.json()).data;
    const imageQrData = await fetch(base + "/share/qr/" + imageQr.publicId + "/data");
    assert.equal(imageQrData.status, 200);
    const publicImage = (await imageQrData.json()).data.content.files[0];
    assert.equal(publicImage.name, "pixel.png");
    const publicImageResponse = await fetch(base + publicImage.url);
    assert.equal(publicImageResponse.status, 200);
    assert.deepEqual(Buffer.from(await publicImageResponse.arrayBuffer()), imageBytes);

    const cloned = await fetch(base + "/api/addons/qr-studio/items/" + imageQr._id + "/clone", {
      method: "POST",
      headers: authorized,
      body: JSON.stringify({})
    });
    assert.equal(cloned.status, 201);
    assert.notEqual((await cloned.json()).data.publicId, imageQr.publicId);

    await manager.enabled("qr-studio", false);
    await manager.uninstall("qr-studio", { confirmation: "qr-studio", deleteData: true });
    assert.equal(await AddonQrCode.countDocuments({}), 0);
    assert.equal(await AddonQrScan.countDocuments({}), 0);
    assert.equal(await AddonQrFile.countDocuments({}), 0);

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
    await require("../../services/addons/native").stop();
    if (oldRoot === undefined) delete process.env.ADDON_ROOT;
    else process.env.ADDON_ROOT = oldRoot;
    await fs.rm(temp, { recursive: true, force: true });
  }
};
