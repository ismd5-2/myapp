/** Runs only inside the disposable integration database; no external messages are sent. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const User = require("../../models/User");
const File = require("../helpers/addon-source").model("file-manager", "ManagedFile");
const AddonPublicShare = require("../../models/AddonPublicShare");
const Layout = require("../../models/SiteLayout");
const manager = require("../../services/addons/manager");
const auth = require("../../services/auth");
const files = require("../helpers/addon-source").service("file-manager", "files");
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

module.exports = async ({ base, authorized, actor }) => {
  const previousRoot = process.env.ADDON_ROOT;
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "files-layout-"));
  process.env.ADDON_ROOT = temp;
  const users = [];
  const call = async (url, headers = authorized, method = "GET", body) => {
    const response = await fetch(base + url, {
      headers,
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const data = await response.json();
    return { status: response.status, data: data.data, message: data.message };
  };
  try {
    await Promise.all([File.init(), AddonPublicShare.init(), Layout.init()]);
    for (const role of ["user", "moderator"]) {
      const user = await User.create({
        name: role,
        email: `${role}-files@example.invalid`,
        passwordHash: "unused-test-hash",
        role
      });
      const session = await auth.createSession(user, { get: () => "", ip: "127.0.0.1" });
      users.push({ user, headers: { authorization: "Bearer " + session.token, "content-type": "application/json" } });
    }
    const ordinary = users[0],
      moderator = users[1];
    assert.equal(
      (await call("/api/admin/users/" + ordinary.user._id, authorized, "PATCH", { role: "moderator" })).status,
      200
    );
    assert.equal((await User.findById(ordinary.user._id)).role, "moderator");
    assert.equal(
      (await call("/api/admin/users/" + ordinary.user._id, authorized, "PATCH", { role: "user" })).status,
      200
    );
    assert.equal(
      (await call("/api/admin/users/" + ordinary.user._id, moderator.headers, "PATCH", { role: "admin" })).status,
      403
    );
    assert.equal((await call("/api/auth/me", ordinary.headers)).status, 401, "role edits revoke the original session");
    const renewed = await auth.createSession(ordinary.user, { get: () => "", ip: "127.0.0.1" });
    ordinary.headers.authorization = "Bearer " + renewed.token;
    const sample = await require("../../services/addons/example")("file-manager");
    const archive = sample.toString("base64");
    const inspected = await manager.inspect(archive);
    await manager.install({ archive, digest: inspected.digest, trusted: true }, actor);
    await manager.enabled("file-manager", true);
    const accessResult = await call("/api/admin/addons/file-manager/access", authorized, "POST", {
      access: "moderator"
    });
    assert.equal(accessResult.status, 200, accessResult.message);
    assert.equal((await call("/api/addons/file-manager/files", ordinary.headers)).status, 404);
    assert.equal((await call("/api/addons/file-manager/files", moderator.headers)).status, 200);
    assert.equal((await call("/api/addons/file-manager/files", authorized)).status, 200);
    assert.equal((await fetch(base + "/api/addons/file-manager/ui.js", { headers: ordinary.headers })).status, 404);
    assert.equal((await fetch(base + "/addons/file-manager", { headers: ordinary.headers })).status, 404);
    assert.equal(
      (await call("/api/addons/file-manager/run", ordinary.headers, "POST", { action: "list" })).status,
      404
    );
    const catalog = await call("/api/addons", ordinary.headers);
    assert.ok(!catalog.data.some(item => item.id === "file-manager"));
    assert.equal(
      (await call("/api/admin/addons/file-manager/access", moderator.headers, "POST", { access: "user" })).status,
      403
    );
    await manager.access("file-manager", "user");
    assert.equal((await call("/api/addons/file-manager/files", {})).status, 401);
    const folder = await call("/api/addons/file-manager/files/folders", ordinary.headers, "POST", {
      name: "Documents"
    });
    assert.equal(folder.status, 201, folder.message);
    const bytes = Buffer.from('<script>alert("download only")</script>');
    const upload = await fetch(base + "/api/addons/file-manager/files/upload", {
      method: "POST",
      headers: {
        ...ordinary.headers,
        "content-type": "application/octet-stream",
        "x-file-name": encodeURIComponent("Báo cáo.html"),
        "x-file-folder": "Documents"
      },
      body: bytes
    });
    assert.equal(upload.status, 201);
    const id = (await upload.json()).data._id;
    const listed = await call("/api/addons/file-manager/files?folder=Documents", ordinary.headers);
    assert.equal(listed.data.items.length, 1);
    assert.equal(listed.data.items[0].data, undefined);

    const initialShare = await call("/api/addons/file-manager/files/" + id + "/share", ordinary.headers);
    assert.equal(initialShare.status, 200);
    assert.equal(initialShare.data, null);

    const fileShare = await call("/api/addons/file-manager/files/" + id + "/share", ordinary.headers, "POST", {
      slug: "Báo Cáo Public",
      passwordMode: "set",
      password: "file-pass-123"
    });
    assert.equal(fileShare.status, 200, fileShare.message);
    assert.equal(fileShare.data.slug, "bao-cao-public");
    assert.equal(fileShare.data.protected, true);

    const protectedPage = await fetch(base + "/share/files/bao-cao-public");
    assert.equal(protectedPage.status, 200);
    assert.match(await protectedPage.text(), /data-public-files-share/);
    const protectedHeaders = csrfHeaders(protectedPage);

    const wrongUnlock = await fetch(base + "/share/files/bao-cao-public/unlock", {
      method: "POST",
      headers: protectedHeaders,
      body: JSON.stringify({ password: "wrong" })
    });
    assert.equal(wrongUnlock.status, 401);

    const correctUnlock = await fetch(base + "/share/files/bao-cao-public/unlock", {
      method: "POST",
      headers: protectedHeaders,
      body: JSON.stringify({ password: "file-pass-123" })
    });
    assert.equal(correctUnlock.status, 200);
    const unlockedFile = (await correctUnlock.json()).data.data;
    assert.equal(unlockedFile.kind, "file");
    assert.equal(unlockedFile.items[0].id, id);
    assert.equal(unlockedFile.items[0].name, "Báo cáo.html");

    assert.equal((await fetch(base + "/share/files/bao-cao-public/download/" + id)).status, 401);
    const protectedDownload = await fetch(base + "/share/files/bao-cao-public/download/" + id, {
      method: "POST",
      headers: protectedHeaders,
      body: JSON.stringify({ password: "file-pass-123" })
    });
    assert.equal(protectedDownload.status, 200);
    assert.match(protectedDownload.headers.get("content-disposition"), /^attachment/);
    assert.deepEqual(Buffer.from(await protectedDownload.arrayBuffer()), bytes);

    const duplicateFolderShare = await call(
      "/api/addons/file-manager/files/" + folder.data._id + "/share",
      ordinary.headers,
      "POST",
      { slug: "bao-cao-public", passwordMode: "remove" }
    );
    assert.equal(duplicateFolderShare.status, 409);

    const folderShare = await call(
      "/api/addons/file-manager/files/" + folder.data._id + "/share",
      ordinary.headers,
      "POST",
      { slug: "Tài Liệu Chung", passwordMode: "remove" }
    );
    assert.equal(folderShare.status, 200, folderShare.message);
    assert.equal(folderShare.data.slug, "tai-lieu-chung");
    assert.equal(folderShare.data.protected, false);

    const folderPage = await fetch(base + "/share/files/tai-lieu-chung");
    assert.equal(folderPage.status, 200);
    const folderHeaders = csrfHeaders(folderPage);
    const folderUnlock = await fetch(base + "/share/files/tai-lieu-chung/unlock", {
      method: "POST",
      headers: folderHeaders,
      body: JSON.stringify({})
    });
    assert.equal(folderUnlock.status, 200);
    const publicFolder = (await folderUnlock.json()).data.data;
    assert.equal(publicFolder.kind, "folder");
    assert.equal(publicFolder.totalFiles, 1);
    assert.equal(publicFolder.items.find(item => item.id === id)?.path, "Báo cáo.html");

    const folderDownload = await fetch(base + "/share/files/tai-lieu-chung/download/" + id);
    assert.equal(folderDownload.status, 200);
    assert.deepEqual(Buffer.from(await folderDownload.arrayBuffer()), bytes);
    const downloadPath = "/api/addons/file-manager/files/" + id + "/download";
    assert.equal((await fetch(base + downloadPath, { headers: moderator.headers })).status, 404);
    assert.equal((await call("/api/addons/file-manager/files/" + id, moderator.headers, "DELETE")).status, 404);
    assert.equal(
      (await call("/api/addons/file-manager/files/" + id, moderator.headers, "PATCH", { name: "stolen" })).status,
      404
    );
    const downloaded = await fetch(base + downloadPath, { headers: ordinary.headers });
    assert.equal(downloaded.status, 200);
    assert.match(downloaded.headers.get("content-disposition"), /^attachment/);
    assert.match(downloaded.headers.get("content-type"), /application\/octet-stream/);
    assert.match(downloaded.headers.get("content-security-policy"), /sandbox/);
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);
    assert.equal(
      (await call("/api/addons/file-manager/files/" + folder.data._id, ordinary.headers, "DELETE")).status,
      409
    );
    assert.equal(
      (await call("/api/addons/file-manager/files/" + id, ordinary.headers, "PATCH", { name: "../escape" })).status,
      400
    );
    assert.equal(
      (
        await call("/api/addons/file-manager/files/" + id, ordinary.headers, "PATCH", {
          name: "Report.txt",
          folder: ""
        })
      ).status,
      200
    );
    assert.equal(
      (await fetch(base + "/share/files/tai-lieu-chung/download/" + id)).status,
      404,
      "a folder share cannot download a file after it is moved outside the shared folder"
    );
    const movedFilePage = await fetch(base + "/share/files/bao-cao-public");
    assert.equal(movedFilePage.status, 200, "a direct file share follows the file ID after a move");
    assert.equal(
      (await call("/api/addons/file-manager/files/" + folder.data._id, ordinary.headers, "DELETE")).status,
      200
    );
    assert.equal(
      (await fetch(base + "/share/files/tai-lieu-chung")).status,
      404,
      "deleting a shared folder removes its public share"
    );
    const csrfDenied = await fetch(base + "/api/addons/file-manager/files/folders", {
      method: "POST",
      headers: { cookie: authorized.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Denied" })
    });
    assert.equal(csrfDenied.status, 403);
    await manager.enabled("file-manager", false);
    assert.equal((await fetch(base + downloadPath, { headers: ordinary.headers })).status, 404);
    assert.equal((await fetch(base + "/share/files/bao-cao-public")).status, 404);
    await manager.uninstall("file-manager", { confirmation: "file-manager" });
    assert.ok(await File.exists({ _id: id }), "default uninstall keeps private file bytes");
    await manager.install({ archive, digest: inspected.digest, trusted: true }, actor);
    await manager.enabled("file-manager", true);
    assert.equal((await fetch(base + downloadPath, { headers: ordinary.headers })).status, 200);
    // Exact quota boundary, without allocating 100 MiB of test data.
    const reserved = await File.create({ owner: ordinary.user._id, name: "quota-fixture", bytes: files.MAX_TOTAL });
    await assert.rejects(
      files.create(ordinary.user._id, { name: "too-much" }, Buffer.from("x")),
      e => e.statusCode === 409
    );
    await File.deleteOne({ _id: reserved._id });
    assert.equal((await call("/api/addons/file-manager/files/" + id, ordinary.headers, "DELETE")).status, 200);
    assert.equal(await AddonPublicShare.countDocuments({ addon: "file-manager" }), 0);

    // Layout access, CSRF, safe publishing and optimistic concurrency.
    assert.equal((await call("/api/admin/layout", moderator.headers)).status, 403);
    assert.equal((await call("/api/admin/layout", ordinary.headers)).status, 403);
    const initial = await call("/api/admin/layout");
    assert.equal(initial.status, 200);
    const layoutCount = await Layout.countDocuments();
    const draft = initial.data.draft;
    draft.homepage = { enabled: true, html: "<h1>Published test homepage</h1><script>alert(1)</script>" };
    draft.header = { enabled: true, html: "<nav>Custom test header</nav>" };
    draft.footer = { enabled: true, html: "<footer>Custom test footer</footer>" };
    const preview = await call("/api/admin/layout/preview", authorized, "POST", { draft });
    assert.equal(preview.status, 200);
    assert.doesNotMatch(preview.data.sections.homepage, /script/);
    assert.equal(await Layout.countDocuments(), layoutCount, "preview never saves");
    const saved = await call("/api/admin/layout/save", authorized, "POST", { revision: initial.data.revision, draft });
    assert.equal(saved.status, 200, saved.message);
    assert.doesNotMatch(await (await fetch(base + "/")).text(), /Published test homepage/, "draft is private");
    assert.equal(
      (await call("/api/admin/layout/save", authorized, "POST", { revision: initial.data.revision, draft })).status,
      409
    );
    const published = await call("/api/admin/layout/publish", authorized, "POST", { revision: saved.data.revision });
    assert.equal(published.status, 200, published.message);
    const publicPage = await (await fetch(base + "/")).text();
    for (const text of ["Published test homepage", "Custom test header", "Custom test footer"])
      assert.ok(publicPage.includes(text));
    assert.doesNotMatch(publicPage, /<script>alert/);
    const adminPage = await fetch(base + "/admin", { headers: authorized });
    assert.equal(adminPage.status, 200);
    assert.doesNotMatch(await adminPage.text(), /Custom test header|Custom test footer/);
    const fragment = await fetch(base + "/", { headers: { "X-Requested-Page": "ajax" } });
    assert.match(await fragment.text(), /Published test homepage/);
    assert.equal(
      (
        await call(
          "/api/admin/layout/publish",
          { cookie: authorized.cookie, "content-type": "application/json" },
          "POST",
          { revision: published.data.revision }
        )
      ).status,
      403
    );
    const restored = await call("/api/admin/layout/restore", authorized, "POST", {
      revision: published.data.revision,
      id: published.data.history[0].id
    });
    assert.equal(restored.status, 200);
    assert.equal(restored.data.draft.homepage.enabled, false);
    assert.match(await (await fetch(base + "/")).text(), /Published test homepage/, "restore changes draft only");
    const restoredPublished = await call("/api/admin/layout/publish", authorized, "POST", {
      revision: restored.data.revision
    });
    assert.equal(restoredPublished.status, 200);
    assert.doesNotMatch(await (await fetch(base + "/")).text(), /Published test homepage/);
  } finally {
    await require("../../services/addons/native").stop();
    await Promise.all([
      File.deleteMany({}),
      AddonPublicShare.deleteMany({ addon: "file-manager" }),
      Layout.deleteMany({}),
      require("../../models/Addon").deleteOne({ _id: "file-manager" }),
      User.deleteMany({ _id: { $in: users.map(x => x.user._id) } })
    ]);
    if (previousRoot === undefined) delete process.env.ADDON_ROOT;
    else process.env.ADDON_ROOT = previousRoot;
    await fs.rm(temp, { recursive: true, force: true });
  }
};
