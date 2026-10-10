const crypto = require("node:crypto");
const config = require("./config");
const i18n = require("./i18n");
const store = require("./localeStore");
const queue = require("./jobQueue");
const AppError = require("./appError");
const JOB = "language.translate";
function settings() {
  return {
    provider: config.get("translation_provider", "auto"),
    hasGoogleKey: !!config.get("translation_google_api_key", ""),
    email: config.get("translation_mymemory_email", "")
  };
}
async function configure(input = {}) {
  if (
    !["auto", "google", "mymemory"].includes(input.provider) ||
    (input.googleKey !== undefined && (typeof input.googleKey !== "string" || input.googleKey.length > 500)) ||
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
      value: input.clearGoogleKey ? "" : input.googleKey.trim(),
      type: "string"
    });
  await config.setMany(rows);
  return settings();
}
function flatten(value, prefix = "", result = {}) {
  for (const [key, child] of Object.entries(value || {})) {
    const full = prefix ? prefix + "." + key : key;
    if (typeof child === "string") result[full] = child;
    else if (child && typeof child === "object" && !Array.isArray(child)) flatten(child, full, result);
  }
  return result;
}
function entries(code, keys) {
  const language = i18n.languages().find(item => item.code === code);
  if (!language) return [];
  const builtin = { ...flatten(i18n.baseDictionary(code)), ...flatten(language.messages) };
  const custom = i18n.customKeys();
  const base = flatten(i18n.baseDictionary("vi"));
  const reference = i18n.bundle("vi");
  const references = new Map([["vi", reference]]);
  const installed = new Set(i18n.languages().map(item => item.code));
  const rows = Object.entries(base)
    .filter(([key]) => !builtin[key]?.trim())
    .map(([key, text]) => ({ key, text: reference[key] ?? text, source: "vi", custom: false }));
  for (const item of custom) {
    if ((language.customMessages?.[item.key] ?? item.values[code])?.trim()) continue;
    const source = item.sourceLanguage || (item.values.vi ? "vi" : Object.keys(item.values)[0]);
    if (installed.has(source) && !references.has(source)) references.set(source, i18n.bundle(source));
    rows.push({
      key: item.key,
      text: references.get(source)?.[item.key] ?? item.values[source],
      source,
      custom: true
    });
  }
  return keys ? rows.filter(row => keys.includes(row.key)) : rows;
}
function status(code) {
  return { ...store.read().languages[code]?.translation, missing: entries(code).length };
}
function notify(code) {
  require("./realtime").emitLocalPermission("languages.read", "admin:languages", { code });
}
function mark(code, data) {
  store.update(state => {
    if (!i18n.languages().some(item => item.code === code)) return;
    state.languages[code] ||= {
      code,
      name: i18n.languages().find(item => item.code === code).name,
      messages: i18n.baseDictionary(code) || {},
      customMessages: {}
    };
    state.languages[code].translation = {
      ...state.languages[code].translation,
      ...data,
      updatedAt: new Date().toISOString()
    };
  });
  notify(code);
}
function decode(text) {
  return text.replace(
    /&(amp|lt|gt|quot|apos|#39|#x27);/g,
    (_, item) => ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", "#x27": "'" })[item]
  );
}
function quotaError() {
  return Object.assign(new Error("translation_quota"), { quota: true });
}
async function http(url, options, signal) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])])
  });
  if (response.status === 429) throw quotaError();
  if (!response.ok) throw new Error("translation_provider_unavailable");
  return response.json();
}
async function translate(text, source, target, signal) {
  if (source === target) return text;
  const tokens = [];
  const masked = text.replace(/{{\s*([^}\s]+)\s*}}/g, value => {
    const token = "QITVAR" + tokens.length + "END";
    tokens.push({ token, value });
    return token;
  });
  const selected = settings();
  const key = config.get("translation_google_api_key", "");
  let translated;
  if (selected.provider !== "mymemory" && key) {
    try {
      const data = await http(
        "https://translation.googleapis.com/language/translate/v2",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key },
          body: JSON.stringify({ q: masked, source, target, format: "text" })
        },
        signal
      );
      translated = decode(data.data?.translations?.[0]?.translatedText || "");
    } catch (error) {
      if (selected.provider === "google" || signal?.aborted) throw error;
    }
  } else if (selected.provider === "google") throw new Error("translation_google_key_required");
  if (!translated) {
    // MyMemory limits q to 500 UTF-8 bytes; split by code points, preserving whitespace.
    const parts = [];
    let part = "";
    for (const char of masked.match(/QITVAR\d+END|[\s\S]/g) || []) {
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
      if (selected.email) url.searchParams.set("de", selected.email);
      const data = await http(url, {}, signal);
      if (
        data.quotaFinished ||
        Number(data.responseStatus) === 429 ||
        /MYMEMORY WARNING|USED ALL AVAILABLE FREE/i.test(data.responseDetails || "")
      )
        throw quotaError();
      if (Number(data.responseStatus) !== 200 || !data.responseData?.translatedText)
        throw new Error("translation_provider_unavailable");
      output.push(decode(data.responseData.translatedText));
    }
    translated = output.join("");
  }
  for (const { token, value } of tokens) {
    if (!translated.includes(token)) throw new Error("translation_variables_changed");
    translated = translated.split(token).join(value);
  }
  const variables = value => [...new Set([...value.matchAll(/{{\s*([^}\s]+)\s*}}/g)].map(match => match[1]))].sort();
  if (
    !translated.trim() ||
    translated.length > 10000 ||
    JSON.stringify(variables(text)) !== JSON.stringify(variables(translated))
  )
    throw new Error("translation_variables_changed");
  return translated;
}
async function enqueue(code, keys, options = {}) {
  const rows = entries(code, keys);
  if (!rows.length) return null;
  const language = i18n.languages().find(item => item.code === code);
  const generation = store.read().languages[code]?.translationGeneration || "builtin";
  const job = await queue.enqueue(
    JOB,
    { code, keys, generation },
    {
      ...options,
      maxAttempts: 3,
      dedupeKey: options.delayMs
        ? undefined
        : JOB +
          ":" +
          code +
          ":" +
          generation +
          ":" +
          crypto.createHash("sha256").update(JSON.stringify(rows)).digest("hex")
    }
  );
  mark(code, { status: "queued", error: "" });
  return { id: String(job._id), code: language.code };
}
async function run(payload, context = {}) {
  const { code, keys, generation } = payload;
  const currentGeneration = () => store.read().languages[code]?.translationGeneration || "builtin";
  if (!i18n.languages().some(item => item.code === code) || currentGeneration() !== generation)
    return { obsolete: true };
  mark(code, { status: "running", error: "" });
  try {
    let translated = 0;
    for (const row of entries(code, keys).slice(0, 10)) {
      context.assertLease?.();
      const value = await module.exports.translate(row.text, row.source, code, context.signal);
      context.assertLease?.();
      store.update(state => {
        if (currentGeneration() !== generation) return;
        const pending = entries(code, [row.key])[0];
        if (!pending || pending.text !== row.text || pending.source !== row.source) return;
        const language = (state.languages[code] ||= {
          code,
          name: i18n.languages().find(item => item.code === code).name,
          messages: {},
          customMessages: {}
        });
        if (row.custom) (language.customMessages ||= {})[row.key] = value;
        else {
          let target = (language.messages ||= {});
          const parts = row.key.split(".");
          for (const part of parts.slice(0, -1)) target = target[part] ||= {};
          target[parts.at(-1)] = value;
        }
        language.translation = { ...language.translation, revision: (language.translation?.revision || 0) + 1 };
        translated++;
      });
    }
    context.assertLease?.();
    if (currentGeneration() !== generation) return { obsolete: true };
    if (entries(code, keys).length) {
      await queue.enqueue(JOB, payload, { delayMs: 1500, maxAttempts: 3 });
      mark(code, { status: "queued", error: "" });
    } else mark(code, { status: "completed", error: "" });
    return { translated, missing: entries(code).length };
  } catch (error) {
    if (context.signal?.aborted) throw error;
    mark(code, { status: error.quota ? "paused" : "failed", error: error.quota ? "quota" : "provider" });
    if (error.quota) {
      await queue.enqueue(JOB, payload, { delayMs: 24 * 60 * 60 * 1000, maxAttempts: 3 });
      return { paused: true, missing: entries(code).length };
    }
    throw new Error("translation_provider_unavailable");
  }
}
async function queueMissing(code, keys) {
  try {
    return await enqueue(code, keys);
  } catch {
    mark(code, { status: "failed", error: "queue" });
    return null;
  }
}
function init() {
  queue.register(JOB, run);
}
async function retry(code) {
  if (!i18n.languages().some(item => item.code === code)) throw new AppError(404, "errors.not_found");
  return enqueue(code, undefined, { dedupeKey: undefined, delayMs: 1 });
}
module.exports = { queueMissing, settings, configure, entries, status, translate, enqueue, run, init, retry };
