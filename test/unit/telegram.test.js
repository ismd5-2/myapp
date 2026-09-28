const test = require("node:test");
const assert = require("node:assert/strict");
const telegram = require("../../services/telegram");

test("Telegram legacy non-banking interactions keep dice and website button behavior", async () => {
  const originalFetch = global.fetch;
  const originalToken = process.env.TELEGRAM_BOT_TOKEN;
  const originalUrl = process.env.APP_URL;
  const calls = [];
  process.env.TELEGRAM_BOT_TOKEN = "test-token";
  process.env.APP_URL = "https://quangit.pro";
  global.fetch = async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return { ok: true, json: async () => ({ ok: true, result: {} }) };
  };
  try {
    await telegram.handleUpdate({ message: { chat: { id: 11 }, text: "/play" } }, "vi");
    assert.match(calls[0].url, /\/sendDice$/);
    assert.equal(calls[0].body.emoji, "🎲");

    await telegram.handleUpdate({ message: { chat: { id: 11 }, dice: { emoji: "🎲", value: 6 } } }, "vi");
    assert.match(calls[1].url, /\/sendMessage$/);
    assert.match(calls[1].body.text, /6/);

    await telegram.handleUpdate({ message: { chat: { id: 11 }, text: "/website" } }, "vi");
    assert.match(calls[2].url, /\/sendMessage$/);
    assert.equal(calls[2].body.reply_markup.inline_keyboard[0][0].url, "https://quangit.pro");
  } finally {
    global.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = originalToken;
    if (originalUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = originalUrl;
  }
});
