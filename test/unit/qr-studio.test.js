const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("QR Studio exposes 31 dynamic QR content types, Event QR and batch APIs", () => {
  const manifest = JSON.parse(read("examples/addons/qr-studio/addon.json"));
  const service = require("../helpers/addon-source").service("qr-studio", "qrStudio");
  const router = read("examples/addons/qr-studio/routers/index.js");

  assert.equal(manifest.id, "qr-studio");
  assert.equal(manifest.version, "1.4.0");
  assert.equal(service.TYPES.length, 31);
  for (const type of [
    "link",
    "pdf",
    "image",
    "pdf-menu",
    "google-docs",
    "google-drive",
    "google-forms",
    "google-sheets",
    "google-reviews",
    "instagram",
    "facebook",
    "telegram",
    "tiktok",
    "x",
    "youtube",
    "spotify",
    "linkedin",
    "paypal",
    "map",
    "text",
    "wifi",
    "whatsapp",
    "application",
    "audio",
    "pptx",
    "phone",
    "email",
    "sms",
    "vcard",
    "event",
    "video"
  ])
    assert.ok(service.TYPES.includes(type), type);

  const matrix = service.matrix("https://example.com/share/qr/test");
  assert.ok(matrix.size >= 21);
  assert.equal(matrix.data.length, matrix.size * matrix.size);
  assert.ok(matrix.data.some(Boolean));

  assert.equal(service.normalizeSlug("Menu Quán Quang"), "menu-quan-quang");
  assert.equal(service.normalizeSlug("  qr___Demo  "), "qr-demo");
  assert.equal(service.normalizeSlug(""), "");
  assert.equal(service.publicKey({ publicId: "generated-id" }), "generated-id");
  assert.equal(service.publicKey({ publicId: "generated-id", customSlug: "menu-quan-quang" }), "menu-quan-quang");

  assert.match(router, /items\/batch/);
  assert.match(router, /batchCreate/);
  assert.match(router, /items\/:id\/stats/);
  assert.match(router, /items\/:id\/transfer/);
  assert.match(router, /items\/:id\/clone/);
  assert.match(router, /express\.raw/);
  assert.match(router, /share\/qr|publicPages/);
  assert.match(router, /result\.state === "active" && result\.item\.type === "link"/);
  assert.match(router, /res\.redirect\(302, result\.item\.content\.url\)/);
});

test("QR Studio browser bundles parse and expose design, export and scanner features", () => {
  const ui = read("examples/addons/qr-studio/assets/qr-studio.js");
  const renderer = read("examples/addons/qr-studio/assets/qr-studio-render.js");
  const publicUi = read("examples/addons/qr-studio/assets/public-qr.js");

  assert.doesNotThrow(() => new Function(ui));
  assert.doesNotThrow(() => new Function(renderer));
  assert.doesNotThrow(() => new Function(publicUi));

  assert.match(ui, /QR Studio/);
  assert.match(ui, /BarcodeDetector/);
  assert.match(ui, /data-tab="batch"/);
  assert.match(ui, /data-batch-lines/);
  assert.match(ui, /Event \/ Calendar|Sự kiện \/ Lịch/);
  assert.match(ui, /data-download-menu/);
  assert.match(ui, /\["png", "svg", "pdf"\]/);
  assert.match(ui, /App\.actionMenu/);
  assert.match(ui, /data-max-scans/);
  assert.match(ui, /data-starts/);
  assert.match(ui, /data-expires/);
  assert.match(ui, /data-custom-slug/);
  assert.match(ui, /\/share\/qr\//);
  assert.match(ui, /item\.customSlug \|\| item\.publicId/);
  assert.match(ui, /transfer/);
  assert.match(ui, /btn btn-sm/);
  assert.match(ui, /downloadManagedQr/);
  assert.match(ui, /dropdown-menu dropdown-menu-end/);
  assert.match(ui, /Tải mã QR \(PNG\)/);
  assert.match(ui, /Tải mã QR \(SVG\)/);
  assert.match(ui, /Tải mã QR \(PDF\)/);
  assert.match(ui, /data-bs-toggle/);

  assert.match(renderer, /application\/pdf/);
  assert.match(renderer, /image\/svg\+xml/);
  assert.match(renderer, /pattern/);
  assert.match(renderer, /logoMode/);
  assert.match(publicUi, /BEGIN:VCARD/);
  assert.match(publicUi, /BEGIN:VCALENDAR/);
  assert.match(publicUi, /DTSTART:/);
  assert.match(publicUi, /WIFI:T:/);
});

test("QR Studio model keeps custom URLs globally unique without affecting legacy QR IDs", () => {
  const model = read("examples/addons/qr-studio/models/AddonQrCode.js");
  assert.match(model, /customSlug/);
  assert.match(model, /partialFilterExpression/);
  assert.match(model, /unique: true/);
});
