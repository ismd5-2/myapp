/**
 * Tùy chọn thông báo cá nhân theo nhóm/kênh.
 * Bảo mật là policy bắt buộc, không lưu lựa chọn tắt trong tài khoản.
 */
const User = require("../models/User");
const AppError = require("./appError");

const CHANNELS = Object.freeze(["inApp", "email", "push"]);
const OPTIONAL_CATEGORIES = Object.freeze(["account", "system", "messages", "addons"]);
const CATEGORIES = Object.freeze(["security", ...OPTIONAL_CATEGORIES]);

function defaults(user) {
  const push = user?.settings?.notification !== false;
  return {
    security: { inApp: true, email: true, push: true, locked: true },
    account: { inApp: true, email: false, push, locked: false },
    system: { inApp: true, email: false, push, locked: false },
    messages: { inApp: true, email: false, push, locked: false },
    addons: { inApp: true, email: false, push, locked: false }
  };
}

function effective(user) {
  const result = defaults(user);
  const stored = user?.settings?.notificationPreferences || {};
  for (const category of OPTIONAL_CATEGORIES) {
    for (const channel of CHANNELS) {
      if (typeof stored?.[category]?.[channel] === "boolean") result[category][channel] = stored[category][channel];
    }
  }
  return result;
}

async function resolve(userId) {
  const user = await User.findById(userId)
    .select("email active status permissions.login settings.notification settings.notificationPreferences")
    .lean();
  if (!user) throw new AppError(404, "errors.user_not_found");
  return { user, preferences: effective(user) };
}

async function get(userId) {
  const { user, preferences } = await resolve(userId);
  return {
    preferences,
    email: user.email || "",
    categories: CATEGORIES,
    channels: CHANNELS
  };
}

function validateInput(input) {
  const source = input?.preferences;
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new AppError(400, "errors.validation");

  for (const key of Object.keys(source)) {
    if (!CATEGORIES.includes(key)) throw new AppError(400, "errors.validation");
  }

  if (source.security !== undefined) {
    if (!source.security || typeof source.security !== "object" || Array.isArray(source.security))
      throw new AppError(400, "errors.validation");
    for (const channel of CHANNELS) {
      if (source.security[channel] !== undefined && source.security[channel] !== true)
        throw new AppError(400, "notifications.security_required");
    }
  }

  const values = {};
  for (const category of OPTIONAL_CATEGORIES) {
    if (source[category] === undefined) continue;
    const item = source[category];
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new AppError(400, "errors.validation");
    const keys = Object.keys(item);
    if (!keys.length || keys.some(key => !CHANNELS.includes(key))) throw new AppError(400, "errors.validation");
    values[category] = {};
    for (const channel of CHANNELS) {
      if (item[channel] === undefined) continue;
      if (typeof item[channel] !== "boolean") throw new AppError(400, "errors.validation");
      values[category][channel] = item[channel];
    }
  }
  if (!Object.keys(values).length) throw new AppError(400, "errors.validation");
  return values;
}

async function update(userId, input) {
  const values = validateInput(input);
  const set = {};
  for (const [category, item] of Object.entries(values)) {
    for (const [channel, value] of Object.entries(item)) {
      set[`settings.notificationPreferences.${category}.${channel}`] = value;
    }
  }

  const current = await resolve(userId);
  const preview = JSON.parse(JSON.stringify(current.user));
  preview.settings ||= {};
  preview.settings.notificationPreferences ||= {};
  for (const [category, item] of Object.entries(values)) {
    preview.settings.notificationPreferences[category] ||= {};
    Object.assign(preview.settings.notificationPreferences[category], item);
  }
  const next = effective(preview);
  set["settings.notification"] = OPTIONAL_CATEGORIES.some(category => next[category].push);

  await User.updateOne({ _id: userId }, { $set: set }, { runValidators: true });
  return get(userId);
}

function enabled(user, category, channel) {
  const safeCategory = CATEGORIES.includes(category) ? category : "system";
  if (!CHANNELS.includes(channel)) return false;
  return effective(user)[safeCategory][channel] === true;
}

module.exports = {
  CATEGORIES,
  CHANNELS,
  OPTIONAL_CATEGORIES,
  effective,
  enabled,
  resolve,
  get,
  update,
  validateInput
};
