"use strict";
const { randomBytes } = require("node:crypto");
const transport = require("../egress/transport");
const { check, unwrap, z, text, parse } = require("./common");
const api = new Set([
  "getMe",
  "getWebhookInfo",
  "setWebhook",
  "testWebhook",
  "sendMessage",
  "sendPhoto",
  "sendFile",
  "sendVoice",
  "sendSticker"
]);
const types = {
  png: ["photo", "image/png", "89504e470d0a1a0a"],
  jpg: ["photo", "image/jpeg", "ffd8ff"],
  pdf: ["file", "application/pdf", "255044462d"],
  xlsx: ["file", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "504b0304"],
  aac: ["voice", "audio/aac", "fff"]
};
const attachment = z.strictObject({
  format: z.enum(Object.keys(types)),
  base64: z
    .string()
    .max(700000)
    .regex(/^[a-zA-Z0-9+/]+={0,2}$/)
});
function media(input) {
  const item = parse(attachment, input);
  const bytes = Buffer.from(item.base64, "base64");
  check(
    bytes.length <= 512 * 1024 &&
      bytes.length >= 8 &&
      bytes.toString("base64") === item.base64 &&
      bytes.subarray(0, 8).toString("hex").startsWith(types[item.format][2]),
    "invalid",
    400
  );
  return item;
}
function packet(chat_id, data) {
  if (data.sticker) return { method: "sendSticker", fields: { chat_id, sticker: data.sticker } };
  if (!data.media) return { method: "sendMessage", fields: { chat_id, text: parse(text, data.text) } };
  const file = media(data.media);
  const [field, mime] = types[file.format];
  const fields = { chat_id };
  if (data.text && field !== "voice") fields.caption = parse(text, data.text);
  const boundary = "qit" + randomBytes(24).toString("hex");
  const prefix = "--" + boundary + "\r\nContent-Disposition: form-data; name=";
  const parts = Object.entries(fields)
    .map(([k, v]) => prefix + '"' + k + '"\r\n\r\n' + v + "\r\n")
    .join("");
  const head =
    parts + prefix + '"' + field + '"; filename="attachment.' + file.format + '"\r\nContent-Type: ' + mime + "\r\n\r\n";
  return {
    method: { photo: "sendPhoto", file: "sendFile", voice: "sendVoice" }[field],
    contentType: "multipart/form-data; boundary=" + boundary,
    body: Buffer.concat([
      Buffer.from(head),
      Buffer.from(file.base64, "base64"),
      Buffer.from("\r\n--" + boundary + "--\r\n")
    ])
  };
}
// Only return bounded diagnostic codes. The provider path contains a credential.
async function call(token, method, fields = {}, file, guard) {
  check(api.has(method) && /^\d{1,32}:[\w.-]{6,256}$/.test(token), "invalid", 400);
  const read = method === "getMe" || method === "getWebhookInfo";
  let started = false,
    received = false;
  try {
    const signal = AbortSignal.timeout(12000);
    const agent = await transport.agent("zalo", true, signal);
    const body = file?.body || Buffer.from(JSON.stringify(fields));
    if (guard && !(await guard())) return { error: "revoked" };
    signal.throwIfAborted();
    started = true;
    const response = await transport.fetchJSON(
      new URL("https://bot-api.zaloplatforms.com/bot" + token + "/" + method),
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
      method === "getWebhookInfo" &&
      response.status === 200 &&
      result?.ok === false &&
      result.error_code === 404 &&
      result.description === "Not Found" &&
      result.result == null
    )
      return { missingWebhook: true };
    if (response.ok && result?.ok === true && result.result) return { result: result.result };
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
  return typeof mid === "string" && mid.length > 0 && mid.length <= 256 ? { receipt: mid } : { error: "unknown" };
}
module.exports = { call, send, packet, media, attachment };
