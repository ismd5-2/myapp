"use strict";
const { check, unwrap } = require("../zaloBot/common");
const files = require("../zaloBot/media");
const { maxBytes } = require("../mcp/attachmentLimits");
const { safeIncoming } = require("../mcp/chatText");

// Only file IDs delivered by the authenticated webhook enter the encrypted inbox.
// Never expose a provider URL (it contains the bot token) or accept a path from MCP.
function extract(message, caption) {
  if (!message || message.has_protected_content) return;
  let type, item;
  if (Array.isArray(message.photo)) {
    type = "image";
    item = message.photo
      .filter(
        p =>
          Number.isSafeInteger(p?.width) &&
          Number.isSafeInteger(p.height) &&
          p.width > 0 &&
          p.height > 0 &&
          p.width * p.height <= 24000000 &&
          !(p.file_size > files.limit("jpg"))
      )
      .sort((a, b) => b.width * b.height - a.width * a.height)[0];
  } else if (message.sticker && !message.sticker.is_animated && !message.sticker.is_video) {
    type = "sticker";
    item = message.sticker;
  } else if (message.voice) {
    type = "voice";
    item = message.voice;
  } else if (message.video || message.audio) {
    type = "file";
    const audio = {
      "audio/mpeg": "mp3",
      "audio/mp4": "m4a",
      "audio/aac": "aac",
      "audio/ogg": "ogg",
      "audio/wav": "wav"
    };
    const format = message.video ? "mp4" : audio[message.audio.mime_type];
    if (!files.telegramFormats.includes(format)) return;
    item = { ...(message.video || message.audio), file_name: "media." + format };
  } else if (message.document) {
    type = "file";
    item = message.document;
  }
  if (!item || typeof item.file_id !== "string" || !/^[\w-]{1,512}$/.test(item.file_id)) return;
  const size = item.file_size;
  const name = type === "file" ? files.fileName.safeParse(item.file_name).data : undefined;
  const format =
    type === "file"
      ? name?.split(".").pop().toLowerCase()
      : type === "voice"
        ? "ogg"
        : type === "sticker"
          ? "webp"
          : "jpg";
  if (!files.telegramFormats.includes(format)) return;
  if (size !== undefined && (!Number.isSafeInteger(size) || size <= 0 || size > maxBytes)) return;
  return { type, format, fileId: item.file_id, name, size, caption: safeIncoming(caption) };
}

async function download(bot, item, provider, guard) {
  const token = unwrap(bot.token);
  const { result } = await provider.call(token, "getFile", { file_id: item.fileId }, undefined, guard);
  const max = maxBytes;
  if (result?.file_size > max) throw Error("file_too_large");
  check(
    result?.file_id === item.fileId &&
      typeof result.file_path === "string" &&
      result.file_path.length <= 512 &&
      /^(?:[\w-]+\/)*[\w-]+\.[a-zA-Z0-9]{1,10}$/.test(result.file_path) &&
      (result.file_size === undefined ||
        (Number.isSafeInteger(result.file_size) && result.file_size > 0 && result.file_size <= max))
  );
  check((!result.file_size || !item.size || result.file_size === item.size) && (await guard()));
  const bytes = await files.download(
    "https://api.telegram.org/file/bot" + token + "/" + result.file_path,
    ["api.telegram.org"],
    max,
    "telegram"
  );
  check((!result.file_size || result.file_size === bytes.length) && (!item.size || item.size === bytes.length));
  return bytes;
}
module.exports = { extract, download };
