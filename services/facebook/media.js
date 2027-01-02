"use strict";
const { id } = require("../zaloBot/common");
const { blocks } = require("../mcp/chatText");
const files = require("../zaloBot/media");
const assets = require("../zaloBot/assets");
const inbox = require("./inbox");
const { fileLimit } = require("./catalog");
const AppError = require("../appError");

const domains = ["*.fbcdn.net", "*.fbsbx.com"];
const documents = ["pdf", "txt", "csv", "docx", "xlsx", "pptx"];
const audio = ["aac", "wav", "m4a", "mp3"];
const { maxBytes: photoLimit, maxBase64 } = require("../mcp/attachmentLimits");

function extract(attachments) {
  if (!Array.isArray(attachments)) return [];
  const items = [];
  for (const item of attachments.slice(0, 10)) {
    if (!["image", "audio", "file", "video"].includes(item?.type)) continue;
    try {
      const url = files.checkedUrl(item.payload?.url, domains);
      const extension = /\.([a-z0-9]+)$/i.exec(url.pathname)?.[1].toLowerCase();
      if (item.type === "video" && extension && !["mp4", "mov"].includes(extension)) continue;
      if (item.type === "file" && !documents.includes(extension)) continue;
      items.push({
        attachmentRef: id(),
        type: item.type,
        url: url.href,
        ...(item.type === "file" && { format: extension }),
        ...(item.type === "video" && { format: extension || "mp4" })
      });
    } catch {
      // Omit unknown providers without exposing their URLs or dropping valid text.
    }
  }
  return items;
}

function audioFormat(bytes) {
  if (files.signature("m4a", bytes) && bytes.includes("soun") && !bytes.includes("vide")) return "m4a";
  if (files.signature("wav", bytes) && bytes.readUInt32LE(4) + 8 === bytes.length) return "wav";
  if (bytes[0] === 255 && (bytes[1] & 0xf6) === 0xf0) return "aac";
  if (files.signature("mp3", bytes)) return "mp3";
  throw Error("unavailable");
}

async function read(client, { attachmentRef }, guard) {
  const item = await inbox.attachment(client, attachmentRef);
  const { type } = item;
  const limit = photoLimit;
  const bytes = await files.download(item.url, domains, limit, "facebook");
  if (!bytes.length || bytes.length > limit) throw Error("unavailable");
  let block;
  if (type === "image") {
    const photo = await files.normalize(bytes);
    block = { type: "image", mimeType: files.mime[photo.format], data: photo.base64 };
  } else {
    const format = type === "audio" ? audioFormat(bytes) : item.format;
    if (!(type === "audio" ? audio : type === "video" ? ["mp4", "mov"] : documents).includes(format))
      throw Error("unavailable");
    const base64 = bytes.toString("base64");
    // Incoming files stay untrusted. This validates content without scanning or transcription.
    await assets.validate({ format, base64 });
    const mimeType = files.mime[format];
    block =
      type === "audio"
        ? { type: "audio", mimeType, data: base64 }
        : {
            type: "resource",
            resource: { uri: "facebook-attachment://inbox/" + attachmentRef, mimeType, blob: base64 }
          };
  }
  if (!(await guard())) throw Error("unavailable");
  await inbox.attachment(client, attachmentRef);
  return {
    type,
    mimeType: block.mimeType || block.resource.mimeType,
    bytes: Buffer.byteLength(block.data || block.resource.blob, "base64"),
    [blocks]: [block]
  };
}

async function normalize({ base64, format, fileName }, admin = false) {
  if (typeof base64 !== "string" || base64.length > maxBase64) throw Error("unavailable");
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > photoLimit || bytes.toString("base64") !== base64) throw Error("unavailable");
  if (fileName && !fileName.toLowerCase().endsWith("." + format) && !(format === "jpg" && /\.jpeg$/i.test(fileName)))
    throw Error("unavailable");
  const photo = admin ? await files.adminPhoto({ base64 }) : await files.normalize(bytes, format);
  // The Messenger Send API accepts JPEG/PNG. Never relay original bytes.
  if (photo.format === "webp") {
    const jpg = await require("sharp")(Buffer.from(photo.base64, "base64"))
      .flatten({ background: "white" })
      .jpeg({ quality: 86 })
      .toBuffer();
    if (jpg.length > photoLimit) throw Error("unavailable");
    return { format: "jpg", base64: jpg.toString("base64") };
  }
  if (Buffer.byteLength(photo.base64, "base64") > photoLimit) throw Error("unavailable");
  return photo;
}

// Personal Admin uploads have a smaller bridge limit and never enter a Page inbox.
async function adminFile(name, file) {
  if (name === "upload") {
    const header = Buffer.from(file.data.slice(0, 20), "base64");
    if (
      !/^(?:ffd8ff|89504e470d0a1a0a|52494646.{8}57454250)/.test(header.toString("hex")) &&
      !/^image\/(?:jpe?g|png|webp)$/i.test(file.mime) &&
      !/\.(?:jpe?g|png|webp)$/i.test(file.name)
    )
      return file;
  } else if (name !== "goImage" && name !== "secureImage") return file;
  const photo = await normalize({ base64: file.data }, true);
  if (Buffer.byteLength(photo.base64, "base64") > fileLimit) throw new AppError(400, "mcp.fbFileLimit");
  return { name: "photo." + photo.format, mime: files.mime[photo.format], data: photo.base64 };
}

function multipart(peer, { format, base64 }, metadata) {
  if (!["jpg", "png"].includes(format)) throw Error("unavailable");
  const boundary = id();
  const field = key => "--" + boundary + '\r\nContent-Disposition: form-data; name="' + key + '"';
  const fields = {
    recipient: JSON.stringify({ id: peer }),
    messaging_type: "RESPONSE",
    message: JSON.stringify({ attachment: { type: "image", payload: { is_reusable: false } }, metadata })
  };
  const parts = Object.entries(fields)
    .map(([key, value]) => field(key) + "\r\n\r\n" + value + "\r\n")
    .join("");
  const header =
    parts + field("filedata") + '; filename="photo.' + format + '"\r\nContent-Type: ' + files.mime[format] + "\r\n\r\n";
  return {
    contentType: "multipart/form-data; boundary=" + boundary,
    body: Buffer.concat([
      Buffer.from(header),
      Buffer.from(base64, "base64"),
      Buffer.from("\r\n--" + boundary + "--\r\n")
    ])
  };
}
module.exports = { domains, audioFormat, extract, read, normalize, multipart, photoLimit, adminFile };
