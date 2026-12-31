"use strict";
const https = require("node:https");
const transport = require("../egress/transport");
const { check, z, sensitive, validation } = require("./common");
const { safeIncoming } = require("../mcp/chatText");
const { fromBufferPromise } = require("yauzl");
const MiB = 1024 * 1024;
const pictures = ["jpg", "png", "webp"];
const inboundTypes = ["image", "sticker", "file", "voice", "link"];
const mime = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  aac: "audio/aac",
  pdf: "application/pdf",
  doc: "application/msword",
  xls: "application/vnd.ms-excel",
  ppt: "application/vnd.ms-powerpoint",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  rtf: "application/rtf",
  txt: "text/plain",
  csv: "text/csv",
  zip: "application/zip",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
  gz: "application/gzip",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  mp4: "video/mp4",
  mov: "video/quicktime",
  gif: "image/gif"
};
const formats = Object.keys(mime);
const telegramFormats = [...formats, "ogg"];
const limit = f => MiB * (pictures.includes(f) ? 10 : ["aac", "ogg"].includes(f) ? 16 : 50);
const family = (f, channel = "zalo") =>
  pictures.includes(f)
    ? "photo"
    : f === (channel === "telegram" ? "ogg" : "aac")
      ? "voice"
      : f === "sticker"
        ? "sticker"
        : "file";
const fileName = z
  .string()
  .max(128)
  .regex(/^[\p{L}\p{N} _()-]+\.[a-zA-Z0-9]{2,5}$/u)
  .refine(v => !sensitive.test(v));
// One Ogg Opus stream. Walk the page lengths, including continued packets,
// so a bare identification header or a truncated final page cannot pass.
function opus(b) {
  let pos = 0,
    page = 0,
    continued = false;
  while (pos + 27 <= b.length) {
    const flags = b[pos + 5],
      count = b[pos + 26];
    if (
      b.toString("latin1", pos, pos + 5) !== "OggS\x00" ||
      !count ||
      pos + 27 + count > b.length ||
      flags & ~7 ||
      Boolean(flags & 2) !== (page === 0) ||
      Boolean(flags & 1) !== continued ||
      b.readUInt32LE(pos + 14) !== b.readUInt32LE(14) ||
      b.readUInt32LE(pos + 18) !== page
    )
      return false;
    const start = pos + 27 + count;
    let end = start;
    for (let i = pos + 27; i < start; i++) end += b[i];
    if (end > b.length || end === start) return false;
    if (
      !page &&
      (count !== 1 ||
        end - start !== 19 ||
        b.toString("latin1", start, start + 8) !== "OpusHead" ||
        b[start + 8] !== 1 ||
        ![1, 2].includes(b[start + 9]) ||
        b[start + 18] !== 0)
    )
      return false;
    if (page === 1 && (end - start < 16 || b.toString("latin1", start, start + 8) !== "OpusTags")) return false;
    continued = b[start - 1] === 255;
    if (flags & 4) return page >= 2 && !continued && end === b.length;
    pos = end;
    page++;
  }
  return false;
}
// An ID3 tag alone isn't audio, and ADTS also starts with an MPEG sync word.
// Check Layer III frame boundaries without decoding untrusted audio.
function mp3Frames(bytes) {
  let pos = 0;
  if (bytes.toString("latin1", 0, 3) === "ID3") {
    if (bytes.length < 10 || bytes[3] < 2 || bytes[3] > 4) return false;
    for (const part of bytes.subarray(6, 10)) {
      if (part > 127) return false;
      pos = pos * 128 + part;
    }
    pos += bytes[3] === 4 && bytes[5] & 16 ? 20 : 10;
  }
  const v1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const v2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
  let frames = 0;
  while (pos + 4 <= bytes.length) {
    if (frames && bytes.length - pos === 128 && bytes.toString("latin1", pos, pos + 3) === "TAG") return true;
    const header = bytes[pos + 1];
    const version = (header >> 3) & 3;
    if (bytes[pos] !== 255 || (header & 0xe6) !== 0xe2 || version === 1) return false;
    const rate = bytes[pos + 2];
    const kbps = (version === 3 ? v1 : v2)[rate >> 4];
    const hz = [44100, 48000, 32000][(rate >> 2) & 3] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    if (!kbps || !hz) return false;
    pos += Math.floor(((version === 3 ? 144000 : 72000) * kbps) / hz) + ((rate >> 1) & 1);
    frames++;
  }
  return frames > 0 && pos === bytes.length;
}
function signature(f, b) {
  if (f === "ogg") return opus(b);
  const magic = {
    jpg: "ffd8ff",
    png: "89504e470d0a1a0a",
    pdf: "255044462d",
    aac: "fff",
    rar: "526172211a07",
    "7z": "377abcaf271c",
    gz: "1f8b",
    gif: "47494638",
    rtf: "7b5c727466",
    doc: "d0cf11e0a1b11ae1",
    xls: "d0cf11e0a1b11ae1",
    ppt: "d0cf11e0a1b11ae1"
  };
  const prefix = b.subarray(0, 16).toString("hex");
  if (f === "webp" && (b.length < 12 || b.readUInt32LE(4) + 8 !== b.length)) return false;
  if (f === "png" && b.subarray(-8).toString("hex") !== "49454e44ae426082") return false;
  if (f === "jpg" && b.subarray(-2).toString("hex") !== "ffd9") return false;
  if (magic[f]) return prefix.startsWith(magic[f]);
  if (["webp", "wav"].includes(f))
    return prefix.startsWith("52494646") && b.toString("ascii", 8, 12) === (f === "wav" ? "WAVE" : "WEBP");
  if (["mp4", "mov", "m4a"].includes(f)) return b.toString("ascii", 4, 8) === "ftyp";
  if (f === "mp3") return prefix.startsWith("494433") || (b[0] === 255 && (b[1] & 224) === 224);
  if (f === "txt" || f === "csv") return require("node:buffer").isUtf8(b) && !b.includes(0);
  return ["docx", "xlsx", "pptx", "zip", "odt", "ods", "odp"].includes(f) && prefix.startsWith("504b0304");
}
async function office(format, bytes) {
  if (!["docx", "pptx", "zip", "odt", "ods", "odp"].includes(format)) return;
  const zip = await fromBufferPromise(bytes, { strictFileNames: true, validateEntrySizes: true });
  try {
    check(zip.entryCount > 0 && zip.entryCount <= 500);
    let left = 100 * MiB;
    const entries = new Set();
    for await (const e of zip.eachEntry()) {
      left -= e.uncompressedSize;
      check(
        left >= 0 &&
          !e.isEncrypted() &&
          !entries.has(e.fileName) &&
          !/(?:\.bin|\.exe|\.cmd|\.js|\.bat|\.vbs|\.scr|\.msi|\.ps1)$|\/(?:embeddings|activeX|macrosheets)\//i.test(
            e.fileName
          )
      );
      entries.add(e.fileName);
    }
    if (format !== "zip")
      check(entries.has({ docx: "word/document.xml", pptx: "ppt/presentation.xml" }[format] || "content.xml"));
  } finally {
    zip.close();
  }
}
async function normalize(bytes, format, channel) {
  check(
    pictures.some(f => signature(f, bytes)),
    "invalid",
    400
  );
  return encodePhoto(bytes, format, false, channel);
}
// Only Admin photo uploads may have a camera trailer or a misleading extension.
// Never pass those bytes to the provider. Re-encode, strip metadata and validate the result.
async function adminPhoto({ base64 }, channel = "zalo") {
  const { check } = validation(channel);
  check(base64.length <= Math.ceil(limit("jpg") / 3) * 4, "photoLarge", 400);
  const bytes = Buffer.from(base64, "base64");
  check(bytes.length <= limit("jpg"), "photoLarge", 400);
  check(bytes.length >= 8 && bytes.toString("base64") === base64, "fileInvalid", 400);
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  check(jpeg || signature("png", bytes) || signature("webp", bytes), "photoFormat", 400);
  try {
    return await encodePhoto(bytes, undefined, true, channel);
  } catch (error) {
    if (error.i18nKey) throw error;
    check(false, /pixel limit/i.test(error.message) ? "photoPixels" : "photoDecode", 400);
  }
}
async function encodePhoto(bytes, format, admin, channel = "zalo") {
  const { check } = validation(channel);
  const image = require("sharp")(bytes, { limitInputPixels: 24000000, failOn: "warning" });
  const meta = await image.metadata(),
    detected = meta.format === "jpeg" ? "jpg" : meta.format;
  check(pictures.includes(detected) && (!format || format === detected), admin ? "photoFormat" : "invalid", 400);
  check(!(meta.pages > 1), admin ? "photoAnimated" : "invalid", 400);
  if (channel === "telegram") {
    check(
      Math.max(meta.width, meta.height) <= 20 * Math.min(meta.width, meta.height),
      admin ? "photoRatio" : "invalid",
      400
    );
    if (detected === "webp") image.flatten({ background: "white" });
  }
  const output = channel === "telegram" && detected === "webp" ? "jpg" : detected;
  const resize = (input, size) =>
    input.rotate().resize({ width: size, height: size, fit: "inside", withoutEnlargement: true });
  if (!admin && output === "png") {
    // PNG quality enables palette quantization in sharp. It can take longer than
    // the upload deadline for detailed photos. Strip metadata without quantizing.
    const encode = size => resize(image.clone(), size).png({ compressionLevel: 4 }).toBuffer();
    let png = await encode(2560);
    // Allow for providers that use decimal MB. At 1500² even raw RGBA fits.
    if (png.length > 10000000) png = await encode(1500);
    check(png.length <= 10000000, "invalid", 400);
    return { format: output, base64: png.toString("base64") };
  }
  const clean = await resize(image, 2560)
    .toFormat(output === "jpg" ? "jpeg" : output, { quality: 86 })
    .toBuffer();
  if (admin && clean.length > limit(detected)) {
    const format = channel === "telegram" ? "jpg" : "webp";
    const fallback = await image
      .clone()
      .toFormat(format === "jpg" ? "jpeg" : format, { quality: 86 })
      .toBuffer();
    check(fallback.length <= limit(format), "photoLarge", 400);
    return { format, base64: fallback.toString("base64") };
  }
  check(clean.length <= limit(detected), "invalid", 400);
  return { format: output, base64: clean.toString("base64") };
}
function checkedUrl(input, domains) {
  check(
    typeof input === "string" &&
      input.length <= 4096 &&
      /^https:\/\/[a-z\d.-]+(?:[/?]|$)/i.test(input) &&
      !/[\\\s#]/.test(input)
  );
  const url = new URL(input);
  check(
    !url.port &&
      !url.username &&
      !url.password &&
      domains.some(d => (d.startsWith("*.") ? url.hostname.endsWith(d.slice(1)) : d === url.hostname))
  );
  return url;
}
function cdn() {
  const extra = (process.env.ZALO_MEDIA_HOSTS || "")
    .split(",")
    .map(h => h.trim().toLowerCase())
    .filter(Boolean);
  return ["*.zdn.vn", "*.zalo.me", "*.zaloapp.com", ...extra];
}
async function download(input, domains, max, service = "zalo") {
  const url = checkedUrl(input, domains);
  const signal = AbortSignal.timeout(14000);
  const agent = (await transport.agent(service, true, signal)) || transport.agentFor(true, [null], service, signal);
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent, signal, maxHeaderSize: 16384 }, response => {
      let length = 0;
      const chunks = [];
      const fail = (reason = "invalid_media") => {
        reject(new Error(reason));
        response.destroy();
      };
      if (response.statusCode !== 200 || response.headers["content-encoding"]) return fail();
      if (Number(response.headers["content-length"]) > max) return fail("file_too_large");
      response.on("error", reject);
      response.on("data", part => {
        length += part.length;
        if (length > max) return fail("file_too_large");
        chunks.push(part);
      });
      response.on("end", () => (length && response.complete ? resolve(Buffer.concat(chunks)) : fail()));
    });
    req.on("error", reject);
  });
}
function extract(hook) {
  const m = hook?.message;
  if (!m) return;
  const kind = hook.event_name.split(".")[1];
  const type = kind === "photo" ? "image" : kind === "video" ? "file" : kind;
  if (!inboundTypes.includes(type)) return;
  const caption = safeIncoming(m.caption);
  if (type === "link") {
    try {
      const url = new URL(m.link_url);
      if (url.protocol !== "https:" || url.username || url.password || url.port || sensitive.test(url.href)) return;
      return {
        type,
        caption,
        site: url.hostname,
        title: safeIncoming(m.title),
        description: safeIncoming(m.description)
      };
    } catch {
      return;
    }
  }
  const url =
    kind === "video"
      ? m.video_url
      : m[{ image: "photo_url", voice: "voice_url", file: "file_url", sticker: "sticker_url" }[type]];
  if (typeof url !== "string" || url.length > 4096 || !url.startsWith("https://")) return;
  const name = fileName.safeParse(kind === "video" ? "video.mp4" : m.file_name);
  const size = Number.isSafeInteger(m.file_size) && m.file_size >= 0 ? m.file_size : undefined;
  return { type, caption, url, ...(type === "file" && { name: name.success ? name.data : undefined, size }) };
}
const styles = z
  .array(
    z.strictObject({
      start: z.number().int().min(0),
      len: z.number().int().positive(),
      st: z
        .array(
          z
            .string()
            .regex(/^(?:b|i|u|s|f_(?:13|15|18|20)|c_(?:050a19|15a85f|f7b503|f27806|db342e)|lst_[12]|ind_[1-5])$/)
        )
        .min(1)
        .max(8)
    })
  )
  .min(1)
  .max(32);
const rich = { parse_mode: z.enum(["markdown", "html"]).optional(), text_styles: styles.optional() };
function validStyle(data) {
  const { parse_mode: mode, text_styles: runs, text } = data;
  if (!mode && !runs) return true;
  if (!text || data.media || data.sticker || data.assetRef || data.templateRef || (mode && runs)) return false;
  if (runs) return runs.every(r => r.start + r.len <= text.length);
  // Do not allow markup to hide a URL or a sensitive term from review.
  if (
    mode === "html" &&
    /[<>&]/.test(text.replace(/<\/?(?:b|strong|i|em|u|s|del|strike|h[1-6]|ul|ol|li|p|div)>/gi, ""))
  )
    return false;
  const plain = text.replace(/<[^>]*>|\{\/?[a-z]+\}|[*_~\u200d]/giu, "");
  return !sensitive.test(plain) && !/(?:https?:|www\.|[\p{L}\d-]+\.[\p{L}]{2,}|\/\/|@all\b)/iu.test(plain);
}
const telegramRich = { text_styles: styles.optional() };
function validTelegramStyle(data) {
  if (data.parse_mode !== undefined) return false;
  const { text_styles: runs, text } = data;
  if (runs === undefined) return true;
  if (!styles.safeParse(runs).success || !text || data.sticker || data.templateRef) return false;
  const boundary = i => i <= text.length && !/[\uDC00-\uDFFF]/.test(text[i] || "");
  let end = 0,
    count = 0;
  for (const { start, len, st } of runs) {
    if (
      start < end ||
      !boundary(start) ||
      !boundary(start + len) ||
      st.some(style => !["b", "i", "u", "s"].includes(style)) ||
      new Set(st).size !== st.length
    )
      return false;
    count += st.length;
    end = start + len;
  }
  return count <= 100;
}
module.exports = {
  telegramFormats,
  telegramRich,
  validTelegramStyle,
  formats,
  mime,
  limit,
  pictures,
  family,
  inboundTypes,
  signature,
  mp3Frames,
  normalize,
  adminPhoto,
  checkedUrl,
  download,
  cdn,
  extract,
  rich,
  validStyle,
  fileName,
  office,
  MiB
};
