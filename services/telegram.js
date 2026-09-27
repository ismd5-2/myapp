const config = require("./config");
const i18n = require("./i18n");
function token() { return config.get("telegram_bot_token", process.env.TELEGRAM_BOT_TOKEN); }
async function call(method, payload = {}) {
  const botToken = token(); if (!botToken) return { enabled: false };
  const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(`Telegram ${method} failed`);
  return data;
}
async function sendMessage(chatId, text, extra = {}) { return call("sendMessage", { chat_id: chatId, text, ...extra }); }
async function handleUpdate(update, lang = "vi") {
  const message = update?.message; if (!message?.chat?.id || !message.text) return;
  const command = message.text.trim().split(/\s+/)[0].split("@")[0].toLowerCase();
  const keys = { "/start": "telegram.start", "/help": "telegram.help", "/website": "telegram.website", "/play": "telegram.play" };
  const key = keys[command]; if (!key) return;
  return sendMessage(message.chat.id, i18n.translate(lang, key, { website: process.env.APP_URL || config.get("app_url", "") }));
}
module.exports = { call, sendMessage, handleUpdate };
