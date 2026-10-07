"use strict";

module.exports = function createValidation(fail) {
  const invalid = () => {
    throw fail("invalid");
  };
  const object = value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
    return value;
  };
  const text = (value, max, required = false, trim = false) => {
    if (typeof value !== "string" || value.length > max) invalid();
    if (required && !value.trim()) invalid();
    return trim ? value.trim() : value;
  };
  const boolean = (value, fallback) => {
    if (value === undefined) return fallback;
    if (typeof value !== "boolean") invalid();
    return value;
  };
  const identifier = value => {
    if (typeof value === "number") {
      if (!Number.isSafeInteger(value)) invalid();
      return String(value);
    }
    return text(value, 33, true, true);
  };

  function chatId(value, allowEmpty = false) {
    if (allowEmpty && (value === undefined || (typeof value === "string" && !value.trim()))) return "";
    const result = identifier(value);
    if (!/^(?:-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/.test(result)) invalid();
    if (result.startsWith("@")) return result.toLowerCase();
    const numeric = BigInt(result);
    if (numeric === 0n) invalid();
    return String(numeric);
  }

  function userId(value) {
    const result = identifier(value);
    if (!/^[1-9]\d{0,19}$/.test(result)) invalid();
    return result;
  }

  function integer(value, min = 1, max = Number.MAX_SAFE_INTEGER) {
    if (typeof value === "string") {
      if (!/^-?\d{1,20}$/.test(value)) invalid();
      value = Number(value);
    }
    if (!Number.isSafeInteger(value) || value < min || value > max) invalid();
    return value;
  }

  function parseMode(value = "") {
    if (!["", "HTML", "MarkdownV2"].includes(value)) invalid();
    return value;
  }

  function link(value, media = false) {
    const result = text(value, 2048, true, true);
    if (/[\s<>"\\]/.test(result)) invalid();
    let url;
    try {
      url = new URL(result);
    } catch {
      invalid();
    }
    if (url.username || url.password) invalid();
    if (url.protocol === "https:" && url.hostname) return result;
    if (!media && url.protocol === "http:" && url.hostname) return result;
    if (!media && url.protocol === "tg:" && (url.hostname || url.pathname)) return result;
    invalid();
  }

  function command(value) {
    if (typeof value !== "string" || !/^[a-z0-9_]{1,32}$/.test(value)) invalid();
    return value;
  }

  function cleanButtons(value = []) {
    if (!Array.isArray(value) || value.length > 8) invalid();
    let count = 0;
    return value.map(row => {
      if (!Array.isArray(row) || row.length < 1 || row.length > 8) invalid();
      count += row.length;
      if (count > 100) invalid();
      return row.map(item => {
        object(item);
        const result = { text: text(item.text, 64, true, true) };
        if ((item.url === undefined) === (item.command === undefined)) invalid();
        if (item.url !== undefined) result.url = link(item.url);
        else result.command = command(item.command);
        return result;
      });
    });
  }

  function buttons(value = []) {
    return cleanButtons(value).map(row =>
      row.map(item =>
        item.url ? { text: item.text, url: item.url } : { text: item.text, callback_data: "command:" + item.command }
      )
    );
  }

  function settings(body, current = {}) {
    object(body);
    object(current);
    let token = current.token || "";
    if (body.token !== undefined) token = text(body.token, 121, false, true) || token;
    if (token && !/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token)) invalid();
    if (!Array.isArray(body.commands) || body.commands.length > 100) invalid();
    const seen = new Set();
    const commands = body.commands.map(item => {
      object(item);
      const name = command(item.command);
      if (["id", "bot_status"].includes(name)) throw fail("reservedCommand");
      if (seen.has(name)) invalid();
      seen.add(name);
      return {
        command: name,
        description: text(item.description, 256, true, true),
        reply: text(item.reply, 4096, true),
        parseMode: parseMode(item.parseMode),
        buttons: cleanButtons(item.buttons),
        ownerOnly: boolean(item.ownerOnly, false)
      };
    });
    const ownerIds = body.ownerIds === undefined ? current.ownerIds || [] : body.ownerIds;
    if (!Array.isArray(ownerIds) || ownerIds.length > 50) invalid();
    const owners = ownerIds.map(userId);
    if (new Set(owners).size !== owners.length) invalid();
    return {
      token,
      chatId: chatId(body.chatId === undefined ? current.chatId || "" : body.chatId, true),
      commands,
      ownerIds: owners,
      autoReply: boolean(body.autoReply, current.autoReply ?? true),
      welcomeText: text(body.welcomeText === undefined ? current.welcomeText || "" : body.welcomeText, 4096),
      parseMode: parseMode(body.parseMode === undefined ? current.parseMode || "" : body.parseMode)
    };
  }

  function send(body, defaultChatId) {
    object(body);
    const type = body.type === undefined ? "text" : body.type;
    const methods = {
      text: "sendMessage",
      photo: "sendPhoto",
      video: "sendVideo",
      document: "sendDocument",
      audio: "sendAudio",
      voice: "sendVoice",
      animation: "sendAnimation",
      poll: "sendPoll",
      dice: "sendDice",
      location: "sendLocation",
      contact: "sendContact"
    };
    if (typeof type !== "string" || !Object.hasOwn(methods, type)) invalid();
    const target =
      body.chatId === undefined || (typeof body.chatId === "string" && !body.chatId.trim())
        ? defaultChatId
        : body.chatId;
    const destination = chatId(target);
    const payload = { chat_id: destination };
    const mode = parseMode(body.parseMode);
    const keyboard = buttons(body.buttons);
    if (keyboard.length) payload.reply_markup = { inline_keyboard: keyboard };
    if (body.silent !== undefined) payload.disable_notification = boolean(body.silent);
    if (body.protectContent !== undefined) payload.protect_content = boolean(body.protectContent);
    if (body.replyToMessageId !== undefined) payload.reply_parameters = { message_id: integer(body.replyToMessageId) };

    if (type === "text") {
      payload.text = text(body.text, 4096, true);
      if (mode) payload.parse_mode = mode;
    } else if (["photo", "video", "document", "audio", "voice", "animation"].includes(type)) {
      const media = text(body.media === undefined ? body[type] : body.media, 2048, true, true);
      payload[type] = /^[A-Za-z0-9_-]{1,512}$/.test(media) ? media : link(media, true);
      if (body.text !== undefined) payload.caption = text(body.text, 1024);
      if (mode) payload.parse_mode = mode;
    } else if (type === "poll") {
      payload.question = text(body.question, 300, true);
      if (!Array.isArray(body.options) || body.options.length < 2 || body.options.length > 12) invalid();
      payload.options = body.options.map(value => ({ text: text(value, 100, true) }));
      payload.allows_multiple_answers = boolean(body.multipleAnswers, false);
      payload.is_anonymous = boolean(body.anonymous, true);
    } else if (type === "dice") {
      const emoji = body.emoji === undefined ? "🎲" : body.emoji;
      if (!["🎲", "🎯", "🏀", "⚽", "🎳", "🎰"].includes(emoji)) invalid();
      payload.emoji = emoji;
    } else if (type === "location") {
      if (
        typeof body.latitude !== "number" ||
        !Number.isFinite(body.latitude) ||
        body.latitude < -90 ||
        body.latitude > 90 ||
        typeof body.longitude !== "number" ||
        !Number.isFinite(body.longitude) ||
        body.longitude < -180 ||
        body.longitude > 180
      )
        invalid();
      payload.latitude = body.latitude;
      payload.longitude = body.longitude;
    } else if (type === "contact") {
      const phone = text(body.phoneNumber, 32, true, true);
      if (!/^\+?\d[\d -]*\d$/.test(phone) || phone.replace(/\D/g, "").length < 3) invalid();
      payload.phone_number = phone;
      payload.first_name = text(body.firstName, 64, true, true);
      if (body.lastName !== undefined) payload.last_name = text(body.lastName, 64, false, true);
    }
    return { method: methods[type], payload, type, chatId: destination };
  }

  return { chatId, userId, integer, parseMode, buttons, settings, send };
};
