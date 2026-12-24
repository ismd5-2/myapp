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
const builtins = Object.fromEntries(i18n.SUPPORTED.map(code => [code, flatten(i18n.baseDictionary(code))]));
const fingerprint = text => crypto.createHash("sha256").update(text).digest("base64url");
function entries(code, keys, state = store.read()) {
  const available = i18n.languages(state);
  if (!available.some(row => row.code === code)) return [];
  const language = state.languages[code] || {};
  const selected = keys ? new Set(keys) : null;
  const rows = [];
  const add = (key, text, source, custom) => {
    if (!language.suggestions?.[key] || language.suggestions[key].sourceHash !== fingerprint(text))
      rows.push({ key, text, source, custom });
  };
  const get = (obj, key) => key.split(".").reduce((v, k) => v?.[k], obj);
  for (const key of selected || Object.keys(builtins.vi)) {
    if (!Object.hasOwn(builtins.vi, key) || builtins[code]?.[key] || get(language.messages, key)?.trim()) continue;
    add(key, get(state.languages.vi?.messages, key) || builtins.vi[key], "vi", false);
  }
  for (const item of state.keys) {
    if (selected && !selected.has(item.key)) continue;
    if ((language.customMessages?.[item.key] ?? item.values[code])?.trim()) continue;
    const source = item.sourceLanguage || (item.values.vi ? "vi" : Object.keys(item.values)[0]);
    add(item.key, state.languages[source]?.customMessages?.[item.key] ?? item.values[source], source, true);
  }
  return rows;
}
function pause(code, paused) {
  store.update(state => {
    if (!i18n.languages(state).some(item => item.code === code)) throw new AppError(404, "errors.not_found");
    const row = state.languages[code];
    if (!row?.translation) throw new AppError(409, "languages.key_conflict");
    row.translation.manualPause = paused;
    row.translation.status = paused ? "paused" : "completed";
  });
  notify(code);
}
function glossary(code, items) {
  if (!Array.isArray(items) || items.length > 500) throw new AppError(400, "languages.invalid");
  const terms = {};
  for (const term of items) {
    if (
      !term ||
      typeof term.source !== "string" ||
      typeof term.value !== "string" ||
      !term.source.trim() ||
      !term.value.trim() ||
      term.source.length > 300 ||
      term.value.length > 300 ||
      /[{}\r\n]/.test(term.source + term.value)
    )
      throw new AppError(400, "languages.invalid");
    terms[fingerprint(term.source.trim())] = { source: term.source.trim(), value: term.value.trim() };
  }
  store.update(state => {
    const language = i18n.languages(state).find(row => row.code === code);
    if (!language) throw new AppError(404, "errors.not_found");
    const row = (state.languages[code] ||= { code, name: language.name, messages: {} });
    row.glossary = terms;
  });
  notify(code);
}
function status(code) {
  const { keys, ...status } = store.read().languages[code]?.translation || {};
  return { ...status, missing: entries(code).length };
}
function notify(code) {
  require("./realtime").emitLocalPermission("languages.read", "admin:languages", { code });
}
function mark(code, data) {
  store.update(state => {
    if (!i18n.languages(state).some(item => item.code === code)) return;
    state.languages[code] ||= {
      code,
      name: i18n.languages().find(item => item.code === code).name,
      messages: {},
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
async function translate(text, source, target, signal, terms = []) {
  if (source === target) return text;
  const tokens = [];
  let masked = text.replace(/{{\s*([^}\s]+)\s*}}/g, value => {
    const token = "QITVAR" + tokens.length + "END";
    tokens.push({ token, value });
    return token;
  });
  if (terms.length) {
    const dictionary = new Map(terms.map(term => [term.source, term.value]));
    const escaped = [...dictionary.keys()]
      .sort((a, b) => b.length - a.length)
      .map(term => term.replace(/[.*+?^$\{\}()|[\]\\]/g, "\\$&"));
    const pattern = new RegExp(
      "QITVAR[0-9]+END|(?<![\\p{L}\\p{N}])(?:" + escaped.join("|") + ")(?![\\p{L}\\p{N}])",
      "gu"
    );
    masked = masked.replace(pattern, word => {
      if (!dictionary.has(word)) return word;
      const token = "QITVAR" + tokens.length + "END";
      tokens.push({ token, value: dictionary.get(word) });
      return token;
    });
  }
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
    for (const char of masked.match(/QITVAR\d+END|[\s\S]/gu) || []) {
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
    if (translated.split(token).length !== 2) throw new Error("translation_variables_changed");
    translated = translated.split(token).join(value);
  }
  const { variables } = i18n;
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
  if (!rows.length || store.read().languages[code]?.translation?.manualPause) return null;
  const language = i18n.languages().find(item => item.code === code);
  const generation = store.read().languages[code]?.translationGeneration || "builtin";
  const job = await queue.enqueue(
    JOB,
    { code, keys, generation, review: true },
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
  mark(code, { status: "queued", error: "", keys: keys || null, manualPause: false });
  return { id: String(job._id), code: language.code };
}
async function run(payload, context = {}) {
  const { code, keys, generation } = payload;
  const currentGeneration = () => {
    const language = store.read().languages[code];
    return language?.deleted ? null : language?.translationGeneration || "builtin";
  };
  if (!i18n.languages().some(item => item.code === code) || currentGeneration() !== generation)
    return { obsolete: true };
  const paused = () => store.read().languages[code]?.translation?.manualPause;
  if (paused()) return { paused: true };
  mark(code, { status: "running", error: "" });
  try {
    // Commit a batch under one file lock. Re-read the sources and targets after
    // provider calls, so concurrent manual edits and regenerated locales win.
    const batch = [];
    let translated = 0;
    try {
      for (const row of entries(code, keys).slice(0, 10)) {
        context.assertLease?.();
        if (paused()) return { paused: true };
        if (currentGeneration() !== generation) return { obsolete: true };
        const settings = store.read().languages[code] || {};
        const sourceHash = fingerprint(row.text);
        const known = row.source === "vi" && (settings.glossary?.[sourceHash]?.value || settings.memory?.[sourceHash]);
        const value =
          known ||
          (await module.exports.translate(
            row.text,
            row.source,
            code,
            context.signal,
            row.source === "vi" ? Object.values(settings.glossary || {}) : []
          ));
        if (i18n.variables(value).join(" ") !== i18n.variables(row.text).join(" "))
          throw new Error("translation_variables_changed");
        batch.push({ ...row, value, sourceHash });
      }
    } finally {
      if (batch.length && !context.signal?.aborted) {
        context.assertLease?.();
        store.update(state => {
          const language = state.languages[code];
          if (
            !language ||
            language.deleted ||
            (language.translationGeneration || "builtin") !== generation ||
            language.translation?.manualPause
          )
            return;
          const pending = new Map(
            entries(
              code,
              batch.map(row => row.key),
              state
            ).map(row => [row.key, row])
          );
          for (const { key, text, source, value, sourceHash } of batch) {
            const row = pending.get(key);
            if (!row || row.text !== text || row.source !== source) continue;
            (language.suggestions ||= {})[key] = { value, sourceHash };
            translated++;
          }
        });
      }
    }
    context.assertLease?.();
    if (currentGeneration() !== generation) return { obsolete: true };
    if (paused()) return { paused: true };
    if (entries(code, keys).length) {
      await queue.enqueue(JOB, payload, { delayMs: 1500, maxAttempts: 3 });
      mark(code, { status: "queued", error: "" });
    } else mark(code, { status: "completed", error: "" });
    return { translated, missing: entries(code).length };
  } catch (error) {
    if (context.signal?.aborted) throw error;
    if (currentGeneration() !== generation) return { obsolete: true };
    if (paused()) return { paused: true };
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
  const current = store.read().languages[code]?.translation;
  if (current?.manualPause) pause(code, false);
  return enqueue(code, current?.manualPause ? current.keys || undefined : undefined, {
    dedupeKey: undefined,
    delayMs: 1
  });
}
module.exports = {
  fingerprint,
  notify,
  pause,
  glossary,
  queueMissing,
  settings,
  configure,
  entries,
  status,
  translate,
  enqueue,
  run,
  init,
  retry
};
