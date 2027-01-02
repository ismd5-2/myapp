"use strict";
const { hash } = require("../../zaloBot/common");
const records = require("../../channelApi/records");
module.exports = records("TelegramApiRecord", "telegram", bot =>
  hash(bot.revision, bot.account, bot.token, bot.apiVersion || "")
);
