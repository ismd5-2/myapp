"use strict";
const { randomBytes } = require("node:crypto");
const transport = require("../egress/transport");
const { validation, unwrap, z, text } = require("./common");
const { forChannels } = require("./channels");
const files = require("./media");
module.exports = forChannels(({ channel }) => {
  const telegram = channel === "telegram";
  const { check, parse } = validation(channel);
  const api = new Set([
    "getMe",
    "getWebhookInfo",
    "setWebhook",
    ...(telegram
      ? ["getChatMember", "sendDocument", "deleteWebhook", "sendVoice", "sendChatAction", "getFile"]
      : ["testWebhook", "sendFile", "sendVoice", "deleteWebhook", "sendChatAction", "getUpdates"]),
    "sendMessage",
    "sendPhoto",
    "sendSticker"
  ]);
  const storefront = new Set([
    "answerCallbackQuery",
    "editMessageText",
    "deleteMessage",
    "sendInvoice",
    "answerPreCheckoutQuery",
    "getStarTransactions",
    "refundStarPayment"
  ]);
  function entities(data) {
    if (!data.text_styles) return {};
    const types = { b: "bold", i: "italic", u: "underline", s: "strikethrough" };
    return {
      entities: data.text_styles.flatMap(({ start, len, st }) =>
        st.map(style => ({ type: types[style], offset: start, length: len }))
      )
    };
  }
  const attachment = z.strictObject({
    format: z.enum(telegram ? files.telegramFormats : files.formats),
    fileName: files.fileName.optional(),
    base64: z
      .string()
      .max(70000000)
      .regex(/^[a-zA-Z0-9+/]+={0,2}$/)
  });
  function media(input) {
    const item = parse(attachment, input);
    const bytes = Buffer.from(item.base64, "base64");
    check(
      bytes.length <= files.limit(item.format) &&
        bytes.length >= (["txt", "csv"].includes(item.format) ? 1 : 8) &&
        (!item.fileName || item.fileName.toLowerCase().endsWith("." + item.format)) &&
        bytes.toString("base64") === item.base64 &&
        files.signature(item.format, bytes),
      "invalid",
      400
    );
    return item;
  }
  function packet(address, data) {
    const [chat_id, thread] = telegram ? address.split(":") : [address];
    const destination = { chat_id };
    if (telegram) {
      check(/^-?[1-9][0-9]*$/.test(chat_id) && (!thread || /^[1-9][0-9]*$/.test(thread)), "invalid", 400);
      if (thread) destination.message_thread_id = Number(thread);
      if (data.replyId) {
        check(Number.isSafeInteger(data.replyId) && data.replyId > 0, "invalid", 400);
        destination.reply_parameters = { message_id: data.replyId, allow_sending_without_reply: false };
      }
    }
    check(telegram ? files.validTelegramStyle(data) : files.validStyle(data), "invalid", 400);
    if (data.sticker) return { method: "sendSticker", fields: { ...destination, sticker: data.sticker } };
    if (!data.media)
      return {
        method: "sendMessage",
        fields: {
          ...destination,
          ...(telegram && { link_preview_options: { is_disabled: true }, ...entities(data) }),
          ...(!telegram && data.parse_mode && { parse_mode: data.parse_mode }),
          ...(!telegram && data.text_styles && { text_styles: data.text_styles }),
          text: parse(text, data.text)
        }
      };
    const file = media(data.media);
    const type = files.family(file.format, channel);
    const mime = file.format === "ogg" ? "audio/ogg" : files.mime[file.format];
    const field = telegram && type === "file" ? "document" : type;
    const fields = { ...destination };
    if (field === "file" && file.fileName) fields.file_name = file.fileName;
    if (fields.reply_parameters) fields.reply_parameters = JSON.stringify(fields.reply_parameters);
    if (telegram && data.text) {
      check(data.text.length <= 1024, "invalid", 400);
      if (data.text_styles) fields.caption_entities = JSON.stringify(entities(data).entities);
    }
    if (data.text && (telegram || field !== "voice")) fields.caption = parse(text, data.text);
    const boundary = "qit" + randomBytes(24).toString("hex");
    const prefix = "--" + boundary + "\r\nContent-Disposition: form-data; name=";
    const parts = Object.entries(fields)
      .map(([k, v]) => prefix + '"' + k + '"\r\n\r\n' + v + "\r\n")
      .join("");
    const head =
      parts +
      prefix +
      '"' +
      field +
      '"; filename="attachment.' +
      file.format +
      '"\r\nContent-Type: ' +
      mime +
      "\r\n\r\n";
    return {
      method: { document: "sendDocument", photo: "sendPhoto", file: "sendFile", voice: "sendVoice" }[field],
      contentType: "multipart/form-data; boundary=" + boundary,
      body: Buffer.concat([
        Buffer.from(head),
        Buffer.from(file.base64, "base64"),
        Buffer.from("\r\n--" + boundary + "--\r\n")
      ])
    };
  }
  // Only return bounded diagnostic codes. The provider path contains a credential.
  async function call(token, method, fields = {}, file, guard, store = false) {
    check(
      (api.has(method) || (telegram && store && storefront.has(method))) &&
        (!telegram || /^[1-9][0-9]{0,15}:[\w-]{6,256}$/.test(token)) &&
        /^\d{1,32}:[\w.-]{6,256}$/.test(token),
      "invalid",
      400
    );
    const read = method === "getMe" || method === "getWebhookInfo";
    let started = false,
      received = false;
    try {
      const signal = AbortSignal.timeout(
        method === "answerPreCheckoutQuery"
          ? 3500
          : method === "answerCallbackQuery"
            ? 1800
            : file?.body
              ? 60000
              : 12000
      );
      const agent = await transport.agent(channel, true, signal);
      const body = file?.body || Buffer.from(JSON.stringify(fields));
      if (guard && !(await guard())) return { error: "revoked" };
      signal.throwIfAborted();
      started = true;
      const response = await transport.fetchJSON(
        new URL(
          (telegram ? "https://api.telegram.org/bot" : "https://bot-api.zaloplatforms.com/bot") + token + "/" + method
        ),
        {
          method: "POST",
          signal,
          headers: { "content-type": file?.contentType || "application/json", "content-length": body.length },
          body
        },
        agent
      );
      received = true;
      const result = await response.json();
      // An unconfigured bot can return an API-level 404 on a successful HTTP request.
      // A proxy 404 or an error on any other method is never evidence of an empty webhook.
      if (
        !telegram &&
        method === "getWebhookInfo" &&
        response.status === 200 &&
        result?.ok === false &&
        result.error_code === 404 &&
        result.description === "Not Found" &&
        result.result == null
      )
        return { missingWebhook: true };
      if (!telegram && response.ok && result?.ok === true && ["deleteWebhook", "sendChatAction"].includes(method))
        return { result: result.result || true };
      if (response.ok && result?.ok === true && result.result) return { result: result.result };
      if (
        telegram &&
        result?.ok === false &&
        result.error_code === 429 &&
        Number.isSafeInteger(result.parameters?.retry_after)
      )
        return { error: "429", retryAfter: result.parameters.retry_after };
      if (telegram && method === "editMessageText" && result?.error_code === 400) {
        if (/message is not modified/i.test(result.description)) return { result: true };
        if (/message to edit not found|message can.t be edited/i.test(result.description)) return { error: "missing" };
      }
      if (result?.ok === false && Number.isInteger(result.error_code)) return { error: String(result.error_code) };
    } catch {
      if (!started || (read && !received)) return { error: "network" };
    }
    return { error: "unknown" };
  }
  async function send(bot, target, payload, guard) {
    const data = packet(unwrap(target.chat), payload);
    const outcome = await call(unwrap(bot.token), data.method, data.fields, data, guard);
    if (outcome.error) return outcome;
    const mid = outcome.result.message_id;
    if (telegram) return Number.isSafeInteger(mid) && mid > 0 ? { receipt: String(mid) } : { error: "unknown" };
    return typeof mid === "string" && mid.length > 0 && mid.length <= 256 ? { receipt: mid } : { error: "unknown" };
  }
  return {
    call,
    ...(telegram && { storeCall: (token, method, fields, guard) => call(token, method, fields, null, guard, true) }),
    send,
    packet,
    media,
    attachment
  };
});
