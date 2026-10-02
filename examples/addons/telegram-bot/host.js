/** This bot's models, routers and API calls exist only while the addon is enabled. */
const crypto = require("node:crypto");

module.exports = host => {
  const { AppError } = host.services;
  const settingsSchema = new host.mongoose.Schema({
    _id: { type: String, default: "bot" },
    token: { type: String, default: "", select: false },
    secret: { type: String, default: () => crypto.randomBytes(32).toString("hex"), select: false },
    chatId: { type: String, default: "" },
    commands: { type: [Object], default: [] }
  });
  const Settings = host.model("Settings", settingsSchema);
  const Update = host.model(
    "Update",
    new host.mongoose.Schema({
      _id: Number,
      chatId: String,
      text: String,
      createdAt: { type: Date, default: Date.now, expires: 7 * 24 * 3600 }
    })
  );
  const api = host.express.Router();
  const webhook = host.express.Router();
  const fail = key => new AppError(400, "telegramBot." + key);
  const read = async () => (await Settings.findById("bot").select("+token +secret").lean()) || {};
  const publicSettings = value => ({
    chatId: value.chatId || "",
    commands: value.commands || [],
    hasToken: Boolean(value.token)
  });

  async function call(settings, method, payload = {}) {
    if (!settings.token) throw fail("tokenRequired");
    try {
      const response = await fetch(`https://api.telegram.org/bot${settings.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000)
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error("Telegram rejected request");
      return result.result;
    } catch {
      throw new AppError(502, "telegramBot.apiFailed");
    }
  }
  const route = handler => async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      next(error);
    }
  };
  api.use((req, res, next) => (req.user?.role === "admin" ? next() : next(new AppError(403, "errors.forbidden"))));
  api.get(
    "/settings",
    route(async (req, res) => res.apiSuccess(publicSettings(await read())))
  );
  api.put(
    "/settings",
    route(async (req, res) => {
      const current = await read();
      const token = String(req.body?.token || current.token || "").trim();
      if (token && !/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token)) throw fail("invalid");
      const chatId = String(req.body?.chatId || "").trim();
      if (chatId && !/^(?:-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/.test(chatId)) throw fail("invalid");
      const commands = req.body?.commands;
      if (!Array.isArray(commands) || commands.length > 100) throw fail("invalid");
      const seen = new Set();
      const clean = commands.map(item => {
        if (
          !item ||
          !/^[a-z0-9_]{1,32}$/.test(item.command) ||
          seen.has(item.command) ||
          typeof item.description !== "string" ||
          !item.description.trim() ||
          item.description.length > 256 ||
          typeof item.reply !== "string" ||
          !item.reply.trim() ||
          item.reply.length > 4096
        )
          throw fail("invalid");
        seen.add(item.command);
        return { command: item.command, description: item.description.trim(), reply: item.reply };
      });
      // Token changes require a fresh webhook secret; old deliveries cannot reach the new bot.
      const secret =
        current.token === token && current.secret ? current.secret : crypto.randomBytes(32).toString("hex");
      await Settings.findOneAndUpdate(
        { _id: "bot" },
        { $set: { token, chatId, commands: clean, secret } },
        { upsert: true, runValidators: true }
      );
      if (current.token && current.token !== token) await Update.deleteMany({});
      res.apiSuccess(publicSettings({ token, chatId, commands: clean }));
    })
  );
  api.post(
    "/check",
    route(async (req, res) => {
      const bot = await call(await read(), "getMe");
      res.apiSuccess({ id: bot.id, username: bot.username, first_name: bot.first_name });
    })
  );
  api.post(
    "/commands",
    route(async (req, res) => {
      const settings = await read();
      await call(settings, "setMyCommands", {
        commands: (settings.commands || []).map(({ command, description }) => ({ command, description }))
      });
      res.apiSuccess();
    })
  );
  api.post(
    "/send",
    route(async (req, res) => {
      const settings = await read();
      const text = req.body?.text;
      if (!settings.chatId || typeof text !== "string" || !text.trim() || text.length > 4096) throw fail("invalid");
      const sent = await call(settings, "sendMessage", { chat_id: settings.chatId, text });
      res.apiSuccess({ messageId: sent.message_id });
    })
  );
  api.get(
    "/webhook",
    route(async (req, res) => {
      const result = await call(await read(), "getWebhookInfo");
      // Never return Telegram's complete error or URL; it may contain operational secrets.
      res.apiSuccess({
        url: result.url,
        pending: result.pending_update_count,
        lastErrorAt: result.last_error_date || null
      });
    })
  );
  api.post(
    "/webhook",
    route(async (req, res) => {
      const settings = await read();
      const base = String(process.env.APP_URL || "").replace(/\/$/, "");
      if (!/^https:\/\//.test(base)) throw fail("httpsRequired");
      const url = new URL("/share/telegram-bot/webhook", base).href;
      await call(settings, "setWebhook", { url, secret_token: settings.secret, allowed_updates: ["message"] });
      res.apiSuccess({ url });
    })
  );
  api.delete(
    "/webhook",
    route(async (req, res) => {
      await call(await read(), "deleteWebhook");
      res.apiSuccess();
    })
  );
  api.get(
    "/updates",
    route(async (req, res) => res.apiSuccess(await Update.find({}).sort({ createdAt: -1 }).limit(30).lean()))
  );
  webhook.post(
    "/webhook",
    route(async (req, res) => {
      const settings = await read();
      const supplied = String(req.get("x-telegram-bot-api-secret-token") || "");
      const expected = settings.secret || "";
      if (
        !expected ||
        Buffer.byteLength(supplied) !== Buffer.byteLength(expected) ||
        !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
      )
        return res.apiError(404, "errors.not_found");
      const update = req.body;
      if (!Number.isSafeInteger(update?.update_id)) throw fail("invalid");
      const message = update.message;
      if (!message?.chat?.id || typeof message.text !== "string") return res.apiSuccess();
      try {
        await Update.create({
          _id: update.update_id,
          chatId: String(message.chat.id),
          text: message.text.slice(0, 4096)
        });
      } catch (error) {
        if (error.code === 11000) return res.apiSuccess();
        throw error;
      }
      try {
        const command = message.text.trim().split(/\s+/)[0].split("@")[0].replace(/^\//, "").toLowerCase();
        const match = (settings.commands || []).find(item => item.command === command && message.text.startsWith("/"));
        if (match) await call(settings, "sendMessage", { chat_id: message.chat.id, text: match.reply });
        res.apiSuccess();
      } catch (error) {
        await Update.deleteOne({ _id: update.update_id });
        throw error;
      }
    })
  );
  return {
    api,
    webhook,
    init: async () => {
      await Promise.all([Settings.init(), Update.init()]);
    },
    removeData: async () => {
      await Promise.all([Settings.deleteMany({}), Update.deleteMany({})]);
    }
  };
};
