"use strict";
const crypto = require("node:crypto");
const { parse } = require("csv-parse/sync");
const store = require("./localeStore");
const i18n = require("./i18n");
const languages = require("./languages");
const translation = require("./languageTranslation");
const publication = require("./languagePublication");
const config = require("./config");
const countries = require("./languageCountries.json");
const AppError = require("./appError");
const invalid = () => new AppError(400, "languages.invalid");
const conflict = () => new AppError(409, "languages.key_conflict");
const base = Object.fromEntries(i18n.SUPPORTED.map(code => [code, languages.flatten(i18n.baseDictionary(code))]));
const sourceKeys = Object.keys(base.vi).sort();
const pageSize = 25;
const group = key => (key.includes(".") ? key.split(".")[0] : "common");
// Deletion affects every locale. A change to the same key anywhere invalidates the confirmation.
function keyVersion(state, definition) {
  const values = Object.entries(state.languages).map(([code, row]) => [
    code,
    row.customMessages?.[definition.key],
    row.suggestions?.[definition.key]
  ]);
  return publication.fingerprint(JSON.stringify([definition, values]));
}
function context(state, code) {
  const language = i18n.managedLanguages(state).find(item => item.code === code);
  if (!language) throw new AppError(404, "errors.not_found");
  const row = state.languages[code] || {};
  const custom = new Map(state.keys.map(item => [item.key, item]));
  const keys = custom.size ? [...sourceKeys, ...custom.keys()].sort() : sourceKeys;
  const overrides = languages.flatten(row.messages);
  const fallback = key => custom.get(key)?.values[code] ?? base[code]?.[key] ?? "";
  const value = key =>
    custom.has(key) ? (row.customMessages?.[key] ?? fallback(key)) : (overrides[key] ?? fallback(key));
  const source = key => {
    const item = custom.get(key);
    const from = item?.sourceLanguage || (item && !item.values.vi ? Object.keys(item.values)[0] : "vi");
    return item
      ? (state.languages[from]?.customMessages?.[key] ?? item.values[from])
      : (viOverrides[key] ?? base.vi[key]);
  };
  const viOverrides = code === "vi" ? overrides : languages.flatten(state.languages.vi?.messages);
  const resetValue = i18n.fallbackReader(code, state);
  function describe(key) {
    const def = custom.get(key);
    const vi = def ? (def.values.vi ?? Object.values(def.values)[0]) : base.vi[key];
    const en = def ? (def.values.en ?? vi) : base.en[key];
    const text = value(key);
    const suggestion = row.suggestions?.[key];
    const meta = row.origins?.[key];
    const stamp = suggestion?.sourceHash || meta?.sourceHash;
    const stale = !!stamp && stamp !== translation.fingerprint(source(key));
    const variables = i18n.variables(vi);
    const invalid = !!text && i18n.variables(text).join(" ") !== variables.join(" ");
    return {
      key,
      vi,
      en,
      variables,
      value: text,
      invalid,
      stale,
      source: source(key),
      origin: meta?.type || (!text ? "missing" : Object.hasOwn(overrides, key) || def ? "manual" : "base"),
      suggestion: !stale ? suggestion?.value : undefined
    };
  }
  return {
    row,
    name: language.name,
    code,
    keys,
    custom,
    value,
    resetValue,
    source,
    describe,
    revision: row.translation?.revision || 0,
    generation: row.translationGeneration || "builtin"
  };
}
function metrics(ctx) {
  let missing = 0;
  for (const key of ctx.keys) if (!ctx.value(key).trim()) missing++;
  const review = Object.keys(ctx.row.suggestions || {}).filter(
    key => !ctx.value(key).trim() && !ctx.describe(key).stale
  ).length;
  const { keys, ...status } = ctx.row.translation || {};
  return { ...status, mode: translation.mode(ctx.row), revision: ctx.revision, missing, review };
}
function summary(includeCountries = false) {
  const state = store.read();
  const keys = [...sourceKeys, ...state.keys.map(row => row.key)];
  return {
    ...(includeCountries ? { countries } : {}),
    total: keys.length,
    modules: [...new Set(keys.map(group))].sort(),
    defaultLanguage: i18n.normalize(config.get("site_language", "vi")),
    translation: translation.settings(),
    languages: i18n.managedLanguages(state).map(({ code, name, enabled }) => {
      const ctx = context(state, code);
      return { code, name, enabled, generation: ctx.generation, translation: metrics(ctx) };
    })
  };
}
function search(ctx, query = {}) {
  const term = String(query.q || "")
    .trim()
    .toLowerCase();
  const filter = query.filter || "all";
  if (term.length > 500) throw invalid();
  return ctx.keys.filter(key => {
    if (query.module && query.module !== group(key)) return false;
    if (filter === "missing" && (ctx.value(key).trim() || (ctx.row.suggestions?.[key] && !ctx.describe(key).stale)))
      return false;
    if (filter === "review" && (!ctx.row.suggestions?.[key] || ctx.value(key).trim() || ctx.describe(key).stale))
      return false;
    if (filter === "stale" && !(ctx.row.origins?.[key] || ctx.row.suggestions?.[key])) return false;
    if (filter === "custom" && !ctx.custom.has(key)) return false;
    if (!term && ["all", "missing", "review", "custom"].includes(filter)) return true;
    const row = ctx.describe(key);
    if (
      (filter === "invalid" && !row.invalid) ||
      (filter === "stale" && !row.stale) ||
      (["manual", "machine", "base"].includes(filter) && row.origin !== filter)
    )
      return false;
    return (
      !term ||
      [row.key, row.vi, row.en, row.value, row.source, row.suggestion || ""].some(text =>
        text.toLowerCase().includes(term)
      )
    );
  });
}
function page(code, query = {}) {
  const state = store.read();
  const ctx = context(state, code);
  const result = search(ctx, query);
  const number = Math.max(0, Math.min(Math.floor(Number(query.page) || 0), Math.ceil(result.length / pageSize) - 1));
  const rows = result.slice(number * pageSize, (number + 1) * pageSize).map(ctx.describe);
  for (const row of rows) {
    const definition = ctx.custom.get(row.key);
    if (definition) row.keyVersion = keyVersion(state, definition);
  }
  return { rows, total: result.length, page: number, pageSize, revision: ctx.revision, generation: ctx.generation };
}
function missing(code, query) {
  return search(context(store.read(), code), { ...query, filter: "missing" }).slice(0, 500);
}
function removeKey(key, version) {
  store.update(state => {
    const definition = state.keys.find(item => item.key === key);
    if (!definition || Object.hasOwn(base.vi, key)) throw new AppError(400, "languages.custom_only");
    if (version !== keyVersion(state, definition)) throw conflict();
    for (const drafts of Object.values(state.drafts || {}))
      if (Object.values(drafts).some(draft => draft.changes.some(change => change.key === key)))
        throw new AppError(409, "languages.key_in_draft");
    state.keys = state.keys.filter(item => item.key !== key);
    for (const { code, name } of i18n.managedLanguages(state)) {
      const row = (state.languages[code] ||= { code, name, messages: {} });
      for (const field of ["customMessages", "suggestions", "origins", "inherit"])
        if (row[field]) delete row[field][key];
      if (row.history) row.history = row.history.filter(item => item.key !== key);
      const translation = (row.translation ||= {});
      if (translation.keys) translation.keys = translation.keys.filter(item => item !== key);
      translation.revision = (translation.revision || 0) + 1;
    }
  });
  translation.notify("");
}

// Resolve the selection inside the draft write lock. Never accept translation text from a bulk action.
function reviewChanges(ctx, review) {
  if (!review || !Number.isSafeInteger(review.count) || review.count < 1) throw invalid();
  const { keys, q, module } = review;
  let selected;
  if (review.all === true) {
    if (keys !== undefined || typeof q !== "string" || typeof module !== "string") throw invalid();
    selected = search(ctx, { filter: "review", q, module });
  } else {
    if (!Array.isArray(keys) || keys.length > ctx.keys.length || new Set(keys).size !== keys.length) throw invalid();
    selected = keys;
  }
  if (selected.length !== review.count) throw conflict();
  const allowed = new Set(ctx.keys);
  return selected.map(key => {
    if (!allowed.has(key)) throw invalid();
    const row = ctx.describe(key);
    if (!row.suggestion || row.value.trim()) throw conflict();
    return { key, base: row.value, original: row.source, value: row.suggestion, suggestion: row.suggestion };
  });
}
function preview(ctx, input) {
  if (
    !input ||
    input.generation !== ctx.generation ||
    !Number.isInteger(input.revision) ||
    input.revision < 0 ||
    input.revision > ctx.revision
  )
    throw conflict();
  const { changes } = input;
  if (!Array.isArray(changes) || changes.length > ctx.keys.length) throw invalid();
  const name = typeof input.name === "string" ? input.name.trim() : ctx.name;
  if (!name) throw invalid();
  if (name !== ctx.name && input.baseName !== ctx.name) throw conflict();
  if (name === ctx.name && !changes.length) throw invalid();
  languages.validate({ code: ctx.code, name, translations: changes });
  const rows = changes.map(({ key, base: before, value, suggestion, original }) => {
    if (before !== ctx.value(key)) throw conflict();
    const current = ctx.describe(key);
    if (original !== undefined && original !== current.source) throw conflict();
    if (suggestion !== undefined && (!current.suggestion || current.suggestion !== suggestion)) throw conflict();
    return {
      ...current,
      base: before,
      value: value.trim() ? value : "",
      next: value.trim() ? value : ctx.resetValue(key)
    };
  });
  return { name, changes: rows };
}
function draft(code, actor) {
  const state = store.read();
  const ctx = context(state, code);
  const saved = state.drafts?.[code]?.[actor];
  if (!saved) return null;
  return {
    ...saved,
    changes: saved.changes.map(change => {
      const info = ctx.describe(change.key);
      return {
        ...info,
        ...change,
        source: change.original,
        currentSource: info.source,
        current: info.value,
        next: change.value || ctx.resetValue(change.key)
      };
    })
  };
}
function saveDraft(code, actor, input) {
  return store.update(state => {
    const ctx = context(state, code);
    const drafts = ((state.drafts ||= {})[code] ||= {});
    if ((drafts[actor]?.id || "") !== input?.draftId) throw conflict();
    if (input.discard === true) {
      delete drafts[actor];
      return null;
    }
    if (input.review !== undefined) {
      if (input.draftId || input.revision !== ctx.revision) throw conflict();
      if (input.changes !== undefined || input.name !== undefined) throw invalid();
      input = { ...input, changes: reviewChanges(ctx, input.review) };
    }
    const checked = preview(ctx, input);
    const id = crypto.randomUUID();
    drafts[actor] = {
      id,
      name: checked.name,
      baseName: ctx.name,
      generation: ctx.generation,
      revision: ctx.revision,
      changes: checked.changes.map(({ key, base, value, source, suggestion }) => ({
        key,
        base,
        value,
        original: source,
        ...(value === suggestion ? { suggestion } : {})
      }))
    };
    return { id, changes: checked.changes, name: checked.name };
  });
}
function publish(code, actor, input) {
  const result = store.update(state => {
    const ctx = context(state, code);
    const saved = state.drafts?.[code]?.[actor];
    if (!saved || typeof input?.id !== "string" || saved.id !== input.id) throw conflict();
    const { changes, name } = preview(ctx, saved);
    const row = (state.languages[code] ||= {
      code,
      name: ctx.name,
      messages: {},
      translationGeneration: ctx.generation
    });
    const at = new Date().toISOString();
    const history = changes.map(entry =>
      publication.applyEntry(row, { ...entry, code, custom: ctx.custom.has(entry.key) }, actor, at)
    );
    if (row.memory) for (const hash of Object.keys(row.memory).slice(0, -1000)) delete row.memory[hash];
    if (row.name !== name) history.push({ before: row.name, after: name, at, actor });
    row.name = name;
    publication.record(row, history);
    delete state.drafts[code][actor];
    return { code, name, revision: row.translation.revision, count: changes.length };
  });
  translation.notify(code);
  return result;
}
function history(code) {
  const ctx = context(store.read(), code);
  return (ctx.row.history || []).map(item => ({
    ...item,
    current: item.key ? ctx.value(item.key) : ctx.name,
    entry: item.key ? ctx.describe(item.key) : undefined
  }));
}
function copy(code, from) {
  const state = store.read();
  const ctx = code === "-" ? null : context(state, code);
  const original = context(state, from);
  return original.keys.flatMap(key => {
    const base = ctx?.value(key) || "";
    const value = original.value(key);
    return value === base ? [] : [{ ...(ctx || original).describe(key), base, value }];
  });
}
function exportRows(code, format) {
  const ctx = context(store.read(), code);
  const rows = ctx.keys.map(key => ({ key, value: ctx.value(key) }));
  if (format === "json") return JSON.stringify({ code, revision: ctx.revision, translations: rows }, null, 2);
  if (format !== "csv") throw invalid();
  const cell = s =>
    '"' +
    String(s)
      .replace(/^[=+\-@\t\r']/, "'$&")
      .replaceAll('"', '""') +
    '"';
  return (
    "\uFEFFkey,language,revision,translation\r\n" +
    rows.map(({ key, value }) => [key, code, ctx.revision, value].map(cell).join(",")).join("\r\n")
  );
}
function importRows(code, input) {
  const ctx = context(store.read(), code);
  if (input?.revision !== ctx.revision) throw conflict();
  let translations;
  try {
    if (typeof input.content !== "string") throw invalid();
    if (input.format === "csv") {
      const [head, ...rows] = parse(input.content, { bom: true, skip_empty_lines: true });
      if (head.join(",") !== "key,language,revision,translation") throw invalid();
      translations = rows.map(([key, tag, revision, value]) => {
        if (tag !== code || revision !== String(ctx.revision)) throw conflict();
        return { key, value: value.replace(/^'(?=[=+\-@\t\r'])/, "") };
      });
    } else if (input.format === "json") {
      const doc = JSON.parse(input.content);
      if (doc.code !== code || doc.revision !== ctx.revision) throw conflict();
      translations = doc.translations;
    } else throw invalid();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw invalid();
  }
  if (!Array.isArray(translations) || !translations.length) throw invalid();
  const allowed = new Set(ctx.keys);
  if (translations.some(item => !item || !allowed.has(item.key) || typeof item.value !== "string")) throw invalid();
  const changed = translations.filter(item => ctx.value(item.key) !== item.value);
  if (new Set(translations.map(item => item?.key)).size !== translations.length) throw invalid();
  languages.validate({ code, name: ctx.name, translations: changed });
  return changed.map(({ key, value }) => ({ ...ctx.describe(key), base: ctx.value(key), value }));
}
module.exports = {
  copy,
  summary,
  page,
  missing,
  removeKey,
  draft,
  saveDraft,
  publish,
  history,
  exportRows,
  importRows,
  context
};
