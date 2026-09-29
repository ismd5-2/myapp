/** Runs only inside the disposable integration database; no external messages are sent. */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const User = require("../../models/User");
const File = require("../../models/ManagedFile");
const Layout = require("../../models/SiteLayout");
const manager = require("../../services/addons/manager");
const auth = require("../../services/auth");
const files = require("../../services/addons/files");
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
    await Promise.all([File.init(), Layout.init()]);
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
      (await call("/api/addons/file-manager/files/" + folder.data._id, ordinary.headers, "DELETE")).status,
      200
    );
    const csrfDenied = await fetch(base + "/api/addons/file-manager/files/folders", {
      method: "POST",
      headers: { cookie: authorized.cookie, "content-type": "application/json" },
      body: JSON.stringify({ name: "Denied" })
    });
    assert.equal(csrfDenied.status, 403);
    await manager.enabled("file-manager", false);
    assert.equal((await fetch(base + downloadPath, { headers: ordinary.headers })).status, 404);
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

    // Layout access, CSRF, safe publishing and optimistic concurrency.
    assert.equal((await call("/api/admin/layout", moderator.headers)).status, 403);
    assert.equal((await call("/api/admin/layout", ordinary.headers)).status, 403);
    const initial = await call("/api/admin/layout");
    assert.equal(initial.status, 200);
    const draft = initial.data.draft;
    draft.homepage = { enabled: true, html: "<h1>Published test homepage</h1><script>alert(1)</script>" };
    draft.header = { enabled: true, html: "<nav>Custom test header</nav>" };
    draft.footer = { enabled: true, html: "<footer>Custom test footer</footer>" };
    const preview = await call("/api/admin/layout/preview", authorized, "POST", { draft });
    assert.equal(preview.status, 200);
    assert.doesNotMatch(preview.data.sections.homepage, /script/);
    assert.equal(await Layout.countDocuments(), 0, "preview never saves");
    const saved = await call("/api/admin/layout/save", authorized, "POST", { revision: 0, draft });
    assert.equal(saved.status, 200, saved.message);
    assert.doesNotMatch(await (await fetch(base + "/")).text(), /Published test homepage/, "draft is private");
    assert.equal((await call("/api/admin/layout/save", authorized, "POST", { revision: 0, draft })).status, 409);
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
    await Promise.all([
      File.deleteMany({}),
      Layout.deleteMany({}),
      require("../../models/Addon").deleteOne({ _id: "file-manager" }),
      User.deleteMany({ _id: { $in: users.map(x => x.user._id) } })
    ]);
    if (previousRoot === undefined) delete process.env.ADDON_ROOT;
    else process.env.ADDON_ROOT = previousRoot;
    await fs.rm(temp, { recursive: true, force: true });
  }
};
