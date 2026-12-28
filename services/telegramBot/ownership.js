"use strict";
const mongoose = require("mongoose");
const config = require("../config");
const { Bot } = require("../../models/TelegramBot");
const { hash, validation } = require("../zaloBot/common");
const { check } = validation("telegram");

// A provider identity survives token rotation. A single atomic upsert arbitrates
// concurrent registrations across processes without sharing credentials.
const Ownership = mongoose.model(
  "TelegramOwnership",
  new mongoose.Schema(
    {
      _id: String,
      role: { type: String, enum: ["core", "login", "addon"], required: true }
    },
    { versionKey: false }
  )
);
const loginToken = () => config.get("telegram_bot_token", process.env.TELEGRAM_BOT_TOKEN);
function account(token) {
  const key = String(token || "").split(":")[0];
  return /^[1-9]\d{0,15}$/.test(key) && Number.isSafeInteger(Number(key)) ? hash(Number(key)) : null;
}
async function reserve(role, token) {
  const key = account(token);
  check(key, "badToken");
  if (role !== "login") check(account(loginToken()) !== key, "conflict");
  if (role !== "core") check(!(await Bot.exists({ account: key })), "conflict");
  await Ownership.updateOne({ _id: key, role }, { $setOnInsert: { role } }, { upsert: true }).catch(error => {
    if (error.code === 11000) check(false, "conflict");
    throw error;
  });
}
async function release(role, token) {
  const key = account(token);
  if (key) await Ownership.deleteOne({ _id: key, role });
}
module.exports = { account, reserve, release, loginToken };
