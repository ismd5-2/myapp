"use strict";
const { validation, message, text, sensitive } = require("./common");
const format = require("../../admin-assets/js/zalo-format");
const files = require("./media");
const segmentsByChannel = require("./segments");
const providerByChannel = require("./provider");
const assetsByChannel = require("./assets");
const { forChannels } = require("./channels");

module.exports = forChannels(({ channel, select }) => {
  const { check } = validation(channel);
  const telegram = channel === "telegram";
  const segments = select(segmentsByChannel);
  const provider = select(providerByChannel);
  const assets = select(assetsByChannel);

  function parseSend(schema, body) {
    const result = schema.safeParse(body);
    if (result.success) return result.data;
    const field = result.error.issues[0]?.path[0];
    if (field === "text") {
      check(typeof body.text === "string" && body.text.trim(), "emptyText", 400);
      check(body.text.length <= 2000, "textLimit", 400);
      check(text.safeParse(body.text).success, "textEncoding", 400);
      check(false, sensitive.test(body.text.normalize("NFKC").replace(/\u200d/g, "")) ? "secretText" : "linkText", 400);
    }
    const reason = {
      media: "fileInvalid",
      staged: "uploadInvalid",
      text_styles: "badStyles",
      parse_mode: "badStyles",
      sticker: "stickerInvalid",
      separate: "splitInvalid"
    };
    check(false, reason[field] || "sendInvalid", 400);
  }
  function content(input) {
    const { text, parse_mode, text_styles, separate, sticker, media } = input;
    const photo = files.pictures.includes(media?.format);
    check(text || media || sticker, "sendEmpty", 400);
    check(!sticker || (!text && !media), "stickerAlone", 400);
    check(telegram || !text || media?.format !== "aac", "voiceAlone", 400);
    check(!separate || (photo && text), "splitInvalid", 400);
    check(!(parse_mode && text_styles), "badStyles", 400);
    check(!(parse_mode || text_styles) || (text && !sticker && (telegram || !media || separate)), "captionPlain", 400);
    let data = { text, parse_mode, text_styles };
    if (parse_mode === "html") {
      try {
        data = format.html(text, channel);
      } catch (error) {
        const known = ["emptyText", "htmlTag", "htmlStyle", "htmlAttribute", "htmlSyntax", "styleLimit"];
        check(false, known.includes(error.message) ? error.message : "htmlSyntax", 400);
      }
      // Check the visible message as well as concatenated text across block boundaries.
      for (const plain of [data.text, data.text.replace(/\n/g, ""), text.replace(/<[^>]*>/g, "")]) {
        const normalized = plain.normalize("NFKC").replace(/\u200d/g, "");
        check(!sensitive.test(normalized), "secretText", 400);
        check(!/(?:https?:|www\.|[\p{L}\d-]+\.[\p{L}]{2,}|\/\/)/iu.test(normalized), "linkText", 400);
      }
      check(message.safeParse(data.text).success, "textEncoding", 400);
    }
    if (telegram) {
      check(files.validTelegramStyle(data), "badStyles", 400);
      check(!media || separate || !data.text || data.text.length <= 1024, "captionLimit", 400);
    } else check(files.validStyle(data), parse_mode === "markdown" ? "markupBlocked" : "badStyles", 400);
    return data;
  }

  async function prepare(owner, input, { requireScan = false } = {}) {
    const data = content(input);
    const { sticker, separate } = input;
    let media = input.media;
    if (!media) return { topic: sticker ? "sticker" : "text", payload: { ...data, sticker } };
    const identity = separate ? { media, followUp: data } : { ...data, media };
    if (files.pictures.includes(media.format)) {
      media = await files.adminPhoto(media, channel);
      provider.media(media);
    } else {
      try {
        provider.media(media);
      } catch {
        check(false, "fileInvalid", 400);
      }
      if (
        requireScan ||
        input.staged ||
        (telegram && Buffer.byteLength(media.base64, "base64") > 512 * 1024) ||
        !["aac", "xlsx", "pdf"].includes(media.format)
      )
        await assets.verify(media);
    }
    media = await segments.persist(owner, new Date(Date.now() + 600000), media);
    return {
      identity,
      topic: separate ? "photoThenText" : media.format,
      payload: separate ? { media, followUp: data } : { media, ...data }
    };
  }
  return { parseSend, content, prepare };
});
