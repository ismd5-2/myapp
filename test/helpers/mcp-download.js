"use strict";
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { Client } = require("../../models/Mcp");
const { Event, Conversation } = require("../../models/ZaloInbox");
const cache = require("../../services/mcp/downloadCache");
const { id, day } = require("../../services/zaloBot/common");
const { maxBytes } = require("../../services/mcp/attachmentLimits");

function reader(endpoint, channel, bearer) {
  return async (message, bytes, mime, index = 0) => {
    const path = endpoint + "/" + channel + "/attachments";
    const refs = { messageRef: message.messageRef, attachmentRef: message.attachments[index].attachmentRef };
    const get = (input = refs, url = path) =>
      fetch(url, {
        headers: {
          Authorization: "Bearer " + bearer,
          "X-MCP-Meta": Buffer.from(JSON.stringify(input)).toString("base64url")
        }
      });
    const result = await get();
    assert.equal(result.status, 200, result.status !== 200 ? await result.text() : undefined);
    assert.equal(result.headers.get("content-type").split(";")[0], mime);
    assert.equal(result.headers.get("content-length"), String(bytes.length));
    assert.ok(Date.parse(result.headers.get("x-mcp-expires-at")) <= Date.now() + day);
    assert.match(result.headers.get("cache-control"), /no-store/);
    assert.match(result.headers.get("content-disposition"), /^attachment;/);
    assert.equal(result.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await result.arrayBuffer()), bytes);
    return { get, refs, path };
  };
}

async function voice({ t, clientId, post, invoke, endpoint, bearer, download }) {
  const reset = () => Client.updateOne({ _id: clientId }, { $set: { requests: [] } });
  await reset();
  // Mono 16kHz AAC/ADTS generated with ffmpeg/flite ("Voice message"), no customer data.
  const audio = require("node:fs").readFileSync(require.resolve("../fixtures/mcp-voice.aac"));
  const send = () => post("PRIVATE", "voice", { voice_url: "https://cdn.zdn.vn/private-voice" });
  await send();
  const msg = (await invoke("private_messages_list")).messages.find(m => m.type === "voice");
  assert.ok(msg?.attachments?.length);
  download.mock.mockImplementation(async () => audio);
  const read = reader(endpoint, "zalo", bearer);
  const { get, refs, path } = await read(msg, audio, "audio/aac");
  const before = download.mock.callCount();
  const collection = mongoose.connection.collection("mcpdownloadcache");
  const row = await collection.findOne({ bytes: audio.length });
  assert.equal(row.body.length(), audio.length);
  assert.ok(!row.body.value().equals(audio));
  assert.equal(+row.expires, Date.parse(msg.receivedAt) + day);
  await read(msg, audio, "audio/aac");
  assert.equal(download.mock.callCount(), before);
  assert.equal((await fetch(path)).status, 401);
  assert.equal((await get({ ...refs, url: "https://127.0.0.1" })).status, 400);
  assert.equal((await get(refs, path + "?x=y")).status, 400);
  assert.equal((await get(refs, endpoint + "/telegram/attachments")).status, 403);
  assert.equal((await get({ ...refs, messageRef: id() })).status, 403);
  const conversation = await Conversation.findById(msg.conversationRef);
  assert.ok(conversation.startedAt);
  await Conversation.updateOne({ _id: msg.conversationRef }, { $unset: { startedAt: 1 } });
  assert.equal((await get()).status, 403);
  await Conversation.updateOne({ _id: msg.conversationRef }, { $set: { startedAt: conversation.startedAt } });
  assert.equal(download.mock.callCount(), before);
  // Simulate the next day without advancing the OAuth session clock.
  await Event.collection.updateOne({ _id: msg.messageRef }, { $set: { createdAt: new Date(Date.now() - day) } });
  assert.equal((await get()).status, 410);
  const snapshot = await collection.find({}).project({ bytes: 1 }).toArray();
  const model = mongoose.model("McpDownloadCache");
  await model.createIndexes();
  assert.ok((await collection.indexes()).some(i => i.key.expires && i.expireAfterSeconds === 0));
  const failure = t.mock.method(model, "findOneAndDelete", () => {
    throw Error("missed tick");
  });
  await assert.rejects(cache.sweep(+row.expires - 120000), /missed tick/);
  failure.mock.restore();
  const stats = await cache.sweep(+row.expires - 60000);
  assert.deepEqual(stats, { files: snapshot.length, bytes: snapshot.reduce((n, f) => n + f.bytes, 0) });
  assert.equal(await collection.countDocuments({}), 0);
  assert.equal((await get()).status, 410);
  await invoke("private_messages_ack", { messageRefs: [msg.messageRef] });
  await send();
  const latest = (await invoke("private_messages_list")).messages.find(m => m.type === "voice");
  const input = { messageRef: latest.messageRef, attachmentRef: latest.attachments[0].attachmentRef };
  download.mock.mockImplementation(async () => Buffer.alloc(maxBytes + 1));
  assert.equal((await get(input)).status, 413);
  download.mock.mockImplementation(async () => Buffer.from("fake voice"));
  assert.equal((await get(input)).status, 415);
  assert.equal(await collection.countDocuments({}), 0);
  await Client.updateOne(
    { _id: clientId },
    { $set: { downloadBudget: Array.from({ length: 10 }, () => ({ at: new Date(), bytes: maxBytes })) } }
  );
  download.mock.mockImplementation(async () => audio);
  assert.equal((await get(input)).status, 429);
  const deniedCount = download.mock.callCount();
  await Client.updateOne(
    { _id: clientId },
    { $set: { downloadBudget: Array.from({ length: 20 }, () => ({ at: new Date(), bytes: 1 })) } }
  );
  assert.equal((await get(input)).status, 429);
  assert.equal(download.mock.callCount(), deniedCount);
  await Client.updateOne({ _id: clientId }, { $unset: { downloadBudget: 1 } });
  download.mock.mockImplementation(async () => {
    await invoke("private_messages_ack", { messageRefs: [latest.messageRef] });
    return audio;
  });
  assert.equal((await get(input)).status, 403);
  assert.equal(await collection.countDocuments({}), 0);
  await reset();
  const max = Buffer.alloc(maxBytes, 97);
  await post("PRIVATE", "file", {
    file_url: "https://cdn.zdn.vn/limit",
    file_name: "Limit.txt",
    file_size: max.length
  });
  const doc = (await invoke("private_messages_list")).messages.find(m => m.type === "file");
  download.mock.mockImplementation(async () => max);
  const downloaded = await read(doc, max, "text/plain");
  await invoke("private_messages_ack", { messageRefs: [doc.messageRef] });
  assert.equal((await downloaded.get()).status, 403);
  await reset();
}
module.exports = { reader, voice };
