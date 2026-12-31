"use strict";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { createServer } = require("node:net");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { pdf } = require("./mcp-attachments");
const { id } = require("../../services/zaloBot/common");

module.exports = async function privateFiles(t, { endpoint, bearer, messages, invoke, requests, submit }) {
  const reference = format => messages.find(m => m.text === "Test " + format).messageRef;
  const messageRef = reference("aac");
  const key = "ZALO_MCP_CLAMD_SOCKET";
  const previous = process.env[key];
  const path = join(tmpdir(), randomUUID() + ".sock");
  let reply = "stream: Private.Test.Signature FOUND\0";
  let scans = 0;
  const server = createServer(socket => {
    let data = Buffer.alloc(0);
    socket.on("data", chunk => {
      data = Buffer.concat([data, chunk]);
      if (data.length < 14 || data.length < data.readUInt32BE(10) + 18) return;
      assert.equal(data.toString("ascii", 0, 10), "zINSTREAM\0");
      assert.equal(data.readUInt32BE(data.length - 4), 0);
      scans++;
      socket.end(reply);
    });
  });
  t.after(() => {
    server.close();
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
  const post = (format, body, meta = {}) =>
    fetch(endpoint + "/zalo/assets", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + bearer,
        "Content-Type": "application/octet-stream",
        "X-MCP-Meta": Buffer.from(
          JSON.stringify({
            replyToMessageRef: messageRef,
            alias: "Thử thoại",
            format,
            fileName: "Sample." + format,
            ...meta
          })
        ).toString("base64url")
      },
      body
    });
  const denied = async (pending, status, error) => {
    const response = await pending;
    assert.equal(response.status, status, error);
    assert.deepEqual(await response.json(), { error });
  };
  // Repeat one mono AAC silence frame and one MPEG-1 Layer III frame.
  const aac = Buffer.alloc(11 * 7900, Buffer.from("fff15040017ffc01182007", "hex"));
  const frame = Buffer.alloc(417);
  frame.writeUInt32BE(0xfffb9000);
  const mp3 = Buffer.alloc(frame.length * 463, frame);
  delete process.env[key];
  assert.equal((await invoke("bot_info")).scannerConfigured, false);
  await denied(post("aac", aac, { alias: "" }), 400, "invalid_metadata");
  await denied(post("aac", aac, { fileName: "Sample.mp3" }), 400, "invalid_metadata");
  await denied(post("wav", aac), 403, "asset_not_allowed");
  await denied(post("aac", aac, { replyToMessageRef: id() }), 403, "asset_not_allowed");
  assert.equal((await post("aac", Buffer.alloc(10485761))).status, 413);
  await denied(post("mp3", aac), 400, "invalid_asset_format");
  await denied(post("aac", mp3), 400, "invalid_asset_format");
  await denied(post("aac", aac), 503, "scanner_not_configured");
  await denied(post("mp3", mp3), 503, "scanner_not_configured");
  process.env[key] = path;
  await denied(post("aac", aac), 503, "scanner_unavailable");
  server.listen(path);
  await once(server, "listening");
  await denied(post("aac", aac), 422, "asset_rejected");
  reply = "stream: private path ERROR\0";
  await denied(post("pdf", pdf(4096)), 503, "scanner_unavailable");
  assert.deepEqual((await invoke("asset_list", { replyToMessageRef: messageRef })).assets, []);
  assert.equal(requests.length, 0);

  reply = "stream: OK\0";
  process.env[key] = process.env.ZALO_TEST_CLAMD_SOCKET || path;
  for (const [format, body, method] of [
    ["aac", aac, "sendVoice"],
    ["mp3", mp3, "sendFile"],
    ["pdf", pdf(4096), "sendFile"]
  ]) {
    const replyToMessageRef = reference(format);
    const response = await post(format, body, { replyToMessageRef });
    assert.equal(response.status, 201);
    const { assetRef } = await response.json();
    const args = { replyToMessageRef, replyMode: "plain_allowed", assetRef };
    assert.equal((await invoke("private_reply_preview", args)).decision, "review");
    const ticket = await invoke("private_reply_send", { ...args, eventId: "private-" + format });
    assert.equal(ticket.state, "pending_approval");
    assert.equal(await submit(ticket), "accepted");
    const [actual, packet] = requests.at(-1);
    assert.equal(actual, method);
    assert.ok(packet.includes("raw-PRIVATE"));
    assert.ok(packet.includes(body));
    assert.ok(!packet.includes('name="caption"'));
  }
  assert.equal(requests.length, 3);
  if (process.env[key] === path) assert.ok(scans >= 8);
};
