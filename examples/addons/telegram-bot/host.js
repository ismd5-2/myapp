/** Models, routers and Bot API calls exist only while this addon is enabled. */
const crypto = require("node:crypto");
const createValidation = require("./validation");

const UPDATE_TYPES = [
  "message",
  "edited_message",
  "channel_post",
  "edited_channel_post",
  "callback_query",
  "my_chat_member",
  "chat_member",
  "chat_join_request"
];
const ADMIN_RIGHTS = [
  "can_manage_chat",
  "can_delete_messages",
  "can_manage_video_chats",
  "can_restrict_members",
  "can_promote_members",
  "can_change_info",
  "can_invite_users",
  "can_post_stories",
  "can_edit_stories",
  "can_delete_stories",
  "can_send_welcome_messages",
  "can_pin_messages",
  "can_manage_tags",
  "can_manage_topics",
  "can_post_messages",
  "can_edit_messages",
  "can_manage_direct_messages"
];
const SEND_PERMISSIONS = [
  "can_send_messages",
  "can_send_audios",
  "can_send_documents",
  "can_send_photos",
  "can_send_videos",
  "can_send_video_notes",
  "can_send_voice_notes",
  "can_send_polls",
  "can_send_other_messages",
  "can_react_to_messages",
  "can_edit_tag",
  "can_add_web_page_previews",
  "can_change_info",
  "can_invite_users",
  "can_pin_messages",
  "can_manage_topics"
];

module.exports = host => {
  const { AppError } = host.services;
  const fail = key => new AppError(400, "telegramBot." + key);
  const v = createValidation(fail);
  const settingsSchema = new host.mongoose.Schema({
    _id: { type: String, default: "bot" },
    token: { type: String, default: "", select: false },
    secret: { type: String, default: () => crypto.randomBytes(32).toString("hex"), select: false },
    chatId: { type: String, default: "" },
    commands: { type: [Object], default: [] },
    ownerIds: { type: [String], default: [] },
    autoReply: { type: Boolean, default: true },
    welcomeText: { type: String, default: "" },
    parseMode: { type: String, default: "" }
  });
  const Settings = host.model("Settings", settingsSchema);
  const Update = host.model(
    "Update",
    new host.mongoose.Schema({
      _id: host.mongoose.Schema.Types.Mixed,
      generation: String,
      updateId: Number,
      chatId: String,
      senderId: String,
      type: String,
      text: String,
      status: { type: String, default: "received" },
      error: Object,
      createdAt: { type: Date, default: Date.now, expires: 7 * 24 * 3600 }
    }).index({ generation: 1, createdAt: -1, _id: -1 })
  );
  const Chat = host.model(
    "Chat",
    new host.mongoose.Schema({
      _id: host.mongoose.Schema.Types.Mixed,
      generation: String,
      chatId: String,
      type: String,
      title: String,
      username: String,
      botStatus: String,
      lastSeenAt: { type: Date, default: Date.now }
    }).index({ generation: 1, lastSeenAt: -1, _id: -1 })
  );
  const Delivery = host.model(
    "Delivery",
    new host.mongoose.Schema({
      generation: String,
      chatId: String,
      type: String,
      messageId: Number,
      status: String,
      error: Object,
      createdAt: { type: Date, default: Date.now, expires: 7 * 24 * 3600 }
    }).index({ generation: 1, createdAt: -1 })
  );
  const models = [Settings, Update, Chat, Delivery];
  const api = host.express.Router();
  const webhook = host.express.Router();
  const broadcasts = new Set();
  let cachedBot = null;
  // A legacy token can belong to Login or Core. Keep settings accessible but
  // isolate the conflicting identity from both inbound and outbound traffic.
  let blockedIdentity = null;
  const identity = token => String(token || "").split(":")[0];
  const restricted = token => blockedIdentity !== null && identity(token) === blockedIdentity;
  const readRaw = async () => (await Settings.findById("bot").select("+token +secret").lean()) || {};
  const denied = async token =>
    host.services.telegramWebhook?.authorized
      ? !(await host.services.telegramWebhook.authorized(token))
      : restricted(token);
  const read = async () => {
    const settings = await readRaw();
    if (settings.token && host.services.telegramWebhook?.authorized) {
      settings.blocked = await denied(settings.token);
      blockedIdentity = settings.blocked ? identity(settings.token) : null;
    }
    return settings;
  };
  const generation = settings =>
    crypto
      .createHash("sha256")
      .update(settings.secret || settings.token || "")
      .digest("hex");
  const recordsFor = settings => ({ $or: [{ generation: generation(settings) }, { generation: { $exists: false } }] });
  const publicSettings = value => ({
    chatId: value.chatId || "",
    commands: value.commands || [],
    hasToken: Boolean(value.token),
    ...((value.blocked ?? restricted(value.token)) && { ownershipConflict: true }),
    ownerIds: value.ownerIds || [],
    autoReply: value.autoReply !== false,
    welcomeText: value.welcomeText || "",
    parseMode: value.parseMode || ""
  });
  const changed = () => {
    try {
      host.services.realtime?.emitLocalRoles(["admin"], "telegram-bot:changed", { changedAt: Date.now() });
    } catch {
      // Socket invalidation does not change the result of a persisted operation.
    }
  };
  const audit = async (req, action, metadata = {}) => {
    try {
      await host.services.audit?.record(req, {
        action: "telegram_bot." + action,
        resource: "addon",
        target: "telegram-bot",
        metadata: { addon: "telegram-bot", ...metadata }
      });
    } catch {
      // Audit is best effort, including minimal hosts used by addon tests.
    }
  };
  const cleanText = (value, settings = {}, limit = 500) => {
    let text = typeof value === "string" ? value : "";
    for (const secret of [settings.token, settings.secret]) {
      if (secret) text = text.split(secret).join("[redacted]");
    }
    return text
      .replace(/https?:\/\/api\.telegram\.org\/bot[^\s/]+/gi, "https://api.telegram.org/bot[redacted]")
      .replace(/\b\d{5,20}:[A-Za-z0-9_-]{20,100}\b/g, "[redacted]")
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .slice(0, limit);
  };
  const safeError = (error, settings) =>
    error.telegram || { code: 0, description: cleanText(error.i18nKey || "telegramBot.apiFailed", settings) };
  const errorMessage = error => {
    const info = error.telegram;
    return `Telegram${info.code ? " (" + info.code + ")" : ""}: ${info.description}${
      info.retryAfter ? " [retry_after: " + info.retryAfter + "s]" : ""
    }`;
  };
  async function call(settings, method, payload = {}, options = {}) {
    if (settings.token && (await denied(settings.token))) throw new AppError(409, "telegram.conflict");
    if (!settings.token) throw fail("tokenRequired");
    let result;
    let response;
    try {
      response = await fetch(`https://api.telegram.org/bot${settings.token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: options.signal
          ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs || 6000)])
          : AbortSignal.timeout(options.timeoutMs || 6000)
      });
      result = await response.json();
    } catch {
      const error = new AppError(502, "telegramBot.apiFailed");
      error.telegram = {
        code: 0,
        description: "Telegram request failed or timed out; the operation may already have completed."
      };
      throw error;
    }
    if (!response.ok || !result?.ok) {
      const code = Number.isInteger(result?.error_code) ? result.error_code : 0;
      const error = new AppError(code === 429 ? 429 : 502, "telegramBot.apiFailed");
      error.telegram = {
        code,
        description: cleanText(result?.description, settings) || "Telegram rejected the request."
      };
      const retryAfter = result?.parameters?.retry_after;
      if (Number.isSafeInteger(retryAfter) && retryAfter > 0) error.telegram.retryAfter = retryAfter;
      throw error;
    }
    return result.result;
  }
  const safeBot = (bot, settings) => {
    const value = {};
    for (const key of [
      "id",
      "is_bot",
      "first_name",
      "last_name",
      "username",
      "can_join_groups",
      "can_read_all_group_messages",
      "supports_guest_queries",
      "supports_inline_queries",
      "can_connect_to_business",
      "has_main_web_app",
      "has_topics_enabled",
      "allows_users_to_create_topics",
      "can_manage_bots",
      "supports_join_request_queries"
    ]) {
      if (bot?.[key] !== undefined)
        value[key] = typeof bot[key] === "string" ? cleanText(bot[key], settings, 64) : bot[key];
    }
    return value;
  };
  async function getBot(settings, refresh = false) {
    if (!refresh && cachedBot?.token === settings.token && cachedBot.expiresAt > Date.now()) return cachedBot.bot;
    const bot = safeBot(await call(settings, "getMe"), settings);
    cachedBot = { token: settings.token, expiresAt: Date.now() + 5 * 60000, bot };
    return bot;
  }
  const safeChat = (chat, settings) => {
    const value = {};
    for (const key of ["id", "type", "title", "username", "first_name", "last_name", "description", "is_forum"]) {
      if (chat?.[key] !== undefined)
        value[key] = typeof chat[key] === "string" ? cleanText(chat[key], settings, 4096) : chat[key];
    }
    if (chat?.permissions) {
      value.permissions = {};
      for (const key of SEND_PERMISSIONS) {
        if (typeof chat.permissions[key] === "boolean") value.permissions[key] = chat.permissions[key];
      }
    }
    return value;
  };
  const safeMember = (member, settings) => {
    const value = { status: cleanText(member?.status, settings, 32) };
    for (const key of ["is_anonymous", "is_member", "until_date", ...ADMIN_RIGHTS, ...SEND_PERMISSIONS]) {
      if (member?.[key] !== undefined) value[key] = member[key];
    }
    if (member?.user) value.user = safeBot(member.user, settings);
    return value;
  };
  async function remember(chat, settings, botStatus) {
    if (!chat?.id) return;
    const value = {
      type: cleanText(chat.type, settings, 32),
      title: cleanText(chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(" "), settings, 256),
      username: cleanText(chat.username, settings, 64),
      lastSeenAt: new Date()
    };
    if (botStatus) value.botStatus = cleanText(botStatus, settings, 32);
    const chatId = v.chatId(chat.id);
    value.generation = generation(settings);
    value.chatId = chatId;
    await Chat.findOneAndUpdate(
      { _id: `${value.generation}:${chatId}` },
      { $set: value },
      { upsert: true, runValidators: true }
    );
  }
  async function recordDelivery(settings, value) {
    try {
      await Delivery.create({ ...value, generation: generation(settings) });
    } catch {
      host.services.logger?.warn("telegram_bot.delivery_log_failed", { addon: "telegram-bot" });
    }
    changed();
  }
  async function send(settings, body, options) {
    const outgoing = v.send(
      { ...body, parseMode: body.parseMode === undefined ? settings.parseMode || "" : body.parseMode },
      settings.chatId
    );
    try {
      const result = await call(settings, outgoing.method, outgoing.payload, options);
      const value = { messageId: result?.message_id, chatId: String(result?.chat?.id || outgoing.chatId) };
      await recordDelivery(settings, { ...value, type: outgoing.type, status: "sent" });
      return value;
    } catch (error) {
      await recordDelivery(settings, {
        chatId: outgoing.chatId,
        type: outgoing.type,
        status: "failed",
        error: safeError(error, settings)
      });
      throw error;
    }
  }
  const route = handler => async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error.telegram) return res.apiError(error.statusCode, errorMessage(error));
      next(error);
    }
  };
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    return req.user?.role === "admin" ? next() : next(new AppError(403, "errors.forbidden"));
  });
  api.get(
    "/settings",
    route(async (req, res) => res.apiSuccess(publicSettings(await read())))
  );
  api.put(
    "/settings",
    route(async (req, res) => {
      const current = await read();
      const clean = v.settings(req.body || {}, current);
      if (clean.token) await host.services.telegramWebhook?.reserve(clean.token);
      const secret =
        current.token === clean.token && current.secret ? current.secret : crypto.randomBytes(32).toString("hex");
      await Settings.findOneAndUpdate(
        {
          _id: "bot",
          ...(host.services.telegramWebhook?.authorized && {
            token: current.token ?? null,
            secret: current.secret ?? null
          })
        },
        { $set: { ...clean, secret } },
        { upsert: true, runValidators: true }
      );
      if (restricted(clean.token)) blockedIdentity = null;
      if (current.token && current.token !== clean.token) {
        if (!restricted(current.token) && current.token.split(":")[0] !== clean.token?.split(":")[0])
          await host.services.telegramWebhook?.release(current.token);
        cachedBot = null;
        await Promise.all([
          Update.deleteMany(recordsFor(current)),
          Chat.deleteMany(recordsFor(current)),
          Delivery.deleteMany(recordsFor(current))
        ]);
      }
      await audit(req, "settings", {
        commandCount: clean.commands.length,
        ownerCount: clean.ownerIds.length,
        tokenChanged: current.token !== clean.token
      });
      changed();
      res.apiSuccess(publicSettings(clean));
    })
  );
  api.post(
    "/check",
    route(async (req, res) => res.apiSuccess(await getBot(await read(), true)))
  );
  api.post(
    "/commands",
    route(async (req, res) => {
      const settings = await read();
      await call(settings, "setMyCommands", {
        commands: (settings.commands || []).map(({ command, description }) => ({ command, description }))
      });
      await audit(req, "commands", { count: settings.commands?.length || 0 });
      changed();
      res.apiSuccess();
    })
  );
  api.post(
    "/send",
    route(async (req, res) => {
      const settings = await read();
      const sent = await send(settings, req.body || {});
      await audit(req, "send", { chatId: sent.chatId, type: req.body?.type || "text" });
      res.apiSuccess(sent);
    })
  );
  api.post(
    "/broadcast",
    route(async (req, res) => {
      const body = req.body || {};
      if (!Array.isArray(body.chatIds) || !body.chatIds.length || body.chatIds.length > 20) throw fail("invalid");
      const targets = body.chatIds.map(value => v.chatId(value));
      if (new Set(targets).size !== targets.length) throw fail("invalid");
      const settings = await read();
      // Validate every target before making the first external request.
      for (const chatId of targets) v.send({ ...body, chatId }, settings.chatId);
      const results = [];
      let throttled = null;
      const controller = new AbortController();
      const deadline = Date.now() + 24000;
      const closed = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.once("close", closed);
      broadcasts.add(controller);
      try {
        for (const chatId of targets) {
          if (controller.signal.aborted) break;
          const remaining = deadline - Date.now();
          if (throttled || remaining < 500) {
            const error = throttled
              ? { ...throttled, description: "Not sent: Telegram rate limit stopped this broadcast." }
              : { code: 0, description: "Not sent: broadcast time limit reached. Retry this target explicitly." };
            await recordDelivery(settings, { chatId, type: body.type || "text", status: "failed", error });
            results.push({ chatId, ok: false, error });
            continue;
          }
          try {
            const result = await send(
              settings,
              { ...body, chatId },
              {
                timeoutMs: Math.min(6000, remaining),
                signal: controller.signal
              }
            );
            results.push({ chatId, ok: true, messageId: result.messageId });
          } catch (error) {
            const info = safeError(error, settings);
            results.push({ chatId, ok: false, error: info });
            if (info.code === 429) throttled = info;
          }
        }
      } finally {
        res.removeListener("close", closed);
        broadcasts.delete(controller);
      }
      const sent = results.filter(value => value.ok).length;
      await audit(req, "broadcast", { targets: targets.length, sent, failed: results.length - sent });
      if (!controller.signal.aborted) res.apiSuccess({ sent, failed: results.length - sent, results });
    })
  );
  function tableOffset(query, limit) {
    if (query.page === undefined) return null;
    if (typeof query.page !== "string" || !/^[1-9][0-9]{0,4}$/.test(query.page) || query.cursor !== undefined)
      throw fail("invalid");
    return (Number(query.page) - 1) * limit;
  }
  function historySearch(query) {
    if (query.q === undefined) return null;
    if (typeof query.q !== "string" || query.q.length > 100) throw fail("invalid");
    const text = query.q.trim();
    if (!text) return null;
    const regex = new RegExp(text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "i");
    return { $or: ["chatId", "type", "status"].map(field => ({ [field]: regex })) };
  }
  api.get(
    "/chats",
    route(async (req, res) => {
      const settings = await read();
      // Legacy callers keep the original 100-chat array.
      const paging =
        req.query.page !== undefined ||
        req.query.limit !== undefined ||
        req.query.cursor !== undefined ||
        req.query.search !== undefined;
      const limit = paging ? Number(req.query.limit === undefined ? 10 : req.query.limit) : 100;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw fail("invalid");
      const offset = tableOffset(req.query, limit);
      const search = req.query.search === undefined ? "" : req.query.search;
      if (typeof search !== "string" || search.length > 100) throw fail("invalid");
      const filters = [recordsFor(settings)];
      const term = search.trim();
      if (term) {
        const prefix = "^" + term.replace(/[^\p{L}\p{N} _@-]/gu, ch => "\\" + ch);
        filters.push({
          $or: [
            { chatId: { $regex: prefix, $options: "i" } },
            { title: { $regex: prefix, $options: "i" } },
            { username: { $regex: prefix.replace(/^\^@/, "^"), $options: "i" } }
          ]
        });
      }
      if (req.query.cursor !== undefined) {
        try {
          const value = req.query.cursor;
          if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,512}$/.test(value)) throw Error();
          const after = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
          const validId =
            (typeof after.id === "number" && Number.isSafeInteger(after.id)) ||
            (typeof after.id === "string" && after.id.length >= 1 && after.id.length <= 256);
          if (!validId || typeof after.at !== "string") throw Error();
          const at = new Date(after.at);
          if (!Number.isFinite(at.valueOf()) || at.toISOString() !== after.at) throw Error();
          filters.push({ $or: [{ lastSeenAt: { $lt: at } }, { lastSeenAt: at, $expr: { $lt: ["$_id", after.id] } }] });
        } catch {
          throw fail("invalid");
        }
      }
      const filter = filters.length === 1 ? filters[0] : { $and: filters };
      const ordered = Chat.find(filter).sort(paging ? { lastSeenAt: -1, _id: -1 } : { lastSeenAt: -1 });
      const [chats, total] =
        offset === null
          ? [await ordered.limit(paging ? limit + 1 : limit).lean(), undefined]
          : await Promise.all([ordered.skip(offset).limit(limit).lean(), Chat.countDocuments(filter)]);
      const items = chats.slice(0, limit).map(chat => ({
        chatId: chat.chatId || String(chat._id),
        type: chat.type || "",
        title: cleanText(chat.title, settings, 256),
        username: cleanText(chat.username, settings, 64),
        lastSeenAt: chat.lastSeenAt,
        botStatus: chat.botStatus || ""
      }));
      if (offset !== null) return res.apiSuccess({ items, total });
      if (!paging) return res.apiSuccess(items);
      const last = chats[limit - 1];
      return res.apiSuccess({
        items,
        nextCursor:
          chats.length > limit && last
            ? Buffer.from(JSON.stringify({ at: new Date(last.lastSeenAt).toISOString(), id: last._id })).toString(
                "base64url"
              )
            : null
      });
    })
  );
  api.post(
    "/chat",
    route(async (req, res) => {
      const settings = await read();
      const supplied = req.body?.chatId;
      const chatId = v.chatId(supplied === undefined || supplied === "" ? settings.chatId : supplied);
      const bot = await getBot(settings);
      const chat = await call(settings, "getChat", { chat_id: chatId });
      const member = await call(settings, "getChatMember", { chat_id: chatId, user_id: bot.id });
      const memberCount = await call(settings, "getChatMemberCount", { chat_id: chatId });
      await remember(chat, settings, member.status);
      changed();
      res.apiSuccess({ chat: safeChat(chat, settings), member: safeMember(member, settings), memberCount });
    })
  );
  api.post(
    "/moderate",
    route(async (req, res) => {
      const settings = await read();
      const body = req.body || {};
      const chatId = v.chatId(body.chatId);
      const action = body.action;
      const payload = { chat_id: chatId };
      let method;
      let permission;
      switch (action) {
        case "pin":
        case "unpin":
          method = action === "pin" ? "pinChatMessage" : "unpinChatMessage";
          if (action === "pin" || body.messageId !== undefined) payload.message_id = v.integer(body.messageId);
          permission = "can_pin_messages";
          break;
        case "delete":
          method = "deleteMessage";
          payload.message_id = v.integer(body.messageId);
          permission = "can_delete_messages";
          break;
        case "ban":
        case "unban":
          method = action === "ban" ? "banChatMember" : "unbanChatMember";
          payload.user_id = v.userId(body.userId);
          if (action === "unban") payload.only_if_banned = true;
          permission = "can_restrict_members";
          break;
        case "mute":
        case "unmute":
          method = "restrictChatMember";
          payload.user_id = v.userId(body.userId);
          payload.permissions = Object.fromEntries(SEND_PERMISSIONS.map(key => [key, action === "unmute"]));
          payload.use_independent_chat_permissions = true;
          permission = "can_restrict_members";
          break;
        case "promote":
        case "demote":
          method = "promoteChatMember";
          payload.user_id = v.userId(body.userId);
          payload.is_anonymous = false;
          permission = "can_promote_members";
          break;
        case "approveJoin":
        case "declineJoin":
          method = action === "approveJoin" ? "approveChatJoinRequest" : "declineChatJoinRequest";
          payload.user_id = v.userId(body.userId);
          permission = "can_invite_users";
          break;
        case "invite":
          method = "createChatInviteLink";
          permission = "can_invite_users";
          break;
        case "title":
          method = "setChatTitle";
          if (typeof body.title !== "string" || !body.title.trim() || body.title.length > 128) throw fail("invalid");
          payload.title = body.title.trim();
          permission = "can_change_info";
          break;
        case "description":
          method = "setChatDescription";
          if (typeof body.description !== "string" || body.description.length > 255) throw fail("invalid");
          payload.description = body.description;
          permission = "can_change_info";
          break;
        case "leave":
          method = "leaveChat";
          break;
        default:
          throw fail("invalid");
      }
      if (body.untilDate !== undefined) {
        if (!["ban", "mute"].includes(action)) throw fail("invalid");
        payload.until_date = v.integer(body.untilDate, 0, 2147483647);
      }
      if (permission) {
        const chat = await call(settings, "getChat", { chat_id: chatId });
        const privateAction = chat.type === "private" && ["pin", "unpin", "delete"].includes(action);
        const bot = privateAction ? null : await getBot(settings);
        const member = privateAction
          ? { status: "member" }
          : await call(settings, "getChatMember", { chat_id: chatId, user_id: bot.id });
        if (chat.type === "channel" && permission === "can_pin_messages") permission = "can_edit_messages";
        if (
          !privateAction &&
          member.status !== "creator" &&
          (member.status !== "administrator" || member[permission] !== true)
        )
          throw fail("permissionRequired");
        if (["mute", "unmute"].includes(action) && chat.type !== "supergroup") throw fail("invalid");
        if (["promote", "demote"].includes(action)) {
          for (const right of ADMIN_RIGHTS) payload[right] = action === "promote" && member[right] === true;
        }
        await remember(chat, settings, member.status);
      }
      const result = await call(settings, method, payload);
      if (action === "leave") {
        await Chat.findOneAndUpdate(
          { _id: `${generation(settings)}:${chatId}` },
          { $set: { generation: generation(settings), chatId, botStatus: "left", lastSeenAt: new Date() } },
          { upsert: true }
        );
      }
      await audit(req, "moderate", { chatId, action, userId: payload.user_id, messageId: payload.message_id });
      changed();
      res.apiSuccess({
        action,
        chatId,
        result: action === "invite" ? { inviteLink: result?.invite_link } : result === true
      });
    })
  );
  api.get(
    "/profile",
    route(async (req, res) => {
      const settings = await read();
      const name = await call(settings, "getMyName");
      const description = await call(settings, "getMyDescription");
      const shortDescription = await call(settings, "getMyShortDescription");
      res.apiSuccess({
        name: cleanText(name?.name, settings, 64),
        description: cleanText(description?.description, settings, 512),
        shortDescription: cleanText(shortDescription?.short_description, settings, 120)
      });
    })
  );
  api.post(
    "/profile",
    route(async (req, res) => {
      const settings = await read();
      const body = req.body || {};
      const fields = [
        ["name", 64, "setMyName", "name"],
        ["description", 512, "setMyDescription", "description"],
        ["shortDescription", 120, "setMyShortDescription", "short_description"]
      ].filter(([key]) => body[key] !== undefined);
      if (!fields.length) throw fail("invalid");
      for (const [key, limit] of fields) {
        if (typeof body[key] !== "string" || body[key].length > limit) throw fail("invalid");
      }
      const updated = [];
      for (const [key, , method, field] of fields) {
        await call(settings, method, { [field]: body[key] });
        updated.push(key);
        await audit(req, "profile", { field: key });
        changed();
      }
      cachedBot = null;
      res.apiSuccess({ updated });
    })
  );
  api.post(
    "/rights",
    route(async (req, res) => {
      const settings = await read();
      const common = ADMIN_RIGHTS.filter(
        right =>
          ![
            "can_pin_messages",
            "can_manage_tags",
            "can_manage_topics",
            "can_post_messages",
            "can_edit_messages",
            "can_manage_direct_messages"
          ].includes(right)
      );
      const groupRights = {
        is_anonymous: false,
        ...Object.fromEntries(
          [...common, "can_pin_messages", "can_manage_tags", "can_manage_topics"].map(right => [right, true])
        )
      };
      const channelRights = {
        is_anonymous: false,
        ...Object.fromEntries(
          [...common, "can_post_messages", "can_edit_messages", "can_manage_direct_messages"].map(right => [
            right,
            true
          ])
        )
      };
      await call(settings, "setMyDefaultAdministratorRights", { rights: groupRights, for_channels: false });
      await audit(req, "default_rights", { forChannels: false });
      await call(settings, "setMyDefaultAdministratorRights", { rights: channelRights, for_channels: true });
      await audit(req, "default_rights", { forChannels: true });
      changed();
      res.apiSuccess({ requested: true, groupRights, channelRights });
    })
  );
  api.get(
    "/webhook",
    route(async (req, res) => {
      const settings = await read();
      const result = await call(settings, "getWebhookInfo");
      let url = "";
      if (result?.url) {
        try {
          const parsed = new URL(result.url);
          parsed.username = parsed.password = parsed.search = parsed.hash = "";
          if (!/^\/api\/integrations\/telegram(?:-bot)?\/webhook\//i.test(parsed.pathname))
            url = cleanText(parsed.href, settings, 2048);
        } catch {
          url = "";
        }
      }
      res.apiSuccess({
        url,
        pending: result.pending_update_count,
        lastErrorAt: result.last_error_date || null,
        allowedUpdates: result.allowed_updates || [],
        maxConnections: result.max_connections || null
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
      await host.services.telegramWebhook?.reserve(settings.token);
      const previous = await call(settings, "getWebhookInfo");
      if (typeof previous?.url !== "string" || (previous.url && previous.url !== url)) throw fail("webhookConflict");
      await call(settings, "setWebhook", { url, secret_token: settings.secret, allowed_updates: UPDATE_TYPES });
      await audit(req, "webhook_enable");
      changed();
      res.apiSuccess({ url });
    })
  );
  api.delete(
    "/webhook",
    route(async (req, res) => {
      const settings = await read();
      await host.services.telegramWebhook?.reserve(settings.token);
      const previous = await call(settings, "getWebhookInfo");
      const base = String(process.env.APP_URL || "").replace(/\/$/, "");
      if (!/^https:\/\//.test(base) || previous?.url !== new URL("/share/telegram-bot/webhook", base).href)
        throw fail("webhookConflict");
      await call(settings, "deleteWebhook");
      await audit(req, "webhook_disable");
      changed();
      res.apiSuccess();
    })
  );
  api.get(
    "/updates",
    route(async (req, res) => {
      const settings = await read();
      // Preserve the legacy 100-item array when callers do not opt into paging.
      const paging = req.query.page !== undefined || req.query.limit !== undefined || req.query.cursor !== undefined;
      const limit = paging ? Number(req.query.limit === undefined ? 10 : req.query.limit) : 100;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw fail("invalid");
      const offset = tableOffset(req.query, limit);
      const scoped = recordsFor(settings);
      const search = historySearch(req.query);
      let filter = search ? { $and: [scoped, search] } : scoped;
      if (req.query.cursor !== undefined) {
        let after;
        try {
          const value = req.query.cursor;
          if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,512}$/.test(value)) throw Error();
          after = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
          const validId =
            (typeof after.id === "number" && Number.isSafeInteger(after.id) && after.id >= 0) ||
            (typeof after.id === "string" && /^[0-9a-f]{64}:[0-9]{1,16}$/i.test(after.id));
          if (!validId || typeof after.at !== "string") throw Error();
          const at = new Date(after.at);
          if (!Number.isFinite(at.valueOf()) || at.toISOString() !== after.at) throw Error();
          // MongoDB $expr compares mixed numeric/string _id values by BSON type,
          // unlike a normal $lt query, which uses type bracketing.
          filter = {
            $and: [
              filter,
              {
                $or: [{ createdAt: { $lt: at } }, { createdAt: at, $expr: { $lt: ["$_id", after.id] } }]
              }
            ]
          };
        } catch {
          throw fail("invalid");
        }
      }
      const ordered = Update.find(filter).sort(paging ? { createdAt: -1, _id: -1 } : { createdAt: -1 });
      const [updates, total] =
        offset === null
          ? [await ordered.limit(paging ? limit + 1 : limit).lean(), undefined]
          : await Promise.all([ordered.skip(offset).limit(limit).lean(), Update.countDocuments(filter)]);
      const items = updates.slice(0, limit).map(update => ({
        _id: update.updateId ?? update._id,
        chatId: update.chatId || "",
        senderId: update.senderId || "",
        type: update.type || "message",
        text: cleanText(update.text, settings, 4096),
        status: update.status || "processed",
        error: update.error || null,
        createdAt: update.createdAt
      }));
      if (offset !== null) return res.apiSuccess({ items, total });
      if (!paging) return res.apiSuccess(items);
      const last = updates[limit - 1];
      return res.apiSuccess({
        items,
        nextCursor:
          updates.length > limit && last
            ? Buffer.from(JSON.stringify({ at: new Date(last.createdAt).toISOString(), id: last._id })).toString(
                "base64url"
              )
            : null
      });
    })
  );
  api.get(
    "/deliveries",
    route(async (req, res) => {
      const settings = await read();
      const paging = req.query.page !== undefined || req.query.limit !== undefined || req.query.cursor !== undefined;
      const limit = paging ? Number(req.query.limit === undefined ? 10 : req.query.limit) : 100;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw fail("invalid");
      const offset = tableOffset(req.query, limit);
      const scoped = recordsFor(settings);
      const search = historySearch(req.query);
      const filter = search ? { $and: [scoped, search] } : scoped;
      if (req.query.cursor !== undefined) {
        if (typeof req.query.cursor !== "string" || !/^[0-9a-fA-F]{24}$/.test(req.query.cursor)) throw fail("invalid");
        filter._id = { $lt: req.query.cursor };
      }
      const ordered = Delivery.find(filter).sort(paging ? { _id: -1 } : { createdAt: -1 });
      const [deliveries, total] =
        offset === null
          ? [await ordered.limit(paging ? limit + 1 : limit).lean(), undefined]
          : await Promise.all([ordered.skip(offset).limit(limit).lean(), Delivery.countDocuments(filter)]);
      const items = deliveries.slice(0, limit).map(delivery => ({
        _id: delivery._id,
        chatId: delivery.chatId,
        type: delivery.type,
        messageId: delivery.messageId,
        status: delivery.status,
        error: delivery.error || null,
        createdAt: delivery.createdAt
      }));
      if (offset !== null) return res.apiSuccess({ items, total });
      if (!paging) return res.apiSuccess(items);
      return res.apiSuccess({
        items,
        nextCursor: deliveries.length > limit ? String(deliveries[limit - 1]._id) : null
      });
    })
  );
  async function handleCommand(settings, chatId, senderId, command) {
    const owner = (settings.ownerIds || []).includes(senderId);
    if (command === "id") {
      await send(settings, { chatId, text: `Chat ID: ${chatId}\nUser ID: ${senderId || "unknown"}`, parseMode: "" });
      return "processed";
    }
    if (command === "bot_status") {
      if (!owner) return "denied";
      const bot = await getBot(settings);
      await send(settings, {
        chatId,
        text: `Bot: @${bot.username || ""}\nID: ${bot.id}\nAuto reply: ${settings.autoReply !== false ? "on" : "off"}`,
        parseMode: ""
      });
      return "processed";
    }
    const match = (settings.commands || []).find(item => item.command === command);
    if (!match) return "ignored";
    if (match.ownerOnly && !owner) return "denied";
    await send(settings, {
      chatId,
      text: match.reply,
      parseMode: match.parseMode ?? settings.parseMode ?? "",
      buttons: match.buttons || []
    });
    return "processed";
  }
  webhook.post(
    "/webhook",
    route(async (req, res) => {
      const settings = await read();
      const supplied = String(req.get("x-telegram-bot-api-secret-token") || "");
      const expected = settings.secret || "";
      if (
        !settings.token ||
        (settings.blocked ?? restricted(settings.token)) ||
        !expected ||
        Buffer.byteLength(supplied) !== Buffer.byteLength(expected) ||
        !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
      )
        return res.apiError(404, "errors.not_found");
      const update = req.body;
      if (!Number.isSafeInteger(update?.update_id) || update.update_id < 0) throw fail("invalid");
      const type = UPDATE_TYPES.find(key => update[key]) || "unknown";
      const source = update[type] || {};
      const message = source.message || source;
      const chat = message.chat || source.chat;
      const sender = type === "callback_query" ? source.from : message.sender_chat ? null : message.from || source.from;
      const chatId = chat?.id ? String(chat.id) : "";
      const senderId = Number.isSafeInteger(sender?.id) && sender.id > 0 ? String(sender.id) : "";
      const summary =
        typeof message.text === "string"
          ? message.text
          : typeof message.caption === "string"
            ? message.caption
            : type === "callback_query"
              ? source.data
              : "";
      try {
        if (await Update.exists({ _id: update.update_id, generation: { $exists: false } })) return res.apiSuccess();
        // Claim atomically before external side effects. Failed claims remain until TTL expiry.
        await Update.create({
          _id: `${generation(settings)}:${update.update_id}`,
          generation: generation(settings),
          updateId: update.update_id,
          chatId,
          senderId,
          type,
          text: cleanText(summary, settings, 4096),
          status: "received"
        });
      } catch (error) {
        if (error.code === 11000) return res.apiSuccess();
        throw error;
      }
      let status = "ignored";
      let errorInfo = null;
      try {
        // Always clear callback spinners, including ignored or unauthorized callbacks.
        if (type === "callback_query" && typeof source.id === "string" && source.id.length <= 256)
          await call(settings, "answerCallbackQuery", { callback_query_id: source.id });
        await remember(chat, settings, type === "my_chat_member" ? source.new_chat_member?.status : undefined);
        if (settings.autoReply !== false && chatId) {
          if (
            type === "message" &&
            Array.isArray(message.new_chat_members) &&
            message.new_chat_members.length &&
            settings.welcomeText
          ) {
            await send(settings, { chatId, text: settings.welcomeText, parseMode: settings.parseMode || "" });
            status = "processed";
          }
          if (type === "callback_query") {
            const match = typeof source.data === "string" && /^command:([a-z0-9_]{1,32})$/.exec(source.data);
            if (match) status = await handleCommand(settings, chatId, senderId, match[1]);
          } else if (type === "message" && typeof message.text === "string") {
            const match = /^\/([A-Za-z0-9_]{1,32})(?:@([A-Za-z0-9_]{5,32}))?(?:\s|$)/.exec(message.text.trim());
            if (match) {
              const bot = match[2] ? await getBot(settings) : null;
              if (!match[2] || bot.username?.toLowerCase() === match[2].toLowerCase())
                status = await handleCommand(settings, chatId, senderId, match[1].toLowerCase());
            }
          }
        }
      } catch (error) {
        status = "failed";
        errorInfo = safeError(error, settings);
      }
      try {
        await Update.updateOne(
          { _id: `${generation(settings)}:${update.update_id}` },
          { $set: { status, error: errorInfo } }
        );
      } catch {
        // Never replay a successful external send because status persistence failed.
        host.services.logger?.warn("telegram_bot.update_status_failed", { addon: "telegram-bot" });
      }
      changed();
      // Acknowledge every claimed update, including ambiguous provider failures.
      res.apiSuccess();
    })
  );
  return {
    api,
    webhook,
    init: async () => {
      await Promise.all(models.map(model => model.init()));
      if (host.services.telegramWebhook) {
        const { token } = await readRaw();
        if (token) {
          try {
            await host.services.telegramWebhook.reserve(token);
            blockedIdentity = null;
          } catch (error) {
            if (error?.i18nKey !== "telegram.conflict") throw error;
            blockedIdentity = identity(token);
            cachedBot = null;
            host.services.logger?.warn("telegram_bot.ownership_conflict", { addon: "telegram-bot" });
          }
        }
      }
    },
    stop: async () => {
      for (const controller of broadcasts) controller.abort();
      cachedBot = null;
    },
    removeData: async () => {
      const { token } = await read();
      await Promise.all(models.map(model => model.deleteMany({})));
      if (token && !restricted(token)) await host.services.telegramWebhook?.release(token);
      cachedBot = null;
    }
  };
};
