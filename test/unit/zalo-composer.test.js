"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const format = require("../../admin-assets/js/zalo-format");
const { prepare, content, parseSend } = require("../../services/zaloBot/adminMessage");
const provider = require("../../services/zaloBot/provider");
const files = require("../../services/zaloBot/media");
const picture = (width = 16, height = 12) => sharp({ create: { width, height, channels: 3, background: "#154ecd" } });
const image = bytes => ({ format: "jpg", base64: bytes.toString("base64") });
const html = text => content({ parse_mode: "html", text });
test("Zalo preview and delivery agree on UTF-16 ranges, nested tags, colors and inline declarations", () => {
  const source = '🥣 <b color="red">Bạn <i>ơi</i></b>';
  const payload = html(source);
  assert.deepEqual(payload, {
    text: "🥣 Bạn ơi",
    text_styles: [
      { start: 3, len: 4, st: ["b", "c_db342e"] },
      { start: 7, len: 2, st: ["b", "c_db342e", "i"] }
    ]
  });
  assert.deepEqual(format.html(source), payload);
  assert.deepEqual(provider.packet("chat", payload).fields, { chat_id: "chat", ...payload });
  assert.deepEqual(
    html(
      '<p style="font-size:20px;color:#f27806;font-weight:700;text-decoration:underline line-through;font-style:italic">A &amp; B</p>'
    ).text_styles,
    [{ start: 0, len: 5, st: ["b", "c_f27806", "f_20", "i", "s", "u"] }]
  );
  assert.equal(html("<div>A</div><div>B</div>").text, "A\nB");
  for (const [name, color] of Object.entries(format.colors))
    assert.deepEqual(html('<u style="color:' + name + '">A</u>').text_styles[0].st, ["c_" + color, "u"]);
  assert.deepEqual(format.markdown("{red}**Hi**{/red}"), html('<b color="red">Hi</b>'));
  assert.deepEqual(format.apply(["b", "c_db342e", "f_13"], "c_15a85f"), ["b", "c_15a85f", "f_13"]);
  assert.deepEqual(format.apply(["b", "u"], "b", false), ["u"]);
});
test("Zalo HTML rejects unknown markup, unsupported attributes, hidden links and sensitive fragments", () => {
  for (const [raw, reason] of [
    ['<b onclick="x">A</b>', "htmlAttribute"],
    ['<b style="position:absolute">A</b>', "htmlStyle"],
    ['<b style="color:blue">A</b>', "htmlStyle"],
    ['<b style="color:url(x)">A</b>', "htmlStyle"],
    ['<b color="red" color="green">A</b>', "htmlAttribute"],
    ['<b style="font-size:99px">A</b>', "htmlStyle"],
    ["<b>Chào<b>", "htmlSyntax"],
    ["<b><u>Hi</b></u>", "htmlSyntax"],
    ["<script>x</script>", "htmlTag"],
    ["<b> </b>", "emptyText"],
    ["pa<b>ss</b>word", "secretText"],
    ["<b>pa</b><div>ssword</div>", "secretText"],
    ["exa<b>mple</b>.com", "linkText"],
    ["<b>x</b> ".repeat(33), "styleLimit"]
  ])
    assert.throws(() => html(raw), { i18nKey: "zalo." + reason });
});
test("Admin re-encodes camera JPEG trailers and detects PNG/WebP irrespective of the photo suffix", async () => {
  const trailer = Buffer.from("extra-camera-data");
  const jpeg = await picture(3000, 30).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const bytes = Buffer.concat([jpeg, trailer]);
  const prepared = await prepare(null, { media: image(bytes), text: "Xin chào" });
  const photo = prepared.payload.media;
  assert.equal(photo.format, "jpg");
  const clean = Buffer.from(photo.base64, "base64");
  const meta = await sharp(clean).metadata();
  assert.equal(meta.exif, undefined);
  assert.equal(meta.height, 2560);
  assert.equal(clean.includes(trailer), false);
  const single = provider.packet("chat", prepared.payload);
  assert.equal(single.method, "sendPhoto");
  assert(single.body.includes(Buffer.from("Xin chào")));
  assert(!single.body.includes(Buffer.from("parse_mode")));
  assert.throws(() => provider.media(image(bytes)));
  await assert.rejects(files.normalize(bytes, "jpg"));
  for (const type of ["png", "webp"]) {
    const media = image(await picture().toFormat(type).toBuffer());
    const result = await prepare(null, {
      media,
      separate: true,
      text: '<b color="red">Xin chào</b>',
      parse_mode: "html"
    });
    assert.equal(result.topic, "photoThenText");
    assert.equal(result.payload.media.format, type);
    const packet = provider.packet("chat", result.payload);
    assert.equal(packet.method, "sendPhoto");
    assert(!packet.body.includes(Buffer.from("caption")));
    assert(!packet.body.includes(Buffer.from("Xin chào")));
    assert.deepEqual(result.payload.followUp, html('<b color="red">Xin chào</b>'));
  }
});
test("Rejected photos, attachments and incompatible formatting have specific diagnostics", async () => {
  await assert.rejects(files.adminPhoto(image(Buffer.from("no image here"))), { i18nKey: "zalo.photoFormat" });
  await assert.rejects(files.adminPhoto(image(Buffer.from("ffd8ff000102030405", "hex"))), {
    i18nKey: "zalo.photoDecode"
  });
  await assert.rejects(files.adminPhoto(image(await picture(6000, 4001).jpeg().toBuffer())), {
    i18nKey: "zalo.photoPixels"
  });
  await assert.rejects(files.adminPhoto({ base64: "a".repeat(14 * 1024 * 1024) }), { i18nKey: "zalo.photoLarge" });
  const media = { format: "jpg" };
  for (const [input, reason] of [
    [{ media, text: "a", parse_mode: "html" }, "captionPlain"],
    [{ media, sticker: "1" }, "stickerAlone"],
    [{ media, separate: true }, "splitInvalid"],
    [{ separate: true, text: "Hi" }, "splitInvalid"],
    [{ media: { format: "aac" }, text: "Hi" }, "voiceAlone"],
    [{}, "sendEmpty"],
    [{ text: "Hi", text_styles: [{ start: 0, len: 3, st: ["i"] }] }, "badStyles"],
    [{ media, separate: true, text: "<b>oops", parse_mode: "html" }, "htmlSyntax"]
  ])
    assert.throws(() => content(input), { i18nKey: "zalo." + reason });
});

test("Admin reports why the send form was rejected before queueing", () => {
  const { z, message } = require("../../services/zaloBot/common");
  const schema = z.strictObject({ text: message.optional(), media: provider.attachment.optional(), ...files.rich });
  for (const [input, key] of [
    [{ text: "   " }, "emptyText"],
    [{ text: "X".repeat(2001) }, "textLimit"],
    [{ text: "a\u0001b" }, "textEncoding"],
    [{ text: "https://example.invalid" }, "linkText"],
    [{ text: "Mã xác thực" }, "secretText"],
    [{ parse_mode: "unsupported" }, "badStyles"],
    [{ media: { format: "jpg", base64: "!" } }, "fileInvalid"]
  ])
    assert.throws(() => parseSend(schema, input), { i18nKey: "zalo." + key });
});
