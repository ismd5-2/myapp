const { localizedSource } = require("../helpers/frontend-i18n");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const originalRoot = process.env.STORAGE_ROOT;
const tempRoot = path.join(os.tmpdir(), "ismd5-storage-" + process.pid + "-" + Date.now());
process.env.STORAGE_ROOT = tempRoot;
const storage = require("../../services/storage");

test.after(async () => {
  if (originalRoot === undefined) delete process.env.STORAGE_ROOT;
  else process.env.STORAGE_ROOT = originalRoot;
  await fs.rm(tempRoot, { recursive: true, force: true });
});

test("storage validates namespaces and prevents traversal", () => {
  assert.equal(storage.namespace("site/studio"), "site/studio");
  assert.equal(storage.filename("avatar-1.png"), "avatar-1.png");
  assert.throws(() => storage.namespace("../private"));
  assert.throws(() => storage.namespace("site/../../private"));
  assert.throws(() => storage.filename("../secret"));
  assert.throws(() => storage.filename(".hidden"));
  assert.deepEqual(storage.parseUrl("/uploads/site/logo.png"), {
    namespace: "site",
    name: "logo.png"
  });
  assert.equal(storage.parseUrl("/media/logo.svg"), null);
});

test("storage saves, lists, reports stats and removes local files", async () => {
  const item = await storage.save("avatars", Buffer.from("avatar-bytes"), {
    name: "user-1.bin",
    maxBytes: 1024
  });
  assert.equal(item.url, "/uploads/avatars/user-1.bin");
  assert.equal(item.bytes, 12);

  const items = await storage.list("avatars");
  assert.equal(items.length, 1);
  assert.equal(items[0].name, "user-1.bin");
  assert.equal(items[0].bytes, 12);

  const stats = await storage.stats();
  assert.equal(stats.driver, "local");
  assert.equal(stats.files, 1);
  assert.equal(stats.bytes, 12);
  assert.equal(stats.namespaces.find(row => row.namespace === "avatars").files, 1);

  const removed = await storage.remove(item.url, { namespace: "avatars" });
  assert.equal(removed.deleted, true);
  assert.equal((await storage.list("avatars")).length, 0);
});

test("storage centralizes image signature detection", () => {
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(20)]);
  const jpg = Buffer.from([255, 216, 255, 0, 0, 0]);
  const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(4)]);
  assert.equal(storage.imageExtension(png, "image/png"), "png");
  assert.equal(storage.imageExtension(jpg, "image/jpeg"), "jpg");
  assert.equal(storage.imageExtension(webp, "image/webp"), "webp");
  assert.equal(storage.imageExtension(Buffer.from("fake"), "image/png"), null);
});

test("avatar, site branding and studio assets use the core storage service", async () => {
  const root = path.resolve(__dirname, "../..");
  const read = file => fs.readFile(path.join(root, file), "utf8").then(localizedSource);
  const [auth, site, assets, core, ui] = await Promise.all([
    read("services/auth.js"),
    read("services/siteSettings.js"),
    read("routers/siteAssets.js"),
    read("routers/coreAdmin.js"),
    read("admin-assets/js/core-platform.js")
  ]);
  assert.match(auth, /const storage = require\("\.\/storage"\)/);
  assert.match(auth, /storage\.save\("avatars"/);
  assert.match(site, /storage\.save\("site"/);
  assert.match(site, /storage\.remove\(oldLogo/);
  assert.match(assets, /storage\.save\(NAMESPACE/);
  assert.match(assets, /storage\.list\(NAMESPACE/);
  assert.match(core, /router\.get\("\/storage"/);
  assert.match(core, /router\.get\("\/storage\/files"/);
  assert.match(ui, /\["storage", App\.t\("frontend.core_platform.storage"\), "storage\.read"\]/);
  assert.match(ui, /await window\.renderCoreStorage\(context\)/);
});

test("storage permissions are first-class core grants", () => {
  const permissions = require("../../services/permissionEngine");
  assert.ok(permissions.grants().includes("storage.read"));
  assert.ok(permissions.grants().includes("storage.write"));
  assert.equal(permissions.forRequest({ originalUrl: "/api/admin/core/storage", method: "GET" }), "storage.read");
  assert.equal(permissions.forRequest({ originalUrl: "/api/admin/core/storage", method: "POST" }), "storage.write");
});
