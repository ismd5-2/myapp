"use strict";
const { forChannels } = require("./channels");
const controlsByChannel = require("./controls");
const files = require("./media");
const limits = require("../mcp/attachmentLimits");
const segmentsByChannel = require("./segments");
const net = require("node:net");
const { fromBufferPromise } = require("yauzl");
const { Client } = require("../../models/Mcp");
const AppError = require("../appError");
const { validation, id, day, wrap, unwrap, hash, sensitive } = require("./common");
const providerByChannel = require("./provider");

module.exports = forChannels(({ channel, label, models, select }) => {
  const controls = select(controlsByChannel);
  const segments = select(segmentsByChannel);
  const { Asset, Target } = models;
  const { check, parse } = validation(channel);
  const provider = select(providerByChannel);
  // Keep the existing localized error for Admin. Only the binary route
  // translates explicitly allowed diagnostic codes into public responses.
  const invalid = diagnosticCode => new AppError(400, channel + ".invalid", {}, { diagnosticCode });
  async function scan(bytes) {
    const path = process.env[channel.toUpperCase() + "_MCP_CLAMD_SOCKET"];
    if (!path?.startsWith("/")) throw invalid("scanner_not_configured");
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ path });
      const fail = () => {
        socket.destroy();
        reject(invalid("scanner_unavailable"));
      };
      const deadline = setTimeout(fail, bytes ? 10000 : 1000);
      socket.once("close", () => clearTimeout(deadline));
      socket.once("error", fail);
      socket.once("connect", () => {
        if (!bytes) return socket.write("zPING\0");
        const size = Buffer.alloc(4);
        size.writeUInt32BE(bytes.length);
        socket.write(Buffer.concat([Buffer.from("zINSTREAM\0"), size, bytes, Buffer.alloc(4)]));
      });
      let answer = "";
      socket.on("data", chunk => {
        answer += chunk.toString("latin1");
        if (answer.length > 128) return fail();
        if (answer.includes("\0")) {
          if (bytes && /^stream: [^\0]+ FOUND\0$/.test(answer)) {
            socket.destroy();
            return reject(invalid("asset_rejected"));
          }
          if (answer !== (bytes ? "stream: OK\0" : "PONG\0")) return fail();
          resolve();
          socket.destroy();
        }
      });
      socket.once("close", () => reject(invalid("scanner_unavailable")));
    });
  }
  async function workbook(bytes) {
    const zip = await fromBufferPromise(bytes, { strictFileNames: true, validateEntrySizes: true });
    try {
      check(zip.entryCount > 2 && zip.entryCount <= 300);
      const seen = new Set();
      let remaining = 8 * 1024 * 1024;
      for await (const entry of zip.eachEntry()) {
        const name = entry.fileName;
        check(
          !entry.isEncrypted() &&
            !seen.has(name) &&
            !/(?:\.bin$|\/(?:embeddings|externalLinks|activeX|macrosheets)\/)/i.test(name)
        );
        seen.add(name);
        remaining -= entry.uncompressedSize;
        check(remaining >= 0);
        if (!["[Content_Types].xml", "xl/workbook.xml"].includes(name)) continue;
        const stream = await zip.openReadStreamPromise(entry);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const xml = Buffer.concat(chunks).toString("utf8");
        check(!/<!DOCTYPE|<!ENTITY|macroEnabled/i.test(xml));
        check(
          name === "xl/workbook.xml"
            ? /<(?:\w+:)?workbook\b/.test(xml)
            : xml.includes("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml")
        );
      }
      check(
        seen.has("xl/workbook.xml") &&
          seen.has("[Content_Types].xml") &&
          [...seen].some(k => /^xl\/worksheets\/sheet\d+\.xml$/.test(k))
      );
    } finally {
      zip.close();
    }
  }
  async function validate(media) {
    const { format, base64 } = provider.media(media);
    const bytes = Buffer.from(base64, "base64");
    if (files.pictures.includes(format)) {
      const sharp = require("sharp");
      const img = sharp(bytes, { limitInputPixels: 16000000, failOn: "warning" });
      const meta = await img.metadata();
      check(meta.format === (format === "jpg" ? "jpeg" : format) && !(meta.pages > 1));
      await img.stats();
    } else if (format === "pdf") {
      const data = bytes.toString("latin1");
      check(
        /^%PDF-[12]\.\d\b/.test(data) && /\b\d+\s+\d+\s+obj\b/.test(data) && /startxref\s+\d+\s+%%EOF\s*$/.test(data)
      );
      check(!/\/(?:JavaScript|JS|Launch|OpenAction|EmbeddedFile|Encrypt|RichMedia|XFA)\b/i.test(data));
    } else if (format === "xlsx") await workbook(bytes);
    else if (format === "aac") {
      let pos = 0;
      while (pos < bytes.length) {
        check(
          pos + 7 <= bytes.length &&
            bytes[pos] === 255 &&
            (bytes[pos + 1] & 0xf6) === 0xf0 &&
            ((bytes[pos + 2] >> 2) & 15) < 13
        );
        const size = ((bytes[pos + 3] & 3) << 11) + (bytes[pos + 4] << 3) + (bytes[pos + 5] >> 5);
        check(size > 7 && pos + size <= bytes.length);
        pos += size;
      }
    } else await files.office(format, bytes);
    return bytes;
  }
  async function verify(media, normalized = false) {
    let bytes;
    try {
      bytes = await validate(media);
      if (channel === "zalo" && media.format === "mp3") check(files.mp3Frames(bytes));
    } catch {
      throw invalid("invalid_asset_format");
    }
    if (
      normalized &&
      files.pictures.includes(media.format) &&
      !process.env[channel.toUpperCase() + "_MCP_CLAMD_SOCKET"]
    )
      return;
    try {
      await scan(bytes);
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw invalid("scanner_unavailable");
    }
  }
  async function prepare(media, clean = false) {
    if (files.pictures.includes(media.format)) {
      try {
        provider.media(media);
        media = await files.normalize(Buffer.from(media.base64, "base64"), media.format, channel);
      } catch {
        throw invalid("invalid_asset_format");
      }
    }
    await verify(media, clean);
    return media;
  }
  const digest = (item, content) =>
    hash(
      item._id,
      item.bot,
      item.client,
      item.groupRef,
      item.targetRevision,
      item.botRevision,
      item.format,
      item.alias,
      item.automatic,
      item.expires.toISOString(),
      content,
      ...(item.generated ? [item.generation, item.kind, item.normalized] : [])
    );
  async function save(bot, input) {
    check((await controls.read()).media && bot.active && bot.verified && bot.groups && bot.mcp);
    check(Boolean(input.media) !== Boolean(input.sticker) && !sensitive.test(input.alias), "invalid", 400);
    const { client, groupRef, alias, automatic } = input;
    const app = await Client.findOne({
      _id: client,
      owner: bot.owner,
      tool: channel + "_group_send",
      [channel + "Version"]: 1,
      [channel + ".botRef"]: bot._id,
      [channel + ".groups.groupRef"]: groupRef
    }).lean();
    const target = await Target.findOne({
      _id: groupRef,
      kind: "GROUP",
      bot: bot._id,
      state: "active",
      owner: bot.owner
    }).lean();
    check(app && target);
    const bytes = input.media ? Buffer.byteLength(input.media.base64, "base64") : 0;
    check(bytes <= limits.maxBytes, "fileLarge", 400);
    check(await limits.reserve(app, bytes), "rateLimited", 429);
    const format = input.media?.format || "sticker";
    const content = input.media ? { media: input.media } : { sticker: input.sticker };
    if (input.media) content.media = await prepare(input.media);
    const row = {
      _id: id(),
      bot: bot._id,
      owner: bot.owner,
      client,
      groupRef,
      targetRevision: target.revision,
      botRevision: bot.revision,
      format,
      alias,
      automatic,
      expires: new Date(Date.now() + input.days * day)
    };
    if (input.media) {
      row.bytes = Buffer.byteLength(content.media.base64, "base64");
      content.media = await segments.persist(bot.owner, row.expires, content.media);
    }
    await Asset.create({ ...row, digest: digest(row, content), body: wrap(content) });
    return { assetRef: row._id };
  }
  async function upload(bot, client, target, { alias, media, sticker }, guard) {
    const settings = await controls.read();
    check(settings.media && !settings.stopped && !sensitive.test(alias));
    if ((await Asset.countDocuments({ client: client._id, generated: true, expires: { $gt: new Date() } })) >= 20)
      throw invalid("asset_quota");
    const normalized = Boolean(media && files.pictures.includes(media.format));
    const content = media ? { media: await prepare(media, normalized) } : { sticker };
    const row = {
      _id: id(),
      client: client._id,
      owner: bot.owner,
      bot: bot._id,
      botRevision: bot.revision,
      groupRef: target._id,
      targetRevision: target.revision,
      kind: target.kind,
      generation: client.generation,
      generated: true,
      normalized,
      alias,
      format: media?.format || "sticker",
      automatic: false,
      expires: new Date(Date.now() + 1800000)
    };
    if (content.media) {
      row.bytes = Buffer.byteLength(content.media.base64, "base64");
      content.media = await segments.persist(bot.owner, row.expires, content.media);
    }
    check(await guard());
    await Asset.create({ ...row, digest: digest(row, content), body: wrap(content) });
    return { assetRef: row._id, alias, format: row.format, expiresAt: row.expires.toISOString() };
  }
  function scope(bot, target, client) {
    return {
      owner: bot.owner,
      bot: bot._id,
      client: client._id,
      groupRef: target._id,
      targetRevision: target.revision,
      botRevision: bot.revision,
      expires: { $gt: new Date() },
      $or: [
        ...(target.kind === "GROUP" ? [{ generated: { $ne: true } }] : []),
        { generated: true, kind: target.kind, generation: client.generation }
      ]
    };
  }
  async function list(bot, target, client, policy, search) {
    check(policy.library && (await controls.read()).media);
    const match = { ...scope(bot, target, client), bytes: { $not: { $gt: limits.maxBytes } } };
    if (search) match.alias = { $regex: search.replace(/[.*+?^$()|[\]\\]/g, "\\$&"), $options: "i" };
    const rows = await Asset.find({ ...match, format: { $in: policy.types } })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    return {
      assets: rows.map(r => ({
        assetRef: r._id,
        alias: r.alias,
        format: r.format,
        bytes: r.bytes,
        expiresAt: r.expires.toISOString()
      }))
    };
  }
  async function get({ bot, target, client, assetRef, digest: expected, dispatch = false }) {
    if (!(await controls.read()).media) return null;
    const row = await Asset.findOne({
      _id: assetRef,
      ...scope(bot, target, client)
    })
      .select("+body")
      .lean();
    if (
      !row ||
      row.bytes > limits.maxBytes ||
      (expected && expected !== row.digest) ||
      (row.format !== "sticker" && !row.normalized && !process.env[channel.toUpperCase() + "_MCP_CLAMD_SOCKET"])
    )
      return null;
    const content = unwrap(row.body);
    if (digest(row, content) !== row.digest) return null;
    if (dispatch) {
      if (!expected) return null;
      if (content.media) {
        content.media = await segments.read(bot.owner, content.media);
        check(Buffer.byteLength(content.media.base64, "base64") <= limits.maxBytes);
        await verify(content.media, row.normalized);
      }
      return content;
    }
    return {
      generated: row.generated,
      digest: row.digest,
      alias: row.alias,
      format: row.format,
      automatic: row.automatic
    };
  }
  return { save, get, validate, list, upload, verify, prepare, scan };
});
