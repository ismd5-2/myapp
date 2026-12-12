const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("Personal Notes v2.2 exposes protected editable shares and ten-image UI", () => {
  const manifest = JSON.parse(read("examples/addons/personal-notes/addon.json"));
  const server = read("examples/addons/personal-notes/server.js");
  const ui = read("examples/addons/personal-notes/ui.js");
  assert.doesNotThrow(() => new Function(ui));

  assert.equal(manifest.version, "2.6.0");
  assert.deepEqual(manifest.permissions, ["storage:own", "storage:large", "public:share"]);

  assert.equal(manifest.limits.find(item => item.key === "notes").default, 40);
  assert.equal(manifest.limits.find(item => item.key === "noteImages").default, 10);
  assert.match(server, /action === "save"/);
  assert.match(server, /action === "delete"/);
  assert.match(server, /action === "share"/);
  assert.match(server, /action === "unshare"/);
  assert.match(server, /action === "publicEdit"/);
  assert.match(server, /shareProtected/);
  assert.match(server, /shareAllowEdit/);
  assert.match(server, /api\.publicShare\.set/);
  assert.match(server, /crypto\.scryptSync/);
  assert.match(server, /aes-256-gcm/);
  assert.match(server, /api\.data\.get\("note"\)/);
  assert.match(server, /api\.data\.remove\("note"\)/);

  assert.match(ui, /Thêm ghi chú/);
  assert.match(ui, /Chỉnh sửa ghi chú/);
  assert.match(ui, /Xóa/);
  assert.match(ui, /Đặt mật khẩu/);
  assert.match(ui, /navigator\.share/);
  assert.match(ui, /\/share\/notes\//);
  assert.match(ui, /Mật khẩu link/);
  assert.match(ui, /Cho phép người có link chỉnh sửa note/);
  assert.equal(manifest.limits.find(item => item.key === "noteImages").default, 10);
  assert.match(ui, /imageInput\.multiple = true/);
  assert.match(ui, /image\/jpeg,image\/png,image\/webp/);
  assert.match(ui, /canvas\.toDataURL\("image\/jpeg"/);
  assert.match(ui, /btn btn-sm/);
});

test("large storage and public sharing remain explicit addon capabilities", () => {
  const pkg = read("services/addons/package.js");
  const runtime = read("services/addons/runtime.js");
  const router = read("routers/addons.js");

  assert.match(pkg, /"storage:large"/);
  assert.match(pkg, /storage:large"[\s\S]*storage:own/);
  assert.match(runtime, /LARGE_STORAGE_BYTES = 6 \* 1024 \* 1024/);
  assert.equal(
    require("../../services/addons/governance").defaults({ permissions: ["storage:own", "storage:large"] })
      .storageBytes,
    6 * 1024 * 1024
  );
  assert.match(router, /budget\(doc\.manifest, req\.user\)\.bodyBytes/);
  assert.match(pkg, /"public:share"/);
  assert.match(runtime, /publicShareSet/);
  const notesRouter = read("examples/addons/personal-notes/routers/public.js");
  const urlRouter = read("examples/addons/url-shortener/routers/public.js");
  assert.match(notesRouter, /publicPages\.get\("\/:slug"/);
  assert.match(notesRouter, /publicPages\.post\("\/:slug\/edit"/);
  assert.match(urlRouter, /publicPages\.get\("\/:slug"/);
});
