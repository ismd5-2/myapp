/**
 * Bot Telegram: gọi Bot API và xử lý các lệnh cơ bản từ webhook.
 */
const config = require("./config");
const i18n = require("./i18n");
function token() {
  return config.get("telegram_bot_token", process.env.TELEGRAM_BOT_TOKEN);
}
async function call(method, payload = {}) {
  const botToken = token();
  if (!botToken) return { enabled: false };
  const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(`Telegram ${method} failed`);
  return data;
}
async function sendMessage(chatId, text, extra = {}) {
  return call("sendMessage", { chat_id: chatId, text, ...extra });
}
async function sendDice(chatId) {
  return call("sendDice", { chat_id: chatId, emoji: "🎲" });
}
function website() {
  return String(process.env.APP_URL || config.get("app_url", "") || "").trim();
}
async function handleUpdate(update, lang = "vi") {
  const message = update?.message;
  if (!message?.chat?.id) return;
  if (await require("./telegramLogin").handleLink(message)) return;
  const chatId = message.chat.id;

  if (message.dice?.emoji === "🎲") {
    return sendMessage(chatId, i18n.translate(lang, "telegram.dice_result", { value: message.dice.value }));
  }

  if (!message.text) return;
  const command = message.text.trim().split(/\s+/)[0].split("@")[0].toLowerCase();
  if (command === "/play") return sendDice(chatId);
  if (command === "/website") {
    const url = website();
    const extra = /^https?:\/\//i.test(url)
      ? {
          reply_markup: { inline_keyboard: [[{ text: i18n.translate(lang, "telegram.website_button"), url }]] }
        }
      : {};
    return sendMessage(chatId, i18n.translate(lang, "telegram.website", { website: url }), extra);
  }
  const keys = { "/start": "telegram.start", "/help": "telegram.help" };
  const key = keys[command];
  if (!key) return;
  return sendMessage(chatId, i18n.translate(lang, key, { website: website() }));
}
module.exports = { call, sendMessage, sendDice, handleUpdate };
