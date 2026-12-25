/** Shared allowlist: existing config consumers keep their provider contracts. */
const secretCrypto = require("./secretCrypto");
const AppError = require("./appError");

const PROVIDERS = [
  {
    id: "translation_lara_api_key",
    provider: "Lara Translate",
    module: "languages",
    label: "Access key ID",
    mode: "local"
  },
  {
    id: "translation_lara_secret",
    provider: "Lara Translate",
    module: "languages",
    label: "Access key secret",
    mode: "local"
  },
  {
    id: "translation_google_api_key",
    provider: "Google Cloud Translation",
    module: "languages",
    label: "API key",
    mode: "local"
  },
  {
    id: "seo_search_console_service_account_credential",
    provider: "Google Search Console",
    module: "seo",
    label: "Service account JSON (base64)",
    mode: "local"
  },
  { id: "storage_s3_access_key", provider: "Object Storage", module: "storage", label: "Access key", mode: "local" },
  { id: "storage_s3_secret_key", provider: "Object Storage", module: "storage", label: "Secret key", mode: "local" },
  {
    id: "login_google_client_secret",
    provider: "Google Login",
    module: "auth",
    label: "OAuth client secret",
    mode: "local"
  },
  { id: "login_facebook_app_secret", provider: "Facebook Login", module: "auth", label: "App secret", mode: "local" },
  { id: "login_captcha_secret", provider: "Google reCAPTCHA v3", module: "auth", label: "Secret key", mode: "local" },
  {
    id: "login_captcha_v2_secret",
    provider: "Google reCAPTCHA v2",
    module: "auth",
    label: "Secret key",
    mode: "local"
  },
  {
    id: "login_captcha_turnstile_secret",
    provider: "Cloudflare Turnstile",
    module: "auth",
    label: "Secret key",
    mode: "local"
  },
  {
    id: "telegram_webhook_secret",
    provider: "Telegram",
    module: "auth",
    label: "Webhook secret",
    env: "TELEGRAM_WEBHOOK_SECRET",
    mode: "local"
  },
  {
    id: "github_webhook_secret",
    provider: "GitHub",
    module: "integrations",
    label: "Webhook secret",
    env: "GITHUB_WEBHOOK_SECRET",
    mode: "local"
  },
  {
    id: "smtp_password",
    provider: "SMTP",
    module: "email",
    label: "SMTP password",
    env: "SMTP_PASSWORD",
    mode: "provider"
  },
  {
    id: "security_cloudflare_api_token",
    provider: "Cloudflare",
    module: "security",
    label: "API token",
    mode: "provider"
  },
  {
    id: "telegram_bot_token",
    provider: "Telegram",
    module: "integrations",
    label: "Bot token",
    env: "TELEGRAM_BOT_TOKEN",
    mode: "provider"
  },
  {
    id: "tmproxy_api_key",
    provider: "TMProxy",
    module: "integrations",
    label: "API key",
    env: "TMPROXY_API_KEY",
    mode: "local"
  },
  {
    id: "backup_s3_access_key",
    provider: "S3 / R2 / MinIO",
    module: "backups",
    label: "Access key",
    env: "BACKUP_S3_ACCESS_KEY",
    mode: "local"
  },
  {
    id: "backup_s3_secret_key",
    provider: "S3 / R2 / MinIO",
    module: "backups",
    label: "Secret key",
    env: "BACKUP_S3_SECRET_KEY",
    mode: "local"
  },
  {
    id: "pusher_secret",
    provider: "Pusher",
    module: "realtime",
    label: "App secret",
    env: "PUSHER_SECRET",
    mode: "local"
  }
];
const keys = new Set(PROVIDERS.map(item => item.id));
// Structured credentials are edited as pairs in Language Management only.
keys.add("translation_lara_api_keys");
function encryptionReady() {
  try {
    require("./secretKeyring").active();
    return true;
  } catch {
    return false;
  }
}
function decode(value) {
  const text = String(value ?? "");
  if (!secretCrypto.isEncrypted(text)) return text; // Legacy config/environment remains readable.
  try {
    return secretCrypto.decrypt(text);
  } catch {
    throw new AppError(503, "credentials.unavailable");
  }
}
function encode(value) {
  const text = String(value ?? "");
  if (!text) return "";
  if (!encryptionReady()) throw new AppError(503, "credentials.unavailable");
  if (secretCrypto.isEncrypted(text)) {
    decode(text); // Existing Cloudflare ciphertext must not be double-encrypted.
    return text;
  }
  return secretCrypto.encrypt(text);
}
module.exports = { PROVIDERS, keys, encryptionReady, decode, encode };
