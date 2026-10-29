const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("URL shortener addon exposes custom protected links", () => {
  const manifest = JSON.parse(read("examples/addons/url-shortener/addon.json"));
  const server = read("examples/addons/url-shortener/server.js");
  const ui = read("examples/addons/url-shortener/ui.js");

  assert.equal(manifest.id, "url-shortener");
  assert.equal(manifest.version, "1.3.0");
  assert.deepEqual(manifest.permissions, ["storage:own", "public:share"]);
  assert.doesNotThrow(() => new Function(ui));

  assert.equal(manifest.limits.find(item => item.key === "links").default, 100);
  assert.match(server, /kind: "url"/);
  assert.match(server, /api\.publicShare\.set/);
  assert.match(server, /passwordMode/);
  assert.match(ui, /\/share\/url\//);
  assert.match(ui, /Mật khẩu link/);
  assert.match(ui, /Tạo link ngắn/);
  assert.match(ui, /btn btn-sm/);
});

test("public share clients provide countdown and Notes downloads", () => {
  const note = read("examples/addons/personal-notes/assets/public-note-share.js");
  const url = read("examples/addons/url-shortener/assets/public-url-share.js");

  assert.doesNotThrow(() => new Function(note));
  assert.doesNotThrow(() => new Function(url));
  assert.match(note, /text\/plain;charset=utf-8/);
  assert.match(note, /application\/pdf/);
  assert.match(note, /jpegPagesToPdf/);
  assert.match(note, /\/share\/notes\//);
  assert.match(url, /let seconds = 5/);
  assert.match(url, /location\.assign/);
  assert.match(url, /Chuyển|redirect/i);
});
