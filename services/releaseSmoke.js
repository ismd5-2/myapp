const crypto = require("crypto");
const ProviderSmoke = require("../models/ProviderSmoke");
const app = require("../package.json");
const loginSettings = require("./loginMethodsSettings");
const email = require("./email");
const storageS3 = require("./storageS3");
const backupOffsite = require("./backupOffsite");
const telegram = require("./telegram");
const AppError = require("./appError");

const FRESH_MS = 7 * 24 * 60 * 60 * 1000;
const PROVIDERS = Object.freeze([
  { id: "google_oauth", label: "Google OAuth", group: "auth" },
  { id: "facebook_oauth", label: "Facebook OAuth", group: "auth" },
  { id: "recaptcha_v2", label: "Google reCAPTCHA v2", group: "captcha" },
  { id: "recaptcha_v3", label: "Google reCAPTCHA v3", group: "captcha" },
  { id: "turnstile", label: "Cloudflare Turnstile", group: "captcha" },
  { id: "telegram_otp", label: "Telegram OTP", group: "auth" },
  { id: "smtp", label: "SMTP", group: "email" },
  { id: "storage_s3", label: "S3 / R2 / MinIO Media", group: "storage" },
  { id: "backup_offsite", label: "S3 / R2 / MinIO Backup", group: "storage" },
  { id: "browser_public", label: "Production Browser", group: "browser" },
  { id: "browser_ci", label: "Admin Browser Matrix", group: "browser", external: true }
]);

function releaseSha() {
  const value = String(process.env.RELEASE_SHA || "")
    .trim()
    .toLowerCase();
  return /^[a-f0-9]{40}$/.test(value) ? value : "";
}
function release() {
  return { coreVersion: app.version, releaseSha: releaseSha() };
}
function safeError(error) {
  const clean = require("./logger").clean(error);
  return {
    name: String(clean?.name || error?.name || "Error").slice(0, 80),
    code: String(clean?.code || error?.i18nKey || "").slice(0, 120),
    message: String(clean?.message || error?.i18nKey || "provider smoke failed").slice(0, 300)
  };
}

async function requestJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { ...options, redirect: "error", signal: controller.signal });
    const body = await response.text();
    if (Buffer.byteLength(body) > 65536) throw new Error("provider_response_too_large");
    let data = {};
    try {
      data = body ? JSON.parse(body) : {};
    } catch {
      throw new Error("provider_invalid_json");
    }
    return { status: response.status, ok: response.ok, data };
  } finally {
    clearTimeout(timer);
  }
}

function state() {
  const login = loginSettings.adminSettings();
  const publicLogin = loginSettings.publicSettings();
  const smtpSettings = email.smtpSettings();
  const storage = storageS3.settings();
  const offsite = backupOffsite.settings();
  const activeCaptcha = loginSettings.normalizeCaptchaProvider(login.captchaProvider);
  return {
    google_oauth: {
      configured: Boolean(login.googleClientId && login.googleClientSecretConfigured),
      enabled: publicLogin.google === true,
      details: { callback: login.googleCallback }
    },
    facebook_oauth: {
      configured: Boolean(login.facebookAppId && login.facebookAppSecretConfigured),
      enabled: publicLogin.facebook === true,
      details: { callback: login.facebookCallback }
    },
    recaptcha_v2: {
      configured: Boolean(login.captchaV2SiteKey && login.captchaV2SecretConfigured),
      enabled: login.captchaEnabled === true && activeCaptcha === "recaptcha_v2",
      details: { selected: activeCaptcha === "recaptcha_v2" }
    },
    recaptcha_v3: {
      configured: Boolean(login.captchaSiteKey && login.captchaSecretConfigured),
      enabled: login.captchaEnabled === true && activeCaptcha === "recaptcha_v3",
      details: { selected: activeCaptcha === "recaptcha_v3", minScore: Number(login.captchaMinScore || 0.5) }
    },
    turnstile: {
      configured: Boolean(login.captchaTurnstileSiteKey && login.captchaTurnstileSecretConfigured),
      enabled: login.captchaEnabled === true && activeCaptcha === "turnstile",
      details: { selected: activeCaptcha === "turnstile" }
    },
    telegram_otp: {
      configured: Boolean(login.telegramBotTokenConfigured && login.telegramWebhookSecretConfigured),
      enabled: publicLogin.telegram === true,
      details: { webhook: login.telegramWebhook }
    },
    smtp: {
      configured: Boolean(smtpSettings.host && smtpSettings.fromEmail),
      enabled: Boolean(smtpSettings.host && smtpSettings.fromEmail),
      details: { port: smtpSettings.port, secure: smtpSettings.secure, authenticated: Boolean(smtpSettings.username) }
    },
    storage_s3: {
      configured: storage.configured === true,
      enabled: storage.driver === "s3",
      details: { driver: storage.driver, region: storage.region, endpoint: Boolean(storage.endpoint) }
    },
    backup_offsite: {
      configured: Boolean(offsite.bucket && offsite.hasCredentials),
      enabled: offsite.enabled === true,
      details: { region: offsite.region, endpoint: Boolean(offsite.endpoint), retentionCount: offsite.retentionCount }
    },
    browser_public: {
      configured: true,
      enabled: true,
      details: { origin: loginSettings.origin() }
    },
    browser_ci: {
      configured: true,
      enabled: true,
      external: true,
      details: { matrix: ["desktop", "mobile", "auth", "admin", "theme", "i18n"] }
    }
  };
}

async function googleOauth() {
  const s = loginSettings.read("google");
  const payload = new URLSearchParams();
  payload.set("code", "release-smoke-invalid-" + crypto.randomBytes(12).toString("hex"));
  payload.set("client_id", s.googleClientId);
  payload.set("client_secret", s.googleClientSecret);
  payload.set("redirect_uri", loginSettings.origin() + "/api/auth/social/google/callback");
  payload.set("grant_type", "authorization_code");
  const result = await requestJson("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: payload
  });
  if (result.data?.error !== "invalid_grant")
    throw Object.assign(new Error("Google OAuth client validation failed"), {
      code: result.data?.error || result.status
    });
  return { credentialAccepted: true, expectedError: "invalid_grant", httpStatus: result.status };
}

async function facebookOauth() {
  const s = loginSettings.read("facebook");
  const payload = new URLSearchParams();
  payload.set("client_id", s.facebookAppId);
  payload.set("client_secret", s.facebookAppSecret);
  payload.set("grant_type", "client_credentials");
  const result = await requestJson("https://graph.facebook.com/v24.0/oauth/access_token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: payload
  });
  if (!result.ok || typeof result.data?.access_token !== "string" || !result.data.access_token)
    throw Object.assign(new Error("Facebook OAuth app validation failed"), {
      code: result.data?.error?.code || result.status
    });
  return { credentialAccepted: true, httpStatus: result.status };
}

async function captcha(provider) {
  const s = loginSettings.read("captcha");
  const selected =
    provider === "recaptcha_v2"
      ? { secret: s.captchaV2Secret, url: "https://www.google.com/recaptcha/api/siteverify" }
      : provider === "recaptcha_v3"
        ? { secret: s.captchaSecret, url: "https://www.google.com/recaptcha/api/siteverify" }
        : { secret: s.captchaTurnstileSecret, url: "https://challenges.cloudflare.com/turnstile/v0/siteverify" };
  const payload = new URLSearchParams();
  payload.set("secret", selected.secret);
  payload.set("response", "release-smoke-invalid-" + crypto.randomBytes(12).toString("hex"));
  const result = await requestJson(selected.url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: payload
  });
  const errors = Array.isArray(result.data?.["error-codes"]) ? result.data["error-codes"].map(String) : [];
  if (
    !result.ok ||
    result.data?.success !== false ||
    errors.some(code => ["missing-input-secret", "invalid-input-secret"].includes(code))
  )
    throw Object.assign(new Error("CAPTCHA secret validation failed"), {
      code: errors.join(",") || result.status
    });
  return { secretAccepted: true, expectedInvalidResponse: true, httpStatus: result.status };
}

async function telegramOtp() {
  const result = await telegram.call("getMe");
  if (result?.ok !== true || !result.result?.id) throw new Error("Telegram bot validation failed");
  return { botReachable: true, usernameConfigured: Boolean(result.result.username) };
}

async function smtp() {
  const started = Date.now();
  await email.verify({ timeoutMs: 8000 });
  const settings = email.smtpSettings();
  return {
    connected: true,
    authenticated: Boolean(settings.username),
    secure: settings.secure,
    port: settings.port,
    durationMs: Date.now() - started
  };
}

async function mediaStorage() {
  return storageS3.health(storageS3.settings(true), true);
}

async function offsiteStorage() {
  const connected = await backupOffsite.test();
  const items = await backupOffsite.list();
  return { ...connected, remoteBackups: items.length, latestBackupAt: items[0]?.at || null };
}

async function publicBrowser() {
  const puppeteer = require("puppeteer-core");
  const browser = await puppeteer.launch({
    executablePath: process.env.BANKING_CHROMIUM_PATH || "/usr/bin/chromium-browser",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"]
  });
  const origin = loginSettings.origin();
  const expected = loginSettings.publicSettings();
  const checks = [];
  try {
    for (const [viewportName, viewport] of [
      ["desktop", { width: 1440, height: 900 }],
      ["mobile", { width: 390, height: 844 }]
    ]) {
      for (const lang of ["vi", "en"]) {
        const page = await browser.newPage();
        const pageErrors = [];
        page.on("pageerror", error => pageErrors.push(String(error.message || error).slice(0, 200)));
        await page.setViewport(viewport);
        await page.setCookie({ name: "lang", value: lang, url: origin });
        const response = await page.goto(origin + "/auth/login", {
          waitUntil: "domcontentloaded",
          timeout: 15000
        });
        await page.waitForFunction(
          expectedMethods => {
            const google = !document.querySelector('[data-social-provider="google"]')?.hidden;
            const facebook = !document.querySelector('[data-social-provider="facebook"]')?.hidden;
            return google === expectedMethods.google && facebook === expectedMethods.facebook;
          },
          { timeout: 5000 },
          { google: expected.google, facebook: expected.facebook }
        );
        const result = await page.evaluate(() => ({
          lang: document.documentElement.lang,
          theme: document.documentElement.getAttribute("data-bs-theme"),
          overflow: document.body.scrollWidth - document.documentElement.clientWidth,
          google: !document.querySelector('[data-social-provider="google"]')?.hidden,
          facebook: !document.querySelector('[data-social-provider="facebook"]')?.hidden
        }));
        if (
          response?.status() !== 200 ||
          result.lang !== lang ||
          result.overflow > 1 ||
          pageErrors.length ||
          result.google !== expected.google ||
          result.facebook !== expected.facebook
        )
          throw Object.assign(new Error("Production browser login matrix failed"), {
            code: [viewportName, lang, response?.status(), result.overflow, pageErrors[0] || ""].join(":")
          });
        checks.push({
          viewport: viewportName,
          lang,
          theme: result.theme,
          google: result.google,
          facebook: result.facebook
        });
        await page.close();
      }
    }

    if (expected.captcha) {
      const page = await browser.newPage();
      const pageErrors = [];
      page.on("pageerror", error => pageErrors.push(String(error.message || error).slice(0, 200)));
      const response = await page.goto(origin + "/auth/register", {
        waitUntil: "domcontentloaded",
        timeout: 15000
      });
      if (expected.captchaProvider === "turnstile") {
        await page.waitForFunction(() => Boolean(window.turnstile?.render), { timeout: 12000 });
      } else if (expected.captchaProvider === "recaptcha_v2") {
        await page.waitForFunction(() => Boolean(window.grecaptcha?.render), { timeout: 12000 });
      } else {
        await page.waitForFunction(() => Boolean(window.grecaptcha?.execute), { timeout: 12000 });
      }
      if (response?.status() !== 200 || pageErrors.length)
        throw Object.assign(new Error("Production CAPTCHA browser load failed"), {
          code: pageErrors[0] || String(response?.status() || 0)
        });
      checks.push({ page: "register", captcha: expected.captchaProvider, loaded: true });
      await page.close();
    }
    return { origin, checks };
  } finally {
    await browser.close();
  }
}

const RUNNERS = {
  google_oauth: googleOauth,
  facebook_oauth: facebookOauth,
  recaptcha_v2: () => captcha("recaptcha_v2"),
  recaptcha_v3: () => captcha("recaptcha_v3"),
  turnstile: () => captcha("turnstile"),
  telegram_otp: telegramOtp,
  smtp,
  storage_s3: mediaStorage,
  backup_offsite: offsiteStorage,
  browser_public: publicBrowser
};

async function record(
  provider,
  status,
  details,
  { actor = null, source = "live", startedAt = new Date(), error = null, releaseOverride = null } = {}
) {
  if (!PROVIDERS.some(item => item.id === provider)) throw new AppError(400, "errors.validation");
  const rel = releaseOverride || release();
  const completedAt = new Date();
  return ProviderSmoke.create({
    provider,
    status,
    source,
    environment: process.env.NODE_ENV === "production" ? "production" : "test",
    coreVersion: rel.coreVersion || app.version,
    releaseSha: rel.releaseSha || "",
    durationMs: Math.max(0, completedAt.getTime() - new Date(startedAt).getTime()),
    details: details || {},
    error: error ? safeError(error) : null,
    actor,
    startedAt,
    completedAt
  });
}

async function run(provider, { actor = null, allowInactive = false } = {}) {
  const descriptor = PROVIDERS.find(item => item.id === provider);
  if (!descriptor || descriptor.external) throw new AppError(400, "errors.validation");
  const current = state()[provider];
  if (!current.configured) return record(provider, "not_configured", current.details, { actor });
  if (!current.enabled && !allowInactive) return record(provider, "inactive", current.details, { actor });
  const startedAt = new Date();
  try {
    const details = await RUNNERS[provider]();
    return await record(provider, "pass", { ...current.details, ...details }, { actor, startedAt });
  } catch (error) {
    await record(provider, "fail", current.details, { actor, startedAt, error });
    throw error;
  }
}

async function runRequired({ actor = null, progress = null } = {}) {
  const current = state();
  const required = PROVIDERS.filter(item => !item.external && current[item.id]?.enabled).map(item => item.id);
  const results = [];
  for (let index = 0; index < required.length; index++) {
    const provider = required[index];
    await progress?.(Math.round((index / Math.max(1, required.length)) * 90), "Smoke " + provider);
    try {
      const item = await run(provider, { actor });
      results.push({ provider, status: item.status, durationMs: item.durationMs });
    } catch (error) {
      const latest = await ProviderSmoke.findOne({ provider }).sort({ completedAt: -1 }).lean();
      results.push({
        provider,
        status: "fail",
        durationMs: latest?.durationMs || 0,
        error: safeError(error)
      });
    }
  }
  return {
    status: results.every(item => item.status === "pass") ? "pass" : "fail",
    results,
    release: release()
  };
}

async function recordBrowserCi({ status, releaseSha: sha, coreVersion = app.version, details = {} }, actor = null) {
  const currentSha = releaseSha();
  if (
    !["pass", "fail"].includes(status) ||
    !/^[a-f0-9]{40}$/.test(String(sha || "")) ||
    (currentSha && sha !== currentSha) ||
    coreVersion !== app.version
  )
    throw new AppError(400, "errors.validation");
  return record("browser_ci", status, details, {
    actor,
    source: "github-ci",
    releaseOverride: { coreVersion, releaseSha: sha }
  });
}

async function snapshot() {
  const current = state();
  const rel = release();
  const rows = await ProviderSmoke.aggregate([
    { $sort: { completedAt: -1 } },
    { $group: { _id: "$provider", item: { $first: "$$ROOT" } } }
  ]);
  const latest = new Map(rows.map(row => [row._id, row.item]));
  const now = Date.now();
  const providers = PROVIDERS.map(descriptor => {
    const configState = current[descriptor.id];
    const evidence = latest.get(descriptor.id) || null;
    const sameVersion = evidence?.coreVersion === rel.coreVersion;
    const sameRelease = !rel.releaseSha || evidence?.releaseSha === rel.releaseSha;
    const fresh = Boolean(
      evidence && sameVersion && sameRelease && now - new Date(evidence.completedAt).getTime() <= FRESH_MS
    );
    let status = "not_configured";
    if (configState.configured && !configState.enabled) status = "inactive";
    if (configState.enabled)
      status = evidence?.status === "pass" && fresh ? "pass" : evidence?.status === "fail" && fresh ? "fail" : "stale";
    return {
      ...descriptor,
      configured: configState.configured,
      enabled: configState.enabled,
      config: configState.details,
      status,
      fresh,
      evidence: evidence
        ? {
            status: evidence.status,
            source: evidence.source,
            coreVersion: evidence.coreVersion,
            releaseSha: evidence.releaseSha,
            durationMs: evidence.durationMs,
            details: evidence.details,
            error: evidence.error,
            completedAt: evidence.completedAt
          }
        : null
    };
  });
  const required = providers.filter(item => item.enabled);
  return {
    checkedAt: new Date().toISOString(),
    release: rel,
    freshnessHours: FRESH_MS / 3600000,
    ready: required.length > 0 && required.every(item => item.status === "pass"),
    required: required.map(item => item.id),
    providers
  };
}

module.exports = {
  FRESH_MS,
  PROVIDERS,
  release,
  state,
  run,
  runRequired,
  recordBrowserCi,
  snapshot,
  publicBrowser,
  safeError
};
