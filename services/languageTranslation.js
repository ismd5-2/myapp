const { settings, configure, usage, request, cached } = require("./translationProviders");
const { fingerprint, applyEntry, record } = require("./languagePublication");
const i18n = require("./i18n");
const store = require("./localeStore");
const queue = require("./jobQueue");
const AppError = require("./appError");
const JOB = "language.translate";
// A full catalog may exceed the interactive form size cap across multiple locales.
// Only commit already validated job results (at most 10 entries) and task metadata.
const editorPolicy = require("./adminEditorPolicy");
const commitBatch = callback => editorPolicy.stored(() => store.update(callback));
const modes = Object.freeze(["auto", "review", "manual"]);
const mode = row => (modes.includes(row?.translation?.mode) ? row.translation.mode : "review");
async function changeMode(code, input) {
  if (!modes.includes(input?.mode)) throw new AppError(400, "languages.invalid");
  const changed = store.update(state => {
    const language = i18n.languages(state).find(item => item.code === code);
    if (!language) throw new AppError(404, "errors.not_found");
    const row = (state.languages[code] ||= { code, name: language.name, messages: {} });
    if (
      input.generation !== (row.translationGeneration || "builtin") ||
      input.revision !== (row.translation?.revision || 0)
    )
      throw new AppError(409, "languages.key_conflict");
    if (mode(row) === input.mode) return false;
    row.translation = {
      mode: input.mode,
      modeVersion: (row.translation?.modeVersion || 0) + 1,
      revision: input.revision + 1
    };
    return true;
  });
  if (changed && input.mode !== "manual") await queueMissing(code);
  if (changed) notify(code);
  return status(code);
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
function entries(code, keys, state = store.read()) {
  const available = i18n.languages(state);
  if (!available.some(row => row.code === code)) return [];
  const language = state.languages[code] || {};
  const selected = keys ? new Set(keys) : null;
  const protectedKeys = new Set();
  if (mode(language) === "auto") {
    for (const draft of Object.values(state.drafts?.[code] || {}))
      for (const change of draft.changes) protectedKeys.add(change.key);
  }
  const rows = [];
  const add = (key, text, source, custom) => {
    if (!text?.trim() || protectedKeys.has(key) || (mode(language) === "auto" && language.inherit?.[key])) return;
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
function pause(code, paused, generation) {
  store.update(state => {
    const language = i18n.languages(state).find(item => item.code === code);
    if (!language) throw new AppError(404, "errors.not_found");
    const row = (state.languages[code] ||= { code, name: language.name, messages: {} });
    if (mode(row) === "manual" || (generation !== undefined && generation !== (row.translationGeneration || "builtin")))
      throw new AppError(409, "languages.key_conflict");
    row.translation ||= { mode: mode(row) };
    row.translation.manualPause = paused;
    row.translation.status = paused ? "paused" : "completed";
    row.translation.error = "";
    row.translation.retryAt = null;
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
    const language = i18n.managedLanguages(state).find(row => row.code === code);
    if (!language) throw new AppError(404, "errors.not_found");
    const row = (state.languages[code] ||= { code, name: language.name, messages: {} });
    row.glossary = terms;
  });
  notify(code);
}
function status(code) {
  const { keys, ...status } = store.read().languages[code]?.translation || {};
  return { ...status, mode: mode(store.read().languages[code]), missing: entries(code).length };
}
function notify(code) {
  require("./realtime").emitLocalPermission("languages.read", "admin:languages", { code });
}
function mark(payload, data) {
  const { code } = payload;
  commitBatch(state => {
    if (!current(state, payload) || state.languages[code]?.translation?.manualPause) return;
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
async function translate(text, source, target, signal, terms = []) {
  if (source === target) return text;
  const tokens = [];
  let masked = text.replace(/{{\s*([^}\s]+)\s*}}|<\/?[A-Za-z][^<>]*>|QITVAR\d+END/g, value => {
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
      if (/^QITVAR\d+END$/.test(word) || !dictionary.has(word)) return word;
      const token = "QITVAR" + tokens.length + "END";
      tokens.push({ token, value: dictionary.get(word) });
      return token;
    });
  }
  return cached(text, source, target, signal, terms, () =>
    request(masked, source, target, signal, translated => {
      if (/<\/?[A-Za-z][^<>]*>|{{|}}/.test(translated)) throw new Error("translation_variables_changed");
      const seen = new Set();
      translated = translated.replace(/QITVAR\d+END/g, token => {
        const index = Number(token.slice(6, -3));
        if (seen.has(token) || tokens[index]?.token !== token) throw new Error("translation_variables_changed");
        seen.add(token);
        return tokens[index].value;
      });
      if (seen.size !== tokens.length) throw new Error("translation_variables_changed");
      const { variables } = i18n;
      if (
        !translated.trim() ||
        translated.length > 10000 ||
        JSON.stringify(variables(text)) !== JSON.stringify(variables(translated))
      )
        throw new Error("translation_variables_changed");
      return translated;
    })
  );
}
function current(state, payload) {
  const language = state.languages[payload.code];
  return (
    !language?.deleted &&
    language?.enabled !== false &&
    (language?.translationGeneration || "builtin") === payload.generation &&
    (language?.translation?.modeVersion || 0) === (payload.modeVersion || 0) &&
    mode(language) !== "manual" &&
    mode(language) === (payload.mode || "review")
  );
}
async function enqueue(code, keys, options = {}) {
  const state = store.read();
  const language = state.languages[code];
  const selected = mode(language);
  if (selected === "manual" || language?.translation?.manualPause) return null;
  const rows = entries(code, keys, state);
  if (!rows.length) return null;
  const generation = language?.translationGeneration || "builtin";
  const payload = {
    code,
    ...(keys ? { keys } : {}),
    generation,
    mode: selected,
    modeVersion: language?.translation?.modeVersion || 0,
    review: selected === "review"
  };
  const job = await queue.enqueue(JOB, payload, {
    ...options,
    maxAttempts: 3,
    dedupeKey: options.delayMs ? undefined : JOB + ":" + code + ":" + fingerprint(JSON.stringify([payload, rows]))
  });
  if (
    current(store.read(), payload) &&
    !store.read().languages[code]?.translation?.manualPause &&
    !["succeeded", "completed", "failed", "cancelled"].includes(job.status)
  )
    mark(payload, { status: "queued", error: "", keys: keys || null, retryAt: null });
  return { id: String(job._id), code };
}
async function run(payload, context = {}) {
  const { code, keys } = payload;
  const obsolete = () => !current(store.read(), payload);
  if (!i18n.languages().some(item => item.code === code) || obsolete()) return { obsolete: true };
  const paused = () => store.read().languages[code]?.translation?.manualPause;
  if (paused()) return { paused: true };
  mark(payload, { status: "running", error: "", retryAt: null });
  const skipped = new Set(payload.skipped || []);
  const nextPayload = () => (skipped.size ? { ...payload, skipped: [...skipped] } : payload);
  try {
    // Commit a batch under one file lock. Re-read the sources and targets after
    // provider calls, so concurrent manual edits and regenerated locales win.
    const batch = [];
    // A malformed provider result must not starve the rest of the catalog.
    const remaining = () => entries(code, keys).filter(row => !skipped.has(row.key));
    let translated = 0;
    try {
      for (const row of remaining().slice(0, 10)) {
        context.assertLease?.();
        if (paused()) return { paused: true };
        if (obsolete()) return { obsolete: true };
        const settings = store.read().languages[code] || {};
        const sourceHash = fingerprint(row.text);
        const known = row.source === "vi" && (settings.glossary?.[sourceHash]?.value || settings.memory?.[sourceHash]);
        let value;
        try {
          value =
            known ||
            (await module.exports.translate(
              row.text,
              row.source,
              code,
              context.signal,
              row.source === "vi" ? Object.values(settings.glossary || {}) : []
            ));
          if (
            !value?.trim() ||
            value.length > 10000 ||
            i18n.variables(value).join(" ") !== i18n.variables(row.text).join(" ")
          )
            throw new Error("translation_variables_changed");
        } catch (error) {
          if (error.message !== "translation_variables_changed" || context.signal?.aborted) throw error;
          skipped.add(row.key);
          continue;
        }
        batch.push({ ...row, value, sourceHash, glossaryHash: fingerprint(JSON.stringify(settings.glossary || {})) });
      }
    } finally {
      if (batch.length && !context.signal?.aborted) {
        context.assertLease?.();
        commitBatch(state => {
          const language = state.languages[code];
          if (!language || language.deleted || !current(state, payload) || language.translation?.manualPause) return;
          const pending = new Map(
            entries(
              code,
              batch.map(row => row.key),
              state
            ).map(row => [row.key, row])
          );
          const history = [];
          const at = new Date().toISOString();
          const currentGlossary = fingerprint(JSON.stringify(language.glossary || {}));
          for (const { key, text, source, value, sourceHash, glossaryHash } of batch) {
            if (glossaryHash !== currentGlossary) continue;
            const row = pending.get(key);
            if (!row || row.text !== text || row.source !== source) continue;
            if (mode(language) === "auto") {
              history.push(
                applyEntry(
                  language,
                  {
                    key,
                    base: "",
                    value,
                    next: value,
                    source: text,
                    custom: row.custom,
                    code,
                    automatic: true,
                    suggestion: value
                  },
                  "system",
                  at
                )
              );
            } else (language.suggestions ||= {})[key] = { value, sourceHash };
            translated++;
          }
          record(language, history);
        });
      }
    }
    context.assertLease?.();
    if (obsolete()) return { obsolete: true };
    if (paused()) return { paused: true };
    if (remaining().length) {
      await queue.enqueue(JOB, nextPayload(), { delayMs: 1500, maxAttempts: 3 });
      mark(payload, { status: "queued", error: "" });
    } else if (skipped.size) mark(payload, { status: "failed", error: "variables" });
    else mark(payload, { status: "completed", error: "" });
    return { translated, missing: entries(code).length };
  } catch (error) {
    if (context.signal?.aborted) throw error;
    if (obsolete()) return { obsolete: true };
    if (paused()) return { paused: true };
    const delayMs = error.delayMs || 86400000;
    mark(payload, {
      status: error.quota ? "paused" : "failed",
      error: error.quota ? "quota" : "provider",
      retryAt: error.quota ? new Date(Date.now() + delayMs).toISOString() : null
    });
    if (error.quota) {
      await queue.enqueue(JOB, nextPayload(), { delayMs, maxAttempts: 3 });
      return { paused: true, missing: entries(code).length };
    }
    throw new Error("translation_provider_unavailable");
  }
}
async function queueMissing(code, keys) {
  try {
    return await enqueue(code, keys);
  } catch {
    const row = store.read().languages[code];
    mark(
      {
        code,
        mode: mode(row),
        modeVersion: row?.translation?.modeVersion,
        generation: row?.translationGeneration || "builtin"
      },
      { status: "failed", error: "queue" }
    );
    return null;
  }
}
async function reconcile() {
  const state = store.read();
  for (const { code } of i18n.languages(state)) {
    const row = state.languages[code];
    if (mode(row) !== "auto" || row.translation.manualPause) continue;
    try {
      await queueMissing(code);
    } catch {
      // A concurrent locale writer must not prevent the web service from starting.
      require("./logger").warn("language.reconcile_failed", { code });
    }
  }
}
function init() {
  queue.register(JOB, run);
}
async function retry(code, generation) {
  if (!i18n.languages().some(item => item.code === code)) throw new AppError(404, "errors.not_found");
  const row = store.read().languages[code];
  if (generation !== undefined && generation !== (row?.translationGeneration || "builtin"))
    throw new AppError(409, "languages.key_conflict");
  if (mode(row) === "manual") return null;
  if (row?.translation?.manualPause) pause(code, false, generation);
  return enqueue(code, undefined, {
    dedupeKey: undefined,
    delayMs: 1
  });
}
module.exports = {
  mode,
  modes,
  changeMode,
  reconcile,
  fingerprint,
  notify,
  pause,
  glossary,
  queueMissing,
  settings,
  configure,
  usage,
  entries,
  status,
  translate,
  enqueue,
  run,
  init,
  retry
};
