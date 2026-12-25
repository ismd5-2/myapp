"use strict";
const crypto = require("node:crypto");
const { Translator, AccessKey } = require("@translated/lara");
const config = require("./config");
const cache = require("./cache");
const AppError = require("./appError");
const DAY = 86400000;
const CACHE = "languages.translations";
const LIMITS = "languages.quotas";
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const unavailable = () => new Error("translation_provider_unavailable");
const quota = (delayMs = DAY) => Object.assign(new Error("translation_quota"), { quota: true, delayMs });
const providers = ["google", "lara", "mymemory"];
function settings() {
  return {
    provider: config.get("translation_provider", "auto"),
    hasGoogleKey: !!config.get("translation_google_api_key", ""),
    hasLaraKey: !!(config.get("translation_lara_api_key", "") && config.get("translation_lara_secret", "")),
    email: config.get("translation_mymemory_email", "")
  };
}
async function configure(input = {}) {
  if (
    !["auto", ...providers].includes(input.provider) ||
    [input.googleKey, input.laraId, input.laraSecret].some(
      v => v !== undefined && (typeof v !== "string" || v.length > 500 || /[\r\n]/.test(v))
    ) ||
    !!input.laraId?.trim() !== !!input.laraSecret?.trim() ||
    typeof input.email !== "string" ||
    input.email.length > 200 ||
    (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email))
  )
    throw new AppError(400, "languages.invalid");
  const rows = [
    { key: "translation_provider", value: input.provider, type: "string" },
    { key: "translation_mymemory_email", value: input.email.trim(), type: "string" }
  ];
  for (const [key, value, clear] of [
    ["translation_google_api_key", input.googleKey, input.clearGoogleKey],
    ["translation_lara_api_key", input.laraId, input.clearLaraKey],
    ["translation_lara_secret", input.laraSecret, input.clearLaraKey]
  ]) {
    if (value?.trim() || clear === true) rows.push({ key, value: clear === true ? "" : value.trim(), type: "string" });
  }
  await config.setMany(rows);
  return settings();
}

function decode(text) {
  return text.replace(
    /&(amp|lt|gt|quot|apos|#39|#x27);/g,
    (_, item) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", "#x27": "'" })[item]
  );
}
function retryDelay(header, fallback) {
  if (!header) return fallback;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) ? Math.min(DAY, Math.max(1000, ms)) : fallback;
}
async function http(url, options, signal) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])])
  });
  let data;
  try {
    data = await response.json();
  } catch {
    /* Quota responses may be empty or plain text. */
  }
  const details = [data?.error?.message, data?.error?.errors?.[0]?.reason].join(" ");
  if (response.status === 429 || (response.status === 403 && /quota|(?:daily|rate)\s*limit/i.test(details)))
    throw quota(retryDelay(response.headers?.get("retry-after"), /rate\s*limit/i.test(details) ? 60000 : DAY));
  if (!response.ok || !data) throw unavailable();
  return data;
}
async function google(text, source, target, signal) {
  const key = config.get("translation_google_api_key", "");
  if (!key) throw new Error("translation_google_key_required");
  const data = await http(
    "https://translation.googleapis.com/language/translate/v2",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key },
      body: JSON.stringify({ q: text, source, target, format: "text" })
    },
    signal
  );
  return decode(data.data?.translations?.[0]?.translatedText || "");
}
let laraClient;
async function lara(text, source, target, signal) {
  const id = config.get("translation_lara_api_key", "");
  const secret = config.get("translation_lara_secret", "");
  if (!id || !secret) throw new Error("translation_lara_key_required");
  const key = digest([id, secret]);
  if (laraClient?.key !== key)
    laraClient = { key, client: new Translator(new AccessKey(id, secret), { connectionTimeoutMs: 15000 }) };
  try {
    const result = await laraClient.client.translate(text, source, target, { noTrace: true, timeoutInMillis: 15000 });
    signal?.throwIfAborted();
    return result.translation;
  } catch (error) {
    signal?.throwIfAborted();
    if (
      error.statusCode === 429 ||
      error.statusCode === 402 ||
      /quota|usage.?limit|out.?of.?credits/i.test(error.type || "")
    )
      throw quota(error.statusCode === 429 ? 60000 : DAY);
    throw unavailable();
  }
}
async function mymemory(text, source, target, signal) {
  const email = config.get("translation_mymemory_email", "");
  const parts = [];
  let part = "";
  for (const char of text.match(/QITVAR\d+END|[\s\S]/gu) || []) {
    if (Buffer.byteLength(part + char) > 450) {
      parts.push(part);
      part = "";
    }
    part += char;
  }
  if (part) parts.push(part);
  const output = [];
  for (const value of parts) {
    const url = new URL("https://api.mymemory.translated.net/get");
    url.searchParams.set("q", value);
    url.searchParams.set("langpair", source + "|" + target);
    if (email) url.searchParams.set("de", email);
    const data = await http(url, {}, signal);
    const result = data.responseData?.translatedText;
    if (
      data.quotaFinished ||
      Number(data.responseStatus) === 429 ||
      /MYMEMORY WARNING|USED ALL AVAILABLE FREE/i.test([data.responseDetails, result].join(" "))
    )
      throw quota();
    if (Number(data.responseStatus) !== 200 || !result) throw unavailable();
    output.push(decode(result));
  }
  return output.join("");
}
const adapters = { google, lara, mymemory };
async function request(text, source, target, signal, restore) {
  const selected = settings();
  const auto = selected.provider === "auto";
  const order = auto
    ? providers.filter(id => id === "mymemory" || (id === "google" ? selected.hasGoogleKey : selected.hasLaraKey))
    : [selected.provider];
  let retryAt = Infinity,
    last;
  for (const id of order) {
    signal?.throwIfAborted();
    if (!providers.includes(id)) throw unavailable();
    const account = digest([
      id,
      id === "google"
        ? config.get("translation_google_api_key", "")
        : id === "lara"
          ? config.get("translation_lara_api_key", "")
          : selected.email
    ]);
    const until = await cache.remember(LIMITS, account, () => undefined);
    if (until > Date.now()) {
      retryAt = Math.min(retryAt, until);
      continue;
    }
    try {
      const result = await adapters[id](text, source, target, signal);
      signal?.throwIfAborted();
      if (typeof result !== "string" || !result.trim()) throw unavailable();
      return restore(result);
    } catch (error) {
      signal?.throwIfAborted();
      if (error.quota) {
        const next = Date.now() + error.delayMs;
        cache.set(LIMITS, account, next, { ttlMs: error.delayMs });
        retryAt = Math.min(retryAt, next);
      } else last = error;
    }
  }
  if (retryAt !== Infinity) throw quota(Math.max(1000, retryAt - Date.now()));
  throw last || unavailable();
}

async function cached(text, source, target, signal, terms, produce) {
  signal?.throwIfAborted();
  const key = digest(["v1", settings().provider, source, target, text, terms]);
  const value = await cache.remember(CACHE, key, produce, { ttlMs: 7 * DAY, maxEntries: 4000, distributed: true });
  signal?.throwIfAborted();
  return value;
}
module.exports = { settings, configure, request, cached };
