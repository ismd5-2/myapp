"use strict";
const zaloModels = { ...require("../../models/Zalo"), ...require("../../models/ZaloInbox") };
const telegramModels = require("../../models/TelegramBot");

// Both instances are fixed at startup. Never select collections or a permission
// prefix from user input. The original exports remain the public Zalo API.
function forChannels(create) {
  const zalo = create({ channel: "zalo", label: "Zalo", models: zaloModels, select: service => service });
  const telegram = create({
    channel: "telegram",
    label: "Telegram",
    models: telegramModels,
    select: service => service.telegram
  });
  return { ...zalo, telegram };
}
module.exports = { forChannels };
