const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("File Manager sharing UI and public client parse and expose compact Metronic controls", () => {
  const managerUi = read("examples/addons/file-manager/assets/file-manager.js");
  const publicUi = read("examples/addons/file-manager/assets/public-files-share.js");

  assert.doesNotThrow(() => new Function(managerUi));
  assert.doesNotThrow(() => new Function(publicUi));

  assert.match(managerUi, /\/share\/files\//);
  assert.match(managerUi, /data-share-slug/);
  assert.match(managerUi, /data-share-protected/);
  assert.match(managerUi, /data-share-password/);
  assert.match(managerUi, /btn btn-sm/);
  assert.match(managerUi, /Modal/);

  assert.match(publicUi, /data-public-files-share/);
  assert.match(publicUi, /\/download\//);
  assert.match(publicUi, /currentPassword/);
  assert.match(publicUi, /response\.blob/);
});

test("File Manager public routes keep private and public downloads separated", () => {
  const router = read("examples/addons/file-manager/routers/index.js");
  const index = read("routers/index.js");

  assert.match(router, /router\.use\(auth/);
  assert.match(router, /publicPages\.use\(rateLimit/);
  assert.match(router, /publicShares\.verifyPassword/);
  assert.match(router, /files\.sharedFile/);
  assert.match(router, /Content-Security-Policy/);
  assert.match(router, /application\/octet-stream/);
  assert.match(index, /addons\/native/);
  const manifest = JSON.parse(read("examples/addons/file-manager/addon.json"));
  assert.ok(manifest.native.routes.some(route => route.public && route.prefix === "/share/files"));
});

test("File Manager sample declares sharing and orphan cleanup without broad storage access", () => {
  const manifest = JSON.parse(read("examples/addons/file-manager/addon.json"));
  assert.equal(manifest.version, "1.4.0");
  assert.deepEqual(manifest.permissions, ["public:share", "cron:manage"]);
});
