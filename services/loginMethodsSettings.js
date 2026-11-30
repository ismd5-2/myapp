const config = require("./config");
const AppError = require("./appError");
const crypto = require("crypto");
const registration = require("./registrationPolicy");

const CAPTCHA_PROVIDERS = Object.freeze(["recaptcha_v2", "recaptcha_v3", "turnstile"]);

const FIELDS = {
  googleEnabled: ["login_google_enabled", "boolean"],
  googleClientId: ["login_google_client_id", "string"],
  googleClientSecret: ["login_google_client_secret", "secret"],
  facebookEnabled: ["login_facebook_enabled", "boolean"],
  facebookAppId: ["login_facebook_app_id", "string"],
  facebookAppSecret: ["login_facebook_app_secret", "secret"],
  telegramEnabled: ["login_telegram_enabled", "boolean"],
  telegramBotToken: ["telegram_bot_token", "secret"],
  telegramWebhookSecret: ["telegram_webhook_secret", "secret"],
  captchaEnabled: ["login_captcha_enabled", "boolean"],
  captchaProvider: ["login_captcha_provider", "string"],
  // Legacy v3 keys stay in place so existing production configuration remains valid.
  captchaSiteKey: ["login_captcha_site_key", "string"],
  captchaSecret: ["login_captcha_secret", "secret"],
  captchaMinScore: ["login_captcha_min_score", "number"],
  captchaV2SiteKey: ["login_captcha_v2_site_key", "string"],
  captchaV2Secret: ["login_captcha_v2_secret", "secret"],
  captchaTurnstileSiteKey: ["login_captcha_turnstile_site_key", "string"],
  captchaTurnstileSecret: ["login_captcha_turnstile_secret", "secret"]
};

function normalizeCaptchaProvider(value) {
  const provider = String(value || "")
    .trim()
    .toLowerCase();
  return CAPTCHA_PROVIDERS.includes(provider) ? provider : "recaptcha_v3";
}

function origin() {
  try {
    const url = new URL(config.get("site_url", process.env.APP_URL || ""));
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      (process.env.NODE_ENV === "production" && url.protocol !== "https:")
    )
      throw new Error();
    return url.origin;
  } catch {
    throw new AppError(400, "login_methods.origin_invalid");
  }
}

function fallback(key) {
  return key === "telegram_bot_token"
    ? process.env.TELEGRAM_BOT_TOKEN
    : key === "telegram_webhook_secret"
      ? process.env.TELEGRAM_WEBHOOK_SECRET
      : "";
}

function configured(key) {
  const raw = globalThis.configs?.[key] ?? fallback(key);
  return typeof raw === "string" && raw.length > 0;
}

function defaultValue(key, type) {
  if (key === "login_captcha_provider") return "recaptcha_v3";
  if (type === "boolean") return false;
  if (type === "number") return 0.5;
  return fallback(key);
}

function read(provider) {
  const prefixes = { google: "google", facebook: "facebook", telegram: "telegram", captcha: "captcha" };
  const data = Object.fromEntries(
    Object.entries(FIELDS)
      .filter(([field]) => !provider || field.startsWith(prefixes[provider]))
      .map(([field, [key, type]]) => {
        const value = config.get(key, defaultValue(key, type));
        return [field, value ?? defaultValue(key, type)];
      })
  );
  if (!provider || provider === "captcha") data.captchaProvider = normalizeCaptchaProvider(data.captchaProvider);
  return data;
}

function captchaSelection(source = read("captcha")) {
  const provider = normalizeCaptchaProvider(source.captchaProvider);
  if (provider === "recaptcha_v2") {
    return {
      provider,
      siteKey: String(source.captchaV2SiteKey || ""),
      secret: String(source.captchaV2Secret || ""),
      secretKey: "login_captcha_v2_secret"
    };
  }
  if (provider === "turnstile") {
    return {
      provider,
      siteKey: String(source.captchaTurnstileSiteKey || ""),
      secret: String(source.captchaTurnstileSecret || ""),
      secretKey: "login_captcha_turnstile_secret"
    };
  }
  return {
    provider: "recaptcha_v3",
    siteKey: String(source.captchaSiteKey || ""),
    secret: String(source.captchaSecret || ""),
    secretKey: "login_captcha_secret"
  };
}

function publicCaptchaSettings() {
  const captcha = read("captcha");
  const activeCaptcha = captchaSelection(captcha);
  const captchaReady =
    captcha.captchaEnabled === true && !!activeCaptcha.siteKey && configured(activeCaptcha.secretKey);
  return {
    captcha: captchaReady,
    captchaProvider: captchaReady ? activeCaptcha.provider : "",
    captchaSiteKey: captchaReady ? activeCaptcha.siteKey : ""
  };
}

function publicSettings() {
  return {
    registrationEnabled: registration.enabled(),
    google:
      config.get("login_google_enabled", false) === true &&
      !!config.get("login_google_client_id", "") &&
      configured("login_google_client_secret"),
    facebook:
      config.get("login_facebook_enabled", false) === true &&
      !!config.get("login_facebook_app_id", "") &&
      configured("login_facebook_app_secret"),
    telegram:
      config.get("login_telegram_enabled", false) === true &&
      configured("telegram_bot_token") &&
      configured("telegram_webhook_secret"),
    ...publicCaptchaSettings()
  };
}

function adminSettings() {
  const s = {};
  for (const [field, [key, type]] of Object.entries(FIELDS)) {
    if (type === "secret") {
      s[field + "Configured"] = configured(key);
      s[field] = "";
    } else s[field] = config.get(key, defaultValue(key, type));
  }
  s.captchaProvider = normalizeCaptchaProvider(s.captchaProvider);
  let base = "";
  try {
    base = origin();
  } catch {}
  return {
    ...s,
    googleCallback: base + "/api/auth/social/google/callback",
    facebookCallback: base + "/api/auth/social/facebook/callback",
    telegramWebhook: base + "/api/integrations/telegram/webhook/:secret"
  };
}

function records(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AppError(400, "errors.validation");
  const next = adminSettings();
  for (const [field, [, type]] of Object.entries(FIELDS))
    if (type === "secret" && next[field + "Configured"]) next[field] = "configured";

  const records = [];
  for (const [field, [key, type]] of Object.entries(FIELDS)) {
    if (!Object.hasOwn(input, field)) continue;
    const value = input[field];
    if (type === "boolean") {
      if (typeof value !== "boolean") throw new AppError(400, "errors.validation");
    } else if (type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1)
        throw new AppError(400, "errors.validation");
    } else if (typeof value !== "string" || value.length > 1000 || /[\x00-\x1f\x7f]/.test(value)) {
      throw new AppError(400, "errors.validation");
    }
    if (type === "secret" && !value) continue; // Masked secret left blank keeps its stored value.
    next[field] = typeof value === "string" ? value.trim() : value;
    records.push({
      key,
      value: next[field],
      type: type === "boolean" ? "boolean" : type === "number" ? "number" : "string",
      public: false
    });
  }

  next.captchaProvider = normalizeCaptchaProvider(next.captchaProvider);
  if (
    Object.hasOwn(input, "captchaProvider") &&
    String(input.captchaProvider || "")
      .trim()
      .toLowerCase() !== next.captchaProvider
  )
    throw new AppError(400, "errors.validation");

  const selectedCaptcha = captchaSelection(next);
  if (
    (next.googleEnabled && (!next.googleClientId || !next.googleClientSecret)) ||
    (next.facebookEnabled && (!next.facebookAppId || !next.facebookAppSecret)) ||
    (next.telegramEnabled && (!next.telegramBotToken || !next.telegramWebhookSecret)) ||
    (next.captchaEnabled && (!selectedCaptcha.siteKey || !selectedCaptcha.secret))
  ) {
    throw new AppError(400, "login_methods.configuration_required");
  }

  if (input.telegramWebhookSecret && !/^[a-zA-Z0-9_-]{16,256}$/.test(input.telegramWebhookSecret))
    throw new AppError(400, "login_methods.webhook_secret_invalid");
  if (next.googleEnabled || next.facebookEnabled || next.captchaEnabled || next.telegramEnabled) origin();
  return records;
}

function fingerprint(provider) {
  const s = read(provider);
  return crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update(
      JSON.stringify(
        provider === "google"
          ? [s.googleEnabled, s.googleClientId, s.googleClientSecret, origin()]
          : [s.facebookEnabled, s.facebookAppId, s.facebookAppSecret, origin()]
      )
    )
    .digest("hex");
}

async function update(input) {
  const changes = records(input);
  if (changes.length) await config.setMany(changes);
  return adminSettings();
}

module.exports = {
  CAPTCHA_PROVIDERS,
  FIELDS,
  normalizeCaptchaProvider,
  captchaSelection,
  records,
  read,
  origin,
  publicSettings,
  publicCaptchaSettings,
  adminSettings,
  update,
  fingerprint
};
