"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { extract, download } = require("../../services/telegramBot/media");
const { id, wrap } = require("../../services/zaloBot/common");
const files = require("../../services/zaloBot/media");
const provider = require("../../services/zaloBot/provider");

test("Only Telegram accepts captions on AAC documents while stickers stay standalone", () => {
  const policy = require("../../services/zaloBot/policy");
  const rule = { ...policy.defaults({ groupRate: 2, daily: 10 }), types: ["text", "aac", "sticker"], mode: "auto" };
  const classify = (adapter, format, text = "Caption") =>
    adapter.classify(rule, { text }, { format }, { media: true, auto: true }).decision;
  assert.equal(classify(policy.telegram, "aac"), "allow");
  assert.equal(classify(policy.telegram, "aac", "x".repeat(1025)), "block");
  assert.equal(classify(policy, "aac"), "block");
  for (const adapter of [policy, policy.telegram]) assert.equal(classify(adapter, "sticker"), "block");
});

test("Telegram accepts only supported, unprotected webhook attachments within the MCP and Bot API limits", () => {
  const small = { file_id: id(), width: 80, height: 50 };
  const large = { file_id: id(), width: 1280, height: 960 };
  const photo = [small, large, { ...large, width: 99999 }, { ...large, width: 1500, file_size: 11 * files.MiB }];
  assert.equal(extract({ photo }, "A photo").fileId, large.file_id);
  assert.equal(extract({ photo, has_protected_content: true }), undefined);
  assert.equal(extract({ sticker: { ...small, is_animated: true } }), undefined);
  assert.equal(extract({ sticker: { ...small, is_video: true } }), undefined);
  assert.equal(extract({ sticker: small }).format, "webp");
  assert.equal(extract({ voice: small }).format, "ogg");
  const document = { file_id: id(), file_size: 10 * files.MiB, file_name: "Guide.pdf" };
  assert.equal(extract({ document }).format, "pdf");
  for (const change of [
    { file_id: "../../bad" },
    { file_size: document.file_size + 1 },
    { file_name: "../doc.pdf" },
    { file_name: "script.js" }
  ])
    assert.equal(extract({ document: { ...document, ...change } }), undefined);
});

test("Telegram getFile pins provider file, host, size and authorization before downloading", async t => {
  const token = "1234:" + id(),
    bot = { token: wrap(token) };
  const item = extract({ document: { file_id: id(), file_size: 3, file_name: "notes.txt" } });
  const info = { file_path: "documents/file_1.txt", file_size: 3, file_id: item.fileId };
  let result = info,
    count = 0;
  const api = {
    call: async (value, method, body) => {
      assert.equal(value, token);
      assert.equal(method, "getFile");
      assert.deepEqual(body, { file_id: item.fileId });
      return { result };
    }
  };
  t.mock.method(files, "download", async (url, hosts, limit, channel) => {
    count++;
    assert.deepEqual(hosts, ["api.telegram.org"]);
    assert.equal(channel, "telegram");
    assert.equal(url, "https://api.telegram.org/file/bot" + token + "/" + info.file_path);
    assert.equal(limit, 10 * files.MiB);
    return Buffer.from("abc");
  });
  assert.equal((await download(bot, item, api, () => true)).toString(), "abc");
  await assert.rejects(download(bot, item, api, () => false));
  for (const change of [
    { file_id: id() },
    { file_size: 4 },
    { file_size: 10 * files.MiB + 1 },
    ...["https://example.invalid/f.txt", "../f.txt", "a/%2f/f.txt", "a/f.txt?token=a", "a\\f.txt"].map(file_path => ({
      file_path
    }))
  ]) {
    result = { ...info, ...change };
    await assert.rejects(download(bot, item, api, () => true));
  }
  assert.equal(count, 1);
});

test("Telegram routes an Ogg Opus stream to sendVoice and rejects incomplete or substituted pages", () => {
  const page = (n, flags, body) => {
    const header = Buffer.alloc(28);
    header.write("OggS");
    header[5] = flags;
    header.writeUInt32LE(n, 18);
    header[26] = 1;
    header[27] = body.length;
    return Buffer.concat([header, body]);
  };
  const header = page(0, 2, Buffer.concat([Buffer.from("OpusHead"), Buffer.from([1, 1]), Buffer.alloc(9)]));
  const tags = page(1, 0, Buffer.concat([Buffer.from("OpusTags"), Buffer.alloc(8)]));
  const audio = page(2, 4, Buffer.from([248, 255, 254]));
  const ogg = Buffer.concat([header, tags, audio]);
  const payload = bytes => ({ media: { format: "ogg", base64: bytes.toString("base64") } });
  const packet = provider.telegram.packet("1234", payload(ogg));
  assert.equal(packet.method, "sendVoice");
  assert.match(packet.body.toString(), /Content-Type: audio\/ogg/);
  assert.throws(() => provider.packet("1234", payload(ogg)));
  for (const invalid of [header, Buffer.concat([header, audio]), ogg.subarray(0, -1), Buffer.concat([ogg, header])])
    assert.throws(() => provider.telegram.packet("1234", payload(invalid)));
});
