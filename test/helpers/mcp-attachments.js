"use strict";
const assert = require("node:assert/strict");
const { crc32 } = require("node:zlib");
const sharp = require("sharp");
const { Client } = require("../../models/Mcp");
const MiB = 1024 * 1024;

// Over 99% of each large fixture is uncompressed image data. A small private
// ancillary chunk makes the length exact and must be stripped by the encoder.
async function png(size) {
  const width = size < MiB ? 16 : Math.floor(Math.sqrt(size / 3));
  const height = size < MiB ? 16 : Math.floor((size * 0.995) / (3 * width + 1));
  // Incompressible samples also exercise the segmented storage and large
  // multipart request paths after removing the ancillary data.
  const pixels = { width, height, channels: 3 };
  const image =
    size >= 5 * MiB
      ? sharp(require("node:crypto").randomBytes(width * height * 3), { raw: pixels })
      : sharp({ create: { ...pixels, background: "#593588" } });
  const bytes = await image.png({ compressionLevel: 0 }).toBuffer();
  if (size >= MiB) assert.ok(bytes.length > 0.99 * size);
  const chunk = Buffer.alloc(size - bytes.length, 65);
  chunk.writeUInt32BE(chunk.length - 12);
  chunk.write("qaItMCP-test-ancillary", 4);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return Buffer.concat([bytes.subarray(0, -12), chunk, bytes.subarray(-12)]);
}
async function attachments({ channel, clientId, endpoint, bearer, metadata, deliver }) {
  const path = endpoint + "/" + channel + "/assets";
  const post = (meta, body, extra = {}) =>
    fetch(path, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + bearer,
        "Content-Type": "application/octet-stream",
        "X-MCP-Meta": Buffer.from(JSON.stringify(meta)).toString("base64url"),
        ...extra
      },
      body
    });
  // Simulate a new minute without resetting byte reservations or changing the grant.
  await Client.updateOne({ _id: clientId }, { $set: { requests: [] } });
  const meta = { ...metadata, format: "png", fileName: "Example.png" };
  const tiny = await png(4096);
  const missing = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: tiny
  });
  assert.equal(missing.status, 401);
  assert.match(missing.headers.get("www-authenticate"), /^Bearer /);
  assert.equal(
    (await post(meta, tiny, { [channel === "facebook" ? "X-Facebook-Reply-To" : "X-" + channel + "-Meta"]: "extra" }))
      .status,
    415
  );
  assert.equal((await post({ ...meta, format: "exe" }, tiny)).status, 400);
  assert.equal((await post({ ...meta, fileName: "Example.jpg" }, tiny)).status, 400);
  assert.equal((await post(meta, Buffer.from("fake PNG"))).status, 400);
  assert.equal((await post(meta, tiny, { "Content-Encoding": "gzip" })).status, 415);
  const tooBig = await post(meta, Buffer.alloc(10 * MiB + 1));
  assert.equal(tooBig.status, 413);
  assert.deepEqual(await tooBig.json(), { error: "file_too_large", maxBytes: 10 * MiB });
  const prior = await Client.findById(clientId).select("+attachmentBudget").lean();
  for (const n of [1, 5, 10]) {
    const input = await png(n * MiB);
    assert.equal(input.length, n * MiB);
    const reply = await post({ ...meta, ...metadata }, input);
    assert.equal(reply.status, 201, channel + " " + n + " MiB");
    const result = await reply.json();
    assert.equal(result.format, "png");
    assert.match(result.assetRef, /^[\w-]{24}$/);
    assert.ok(Date.parse(result.expiresAt) > Date.now() && Date.parse(result.expiresAt) <= Date.now() + 1800000);
    const packet = await deliver(result.assetRef, n);
    assert.ok(packet.includes("image/png"));
    assert.ok(!packet.includes("qaItMCP-test-ancillary"));
    assert.ok(n === 1 ? packet.length < MiB : packet.length > 4 * MiB && packet.length < 10 * MiB);
  }
  const row = await Client.findById(clientId).select("+attachmentBudget").lean();
  assert.equal(row.attachmentBudget.length, prior.attachmentBudget.length + 3);
  assert.deepEqual(
    row.attachmentBudget.slice(-3).map(x => x.bytes),
    [MiB, 5 * MiB, 10 * MiB]
  );
  await Client.updateOne({ _id: clientId }, { $set: { requests: [] } });
}

// These deterministic frames test the ADTS and Ogg page boundaries used by the upload validators.
function voice(format, size) {
  if (format === "aac") {
    const frame = Buffer.from([255, 241, 80, 128, 1, 31, 252, 0]);
    return Buffer.alloc(size, frame);
  }
  let pageNumber = 0;
  const page = (input, flags) => {
    const buf = Buffer.alloc(28 + input.length);
    buf.write("OggS");
    buf[5] = flags;
    buf.writeUInt32LE(pageNumber++, 18);
    buf[26] = 1;
    buf[27] = input.length;
    input.copy(buf, 28);
    return buf;
  };
  const result = Buffer.alloc(size);
  let offset = 0;
  for (const header of [
    page(Buffer.concat([Buffer.from("OpusHead"), Buffer.from([1, 1]), Buffer.alloc(9)]), 2),
    page(Buffer.concat([Buffer.from("OpusTags"), Buffer.alloc(8)]), 0)
  ])
    offset += header.copy(result, offset);
  while (offset < size) {
    const left = size - offset;
    const length = left <= 282 ? left : Math.min(left - 29, 282);
    offset += page(Buffer.alloc(length - 28, 248), left === length ? 4 : 0).copy(result, offset);
  }
  return result;
}

function pdf(size) {
  const start = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%");
  const trailer = Buffer.from(
    "\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Root 1 0 R /Size 2 >>\nstartxref\n"
  );
  const end = Buffer.from(String(size - trailer.length - 15) + "\n%%EOF\n");
  return Buffer.concat([start, Buffer.alloc(size - start.length - end.length - trailer.length, 65), trailer, end]);
}

// Stub only the scanner's local socket. Require a full framed scan before returning OK.
async function botFiles({ channel, clientId, endpoint, bearer, groupRef, invoke, submit }) {
  const net = require("node:net");
  const path = require("node:path").join(
    require("node:os").tmpdir(),
    "mcp-" + require("node:crypto").randomUUID() + ".sock"
  );
  const key = channel.toUpperCase() + "_MCP_CLAMD_SOCKET";
  const previous = process.env[key];
  let scans = 0;
  const scanner = net.createServer(socket => {
    let received = 0,
      length = 0;
    socket.on("data", chunk => {
      if (!received) {
        if (chunk.toString("ascii", 0, 6) === "zPING\0") return socket.end("PONG\0");
        assert.equal(chunk.toString("ascii", 0, 10), "zINSTREAM\0");
        length = chunk.readUInt32BE(10);
      }
      received += chunk.length;
      if (received === length + 18) {
        scans++;
        socket.end("stream: OK\0");
      }
    });
  });
  scanner.listen(path);
  await require("node:events").once(scanner, "listening");
  try {
    process.env[key] = path;
    const telegram = channel === "telegram";
    const post = (format, body) =>
      fetch(endpoint + "/" + channel + "/assets", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + bearer,
          "Content-Type": "application/octet-stream",
          "X-MCP-Meta": Buffer.from(
            JSON.stringify({ groupRef, format, alias: "Fixture", fileName: "Example." + format })
          ).toString("base64url")
        },
        body
      });
    for (const format of ["pdf", telegram ? "ogg" : "aac"]) {
      const doc = format === "pdf";
      const tool = doc ? "send_file" : "send_voice";
      const method = doc ? (telegram ? "sendDocument" : "sendFile") : "sendVoice";
      assert.equal((await post(format, Buffer.from("Bad data"))).status, 400);
      assert.equal((await post(format, Buffer.alloc(10 * MiB + 1))).status, 413);
      for (const n of [1, 5, 10]) {
        const file = doc ? pdf(n * MiB) : voice(format, n * MiB);
        const res = await post(format, file);
        assert.equal(res.status, 201, channel + " " + format + " " + n);
        const { assetRef } = await res.json();
        const ticket = await invoke(tool, { groupRef, assetRef, eventId: tool + "-" + n });
        assert.equal(ticket.state, "pending_approval");
        const packet = await submit(ticket, method);
        assert.ok(packet.includes(file));
      }
    }
    assert.ok(scans >= 12);
    const sticker = await invoke("asset_upload", { groupRef, format: "sticker", alias: "Approved", sticker: "1482" });
    await submit(
      await invoke("send_sticker", { groupRef, assetRef: sticker.assetRef, eventId: "asset-sticker" }),
      "sendSticker"
    );
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
    scanner.close();
  }
  await Client.updateOne({ _id: clientId }, { $set: { requests: [] } });
}

// Race concurrent nodes at the exact byte boundary, then at the request boundary.
async function quota(clientId) {
  const { reserve } = require("../../services/mcp/attachmentLimits");
  const client = await Client.findById(clientId).lean();
  const entry = { at: new Date(), bytes: 10 * MiB };
  const set = attachmentBudget => Client.updateOne({ _id: clientId }, { $set: { attachmentBudget } });
  const results = () => Promise.all(Array.from({ length: 5 }, () => reserve(client, 10 * MiB)));
  await set(Array(9).fill(entry));
  assert.equal((await results()).filter(Boolean).length, 1);
  assert.equal(await reserve(client, 1), false);
  await set(Array(19).fill({ ...entry, bytes: 1 }));
  assert.equal((await results()).filter(Boolean).length, 1);
  await set(Array(20).fill({ ...entry, at: new Date(0) }));
  assert.equal(await reserve(client, 10 * MiB + 1), false);
  assert.equal(await reserve(client, 10 * MiB), true);
  assert.equal(await reserve({ ...client, generation: "old" }, 1), false);
}
async function personal({ call, receive, manage, claim, receipt, clientId }) {
  const { revision: previous, ...settings } = (await manage("view")).policy;
  await manage("save", { previous, settings: { ...settings, mode: "auto", delay: 0 }, wait: 25 });
  const { Segment } = require("../../models/Facebook");
  const upload = (kind, name, bytes, code) =>
    manage("upload", { kind, name, data: bytes.toString("base64") }, undefined, code);
  const before = await Segment.countDocuments();
  await upload("Document", "guide.pdf", Buffer.from("not a PDF"), 400);
  await upload("Image", "img.png", await png(10 * MiB + 1), 400);
  for (const n of [1, 5, 10]) {
    await upload("Image", "photo.png", await png(n * MiB), 200);
    const item = (await call("facebook_assets_list")).assets.find(a => a.name === "photo.png");
    assert.equal(item.kind, "Image");
    await receive("654321", "Image " + n);
    const original = (await call("facebook_messages_list", { limit: 10 })).messages.find(r => r.text === "Image " + n);
    const args = { assetRef: item.assetRef, replyToMessageRef: original.messageRef };
    assert.equal((await call("facebook_reply_preview", args)).canSend, true);
    const ticket = await call("facebook_reply_send", { ...args, eventId: "photo-" + n });
    assert.equal(ticket.state, "queued");
    const job = await claim();
    assert.equal(job.requestId, ticket.requestId);
    assert.equal(job.asset.file.mime, "image/png");
    const clean = Buffer.from(job.asset.file.data, "base64");
    assert.ok(n === 1 ? clean.length < MiB : clean.length > 4 * MiB && clean.length <= 10000000);
    assert.ok(!clean.includes("qaItMCP-test-ancillary"));
    await receipt(ticket.requestId);
    await manage("removeAsset", undefined, item.assetRef);
  }
  const doc = pdf(10 * MiB);
  await upload("Document", "guide.pdf", doc, 200);
  assert.equal((await Segment.countDocuments()) - before, 4);
  const { assetRef } = (await call("facebook_assets_list")).assets[0];
  await receive("654321", "Document");
  const saved = (await call("facebook_messages_list", { limit: 10 })).messages.find(r => r.text === "Document");
  const args = { assetRef, replyToMessageRef: saved.messageRef, eventId: "document" };
  assert.equal((await call("facebook_reply_send", args)).state, "queued");
  const job = await claim();
  assert.ok(Buffer.from(job.asset.file.data, "base64").equals(doc));
  await receipt(job.requestId);
  await manage("removeAsset", undefined, assetRef);
  assert.equal(await Segment.countDocuments(), before);
  await quota(clientId);
}
module.exports = { attachments, botFiles, personal, quota, pdf };
