"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const mongoose = require("mongoose");
const { validate } = require("../../services/mcp/incomingFile");
const cache = require("../../services/mcp/downloadCache");
const { id, day } = require("../../services/zaloBot/common");
const media = require("../../services/zaloBot/media");
const telegram = require("../../services/telegramBot/media");
const facebook = require("../../services/facebook/media");
const audio = fs.readFileSync(require.resolve("../fixtures/mcp-voice.aac"));
// 5 blue frames, generated locally by ffmpeg using the color filter.
const video = fs.readFileSync(require.resolve("../fixtures/mcp-video.mp4"));

test("Original voice must be structurally valid, with no transcriber dependency", async () => {
  const voice = media.extract({
    event_name: "message.voice.received",
    message: { voice_url: "https://cdn.zdn.vn/voice" }
  });
  assert.equal((await validate("zalo", voice, audio)).mime, "audio/aac");
  await assert.rejects(validate("zalo", voice, audio.subarray(0, -1)));
  await assert.rejects(validate("zalo", voice, video));
  await assert.rejects(validate("telegram", { type: "voice" }, audio));
  await assert.rejects(validate("zalo", { type: "file", name: "file.pdf" }, audio));
  await assert.rejects(validate("zalo", { type: "file", name: "voice.aac", size: 1 }, audio));
  await assert.rejects(validate("facebook", { type: "image" }, audio));
  assert.equal(telegram.extract({ audio: { file_id: id(), mime_type: "audio/mpeg" } }).format, "mp3");
  assert.equal(telegram.extract({ audio: { file_id: id(), mime_type: "application/octet-stream" } }), undefined);
});

test("Native videos go through the file policy, container boundaries and track checks", async () => {
  const message = { video_url: "https://cdn.zdn.vn/sample" };
  const files = {
    zalo: media.extract({ event_name: "message.video.received", message }),
    telegram: telegram.extract({ video: { file_id: id(), file_size: video.length } }),
    facebook: facebook.extract([{ type: "video", payload: { url: "https://cdn.fbsbx.com/sample.mp4" } }])[0]
  };
  assert.equal(files.zalo.type, "file");
  assert.equal(files.telegram.type, "file");
  assert.equal(telegram.extract({ video: { file_id: id() }, has_protected_content: true }), undefined);
  for (const [channel, item] of Object.entries(files)) {
    assert.equal((await validate(channel, item, video)).mime, "video/mp4");
    await assert.rejects(validate(channel, item, video.subarray(0, 16)));
    await assert.rejects(validate(channel, item, Buffer.from("xxxxftypmoovmdatsounvide")));
  }
  await assert.rejects(validate("zalo", { type: "file", name: "audio.m4a" }, video));
});

test("Binary cache authenticates contents, owner-scoped key and immutable expiry, including 10 MiB", async t => {
  const model = mongoose.model("McpDownloadCache");
  let stored;
  t.mock.method(model, "create", async row => {
    stored = row;
  });
  t.mock.method(model, "findOne", () => ({ select: async () => stored }));
  const expires = Date.now() + day;
  const bytes = Buffer.alloc(10 * 1024 * 1024, 7);
  await cache.put("a", expires, bytes);
  assert.equal(stored.body.length, bytes.length);
  assert.ok(!stored.body.equals(bytes));
  assert.deepEqual(await cache.read("a", expires), bytes);
  await assert.rejects(cache.read("b", expires));
  await assert.rejects(cache.read("a", expires + 1));
  stored.body[0] ^= 1;
  await assert.rejects(cache.read("a", expires));
  assert.equal(await cache.read("a", Date.now() - 1), null);
  await cache.put("b", expires, Buffer.alloc(bytes.length + 1));
  await cache.put("c", Date.now() + 60000, bytes);
  assert.equal(model.create.mock.callCount(), 1);
});
