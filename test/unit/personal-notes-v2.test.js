const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Personal Notes v2 exposes multi-note CRUD, password, share and image UI", () => {
  const manifest = JSON.parse(read("examples/addons/personal-notes/addon.json"));
  const server = read("examples/addons/personal-notes/server.js");
  const ui = read("examples/addons/personal-notes/ui.js");
  assert.doesNotThrow(() => new Function(ui));

  assert.equal(manifest.version, "2.0.0");
  assert.deepEqual(manifest.permissions, ["storage:own", "storage:large"]);

  assert.match(server, /MAX_NOTES = 40/);
  assert.match(server, /action === "save"/);
  assert.match(server, /action === "delete"/);
  assert.match(server, /crypto\.scryptSync/);
  assert.match(server, /aes-256-gcm/);
  assert.match(server, /legacy single-note|Migrate the v1 single-note key/);

  assert.match(ui, /Thêm ghi chú/);
  assert.match(ui, /Chỉnh sửa ghi chú/);
  assert.match(ui, /Xóa/);
  assert.match(ui, /Đặt mật khẩu/);
  assert.match(ui, /navigator\.share/);
  assert.match(ui, /image\/jpeg,image\/png,image\/webp/);
  assert.match(ui, /canvas\.toDataURL\("image\/jpeg"/);
  assert.match(ui, /btn btn-sm/);
});

test("large addon storage is opt-in and raises only approved addon request limits", () => {
  const pkg = read("services/addons/package.js");
  const runtime = read("services/addons/runtime.js");
  const router = read("routers/addons.js");

  assert.match(pkg, /"storage:large"/);
  assert.match(pkg, /storage:large"[\s\S]*storage:own/);
  assert.match(runtime, /LARGE_STORAGE_BYTES = 6 \* 1024 \* 1024/);
  assert.match(runtime, /permissions\.has\("storage:large"\)/);
  assert.match(router, /permissions\.includes\("storage:large"\) \? 256 \* 1024 : 65536/);
});
