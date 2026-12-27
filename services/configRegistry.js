"use strict";
const config = require("./config");
const siteTime = require("./siteTime");
const prefixes = {
  email: "^(smtp_|email_)",
  backups: "^backup_",
  security: "^(registration_|require_email|single_login|security_|auth_)",
  website: "^(site_|app_|pwa_|maintenance$)",
  custom:
    "^(?!(smtp_|email_|backup_|registration_|require_email|single_login|security_|auth_|site_|app_|pwa_|maintenance$))"
};
const definitions = {
  app_name: { type: "string", default: "ISMD5", env: "APP_NAME", max: 120 },
  site_theme: { type: "string", default: "system", options: ["system", "light", "dark"] },
  site_language: { type: "string", default: "vi", options: ["vi", "en"] },
  site_url: { type: "string", default: "", env: "APP_URL" },
  site_time_zone: { type: "string", default: siteTime.defaultZone, max: 80 },
  site_date_time_format: { type: "string", default: siteTime.formats[0], options: siteTime.formats },
  site_page_loader: { type: "string", default: "skeleton", options: ["metronic", "skeleton"] },
  addon_performance_scope: {
    type: "string",
    default: "admin",
    options: ["off", "admin", "all"],
    reload: "live",
    consumer: "services/addons/performance.js"
  },
  maintenance: { type: "boolean", default: false },
  registration_enabled: { type: "boolean", default: true },
  require_email_verification: { type: "boolean", default: false },
  seo_search_console_property: { type: "string", default: "", max: 512, grant: "seo.write" },
  seo_search_console_service_account_credential: {
    type: "string",
    default: "",
    max: 16384,
    grant: "seo.write"
  },
  single_login_session: { type: "boolean", default: false },
  smtp_host: { type: "string", default: "", env: "SMTP_HOST", max: 255, grant: "email.write" },
  smtp_port: { type: "number", default: 587, env: "SMTP_PORT", min: 1, max: 65535, grant: "email.write" },
  smtp_secure: { type: "boolean", default: false, grant: "email.write" },
  smtp_username: { type: "string", default: "", env: "SMTP_USERNAME", max: 320, grant: "email.write" },
  smtp_password: { type: "string", default: "", env: "SMTP_PASSWORD", max: 1000, grant: "email.write" },
  smtp_from_name: { type: "string", default: "", env: "SMTP_FROM_NAME", max: 120, grant: "email.write" },
  smtp_from_email: { type: "string", default: "", env: "SMTP_FROM_EMAIL", max: 320, grant: "email.write" },
  smtp_health_enabled: { type: "boolean", default: true },
  smtp_health_interval_seconds: { type: "number", default: 300, min: 60, max: 86400, unit: "s" },
  smtp_health_timeout_ms: { type: "number", default: 5000, min: 1000, max: 30000, unit: "ms" },
  smtp_health_retention_days: { type: "number", default: 30, min: 1, max: 365, unit: "d" },
  backup_upload_max_bytes: { type: "number", default: 0, min: 0, unit: "B", zeroUnlimited: true },
  backup_upload_expanded_bytes: { type: "number", default: 0, min: 0, unit: "B", zeroUnlimited: true },
  backup_upload_reserve_bytes: { type: "number", default: 536870912, min: 67108864, unit: "B" },
  backup_upload_sessions: { type: "number", default: 4, min: 1, max: 16 },
  backup_upload_idle_seconds: { type: "number", default: 86400, min: 3600, max: 604800, unit: "s" },
  backup_upload_lifetime_seconds: { type: "number", default: 604800, min: 86400, max: 2592000, unit: "s" },
  backup_upload_max_entries: { type: "number", default: 100000, min: 1000, max: 1000000 }
};
function definition(key) {
  const entry = Object.hasOwn(definitions, key) ? definitions[key] : {};
  const group = Object.entries(prefixes).find(([, expression]) => new RegExp(expression).test(key))?.[0] || "custom";
  let manager = null;
  if (key === "translation_lara_api_keys") manager = "languages";
  if (/^(?:email_template_|document_template_)/.test(key)) manager = "email-studio";
  if (/^(site_(?:logo|favicon|announcement)|pwa_)/.test(key)) manager = "website-settings";
  if (key === "site_time_zone" || key === "site_date_time_format") manager = "siteTime";
  if (key === "table_presentation") manager = "tables";
  const consumer = /^smtp_/.test(key)
    ? key.startsWith("smtp_health_")
      ? "services/smtpHealth.js"
      : "services/email.js"
    : key.startsWith("backup_upload_")
      ? "services/backupUploadPolicy.js"
      : ["app_name", "site_theme", "site_page_loader", "site_time_zone", "site_date_time_format", "site_url"].includes(
            key
          )
        ? "services/view.js"
        : key === "site_language"
          ? "services/i18n.js"
          : ["registration_enabled", "require_email_verification", "single_login_session"].includes(key)
            ? "services/auth.js"
            : key === "maintenance"
              ? "middleware/maintenance.js"
              : null;
  return {
    key,
    group,
    sensitive: config.isSensitiveKey(key),
    reload: consumer ? "live" : "consumer_defined",
    consumer,
    ...entry,
    ...(key === "site_language"
      ? {
          options: require("./i18n")
            .languages()
            .map(item => item.code)
        }
      : {}),
    manager
  };
}
function fallback(key) {
  const meta = definition(key);
  if (meta.env && process.env[meta.env] !== undefined) {
    const raw = key === "app_name" ? require("./brand").displayName(process.env[meta.env]) : process.env[meta.env];
    const value = meta.type === "number" ? Number(raw) : raw;
    if (
      meta.type !== "number" ||
      (raw !== "" && Number.isFinite(value) && value >= (meta.min ?? -Infinity) && value <= (meta.max ?? Infinity))
    )
      return { source: "env", value };
  }
  return { source: Object.hasOwn(meta, "default") ? "default" : "unset", value: meta.default ?? null };
}
function publicDefinition(key) {
  const meta = definition(key);
  return { ...meta, ...(meta.sensitive ? { default: null } : {}) };
}
module.exports = { definition, publicDefinition, fallback, prefixes, keys: Object.keys(definitions) };
