"use strict";
const { check } = require("../zaloBot/common");
const media = require("../zaloBot/media");
const assets = require("../zaloBot/assets");
const facebook = require("../facebook/media");
const actions = require("../facebook/agentActions");

// A file extension or an ftyp prefix alone does not distinguish audio and video.
// Only traverse the fixed container levels leading to track handlers.
function tracks(bytes) {
  const handlers = new Set();
  let count = 0,
    data = false;
  function boxes(start, end, depth) {
    while (start < end) {
      check(++count <= 8192 && end - start >= 8);
      const name = bytes.toString("latin1", start + 4, start + 8);
      let size = bytes.readUInt32BE(start),
        header = 8;
      if (size === 1) {
        check(end - start >= 16);
        size = Number(bytes.readBigUInt64BE(start + 8));
        header = 16;
      } else if (!size) size = end - start;
      check(size >= header && size <= end - start);
      if (!depth && name === "mdat" && size > header) data = true;
      if (name === ["moov", "trak", "mdia"][depth]) boxes(start + header, start + size, depth + 1);
      if (depth === 3 && name === "hdlr" && size >= header + 12)
        handlers.add(bytes.toString("latin1", start + header + 8, start + header + 12));
      start += size;
    }
  }
  boxes(0, bytes.length, 0);
  check(data);
  return handlers;
}

async function validate(channel, item, bytes) {
  check(bytes.length && (item.size == null || item.size === bytes.length));
  let format = item.format || item.name?.split(".").pop().toLowerCase();
  if (item.type === "image" || item.type === "sticker") {
    // Decode a bounded, still image for validation. Return the original bytes, including metadata.
    format = (await media.normalize(bytes)).format;
  } else {
    if (item.type === "voice" || item.type === "audio") {
      if (channel === "telegram") format = "ogg";
      else if (bytes.subarray(0, 4).toString("latin1") === "OggS") format = "ogg";
      else format = facebook.audioFormat(bytes);
    } else if (!format && channel === "facebook") {
      format = actions.fileType(bytes, item.type).format;
    }
    if (item.type === "video") check(["mp4", "mov"].includes(format));
    if (format === "mp4" || format === "mov" || format === "m4a") {
      const roles = tracks(bytes);
      check(format === "m4a" ? roles.has("soun") && !roles.has("vide") : roles.has("vide"));
    }
    if (format === "wav")
      check(
        bytes.length >= 44 &&
          bytes.readUInt32LE(4) + 8 === bytes.length &&
          bytes.includes("fmt ") &&
          bytes.includes("data")
      );
    if (format === "mp3") check(bytes.length > 10 && bytes.some((b, i) => b === 255 && (bytes[i + 1] & 0xe6) === 0xe2));
    const verifier = format === "ogg" ? assets.telegram : assets;
    await verifier.validate({ format, base64: bytes.toString("base64") });
  }
  return { format, mime: format === "ogg" ? "audio/ogg" : media.mime[format] };
}

module.exports = { validate };
