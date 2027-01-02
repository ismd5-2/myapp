"use strict";
const crypto = require("node:crypto");
const { Translator, AccessKey } = require("@translated/lara");
const config = require("./config");
const laraKeys = require("./laraKeys");
const transport = require("./egress/transport");
const laraUsage = require("./laraUsage");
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
    ...laraKeys.summary(),
    email: config.get("translation_mymemory_email", "")
  };
}
const cooldown = (provider, id) => cache.remember(LIMITS, digest([provider, id]), () => undefined);
async function usage() {
  const rows = await laraUsage.list(laraKeys.read(), id => cooldown("lara", id));
  return { rows, now: Date.now() };
}
async function configure(input = {}, tx) {
  if (
    !["auto", ...providers].includes(input?.provider) ||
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
  if (input.googleKey?.trim() || input.clearGoogleKey === true)
    rows.push({
      key: "translation_google_api_key",
      value: input.clearGoogleKey === true ? "" : input.googleKey.trim(),
      type: "string"
    });
  rows.push(...(await laraKeys.changes(input, tx)));
  await config.setMany(rows, tx);
  if (input.laraBudgets !== undefined) {
    const refs = (await laraKeys.configured(tx)).map(laraKeys.ref);
    await laraUsage.adjust(input.laraBudgets, refs, tx);
  }
  if (!tx) return settings();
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
  const deadline = AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])]);
  const agent = await transport.agent(
    new URL(url).hostname === "translation.googleapis.com" ? "google" : "mymemory",
    true,
    deadline
  );
  const response = agent
    ? await transport.fetchJSON(url, { ...options, signal: deadline }, agent)
    : await fetch(url, { ...options, signal: deadline, redirect: "error" });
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
async function google(text, source, target, signal, { id: key }) {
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
async function lara(text, source, target, signal, { id, secret }) {
  if (!id || !secret) throw new Error("translation_lara_key_required");
  const key = digest([id, secret]);
  const agent = await transport.agent(
    "lara",
    true,
    AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])])
  );
  let client;
  if (agent) {
    // The pinned Node SDK uses this instance agent for streaming translations.
    // Never share a routed client with direct calls or a different credential.
    client = new Translator(new AccessKey(id, secret), { connectionTimeoutMs: 15000, keepAlive: false });
    if (!(client.client?.agent instanceof require("node:https").Agent)) throw new AppError(503, "egress.unavailable");
    client.client.agent = agent;
  } else {
    if (laraClient?.key !== key)
      laraClient = { key, client: new Translator(new AccessKey(id, secret), { connectionTimeoutMs: 15000 }) };
    client = laraClient.client;
  }
  return laraUsage.track({ id }, text, signal, async () => {
    try {
      const result = await client.translate(text, source, target, { noTrace: true, timeoutInMillis: 15000 });
      return result.translation;
    } catch (error) {
      signal?.throwIfAborted();
      if (error?.i18nKey?.startsWith("egress.")) throw error;
      if (error.statusCode === 429) throw Object.assign(quota(60000), { reason: "rate" });
      if (
        error.statusCode === 402 ||
        /quota|usage.?limit|out.?of.?credits|insufficient.?credits/i.test(error.type || "")
      )
        throw Object.assign(quota(), { reason: "quota" });
      throw unavailable();
    }
  });
}
async function mymemory(text, source, target, signal, { id: email }) {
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
function accounts(provider) {
  if (provider === "lara") return laraKeys.read();
  return [{ id: config.get(provider === "google" ? "translation_google_api_key" : "translation_mymemory_email", "") }];
}

async function request(text, source, target, signal, restore) {
  const selected = config.get("translation_provider", "auto");
  const auto = selected === "auto";
  let retryAt = Infinity,
    last;
  for (const id of auto ? providers : [selected]) {
    signal?.throwIfAborted();
    if (!providers.includes(id)) throw unavailable();
    const keys = accounts(id);
    if (!auto && !keys.length) throw new Error("translation_lara_key_required");
    for (const key of keys) {
      if (auto && !key.id && id !== "mymemory") continue;
      const until = await cooldown(id, key.id);
      signal?.throwIfAborted();
      if (until > Date.now()) {
        retryAt = Math.min(retryAt, until);
        continue;
      }
      try {
        const result = await adapters[id](text, source, target, signal, key);
        signal?.throwIfAborted();
        if (typeof result !== "string" || !result.trim()) throw unavailable();
        return restore(result);
      } catch (error) {
        signal?.throwIfAborted();
        if (error?.i18nKey?.startsWith("egress.")) throw error;
        if (!error.quota) {
          if (!auto) throw error;
          last = error;
          break;
        }
        const next = error.retryAt || Date.now() + error.delayMs;
        cache.set(LIMITS, digest([id, key.id]), next, { ttlMs: Math.max(1, next - Date.now()) });
        retryAt = Math.min(retryAt, next);
      }
    }
  }
  if (retryAt !== Infinity) throw quota(Math.max(1000, retryAt - Date.now()));
  throw last || unavailable();
}

async function cached(text, source, target, signal, terms, produce) {
  signal?.throwIfAborted();
  const key = digest(["v1", config.get("translation_provider", "auto"), source, target, text, terms]);
  const value = await cache.remember(CACHE, key, produce, { ttlMs: 7 * DAY, maxEntries: 4000, distributed: true });
  signal?.throwIfAborted();
  return value;
}
module.exports = { settings, configure, usage, request, cached };
