const editorPolicy = require("./adminEditorPolicy");
/** Admin language edits persist atomically under locales/runtime. */
const { canonical } = require("./languageTags");
const config = require("./config");
const i18n = require("./i18n");
const AppError = require("./appError");
const localeStore = require("./localeStore");
const translation = require("./languageTranslation");
const crypto = require("node:crypto");

function flatten(value, prefix = "", result = {}) {
  for (const [key, child] of Object.entries(value || {})) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) flatten(child, full, result);
    else if (typeof child === "string") result[full] = child;
  }
  return result;
}
const { variables } = i18n;
function schema() {
  const vi = flatten(i18n.baseDictionary("vi"));
  const en = flatten(i18n.baseDictionary("en"));
  for (const item of i18n.customKeys()) {
    vi[item.key] = item.values.vi ?? Object.values(item.values)[0];
    en[item.key] = item.values.en ?? vi[item.key];
  }
  return {
    defaultLanguage: i18n.normalize(config.get("site_language", "vi")),
    translation: translation.settings(),
    keys: Object.keys(vi)
      .sort()
      .map(key => ({ key, vi: vi[key], en: en[key], variables: variables(vi[key]) })),
    languages: i18n.managedLanguages().map(item => ({
      code: item.code,
      name: item.name,
      enabled: item.enabled,
      translation: translation.status(item.code),
      values: {
        ...flatten(i18n.baseDictionary(item.code)),
        ...flatten(item.messages),
        ...Object.fromEntries(
          i18n
            .customKeys()
            .filter(key => key.values[item.code] !== undefined)
            .map(key => [key.key, key.values[item.code]])
        ),
        ...item.customMessages
      }
    }))
  };
}
function fromInputs(rows) {
  const allowed = i18n.flattenKeys(i18n.baseDictionary("vi"));
  if (!Array.isArray(rows) || rows.length > allowed.size) throw new AppError(400, "languages.invalid");
  const result = {};
  const seen = new Set();
  for (const item of rows) {
    if (
      !item ||
      !allowed.has(item.key) ||
      seen.has(item.key) ||
      typeof item.value !== "string" ||
      item.value.length > editorPolicy.cap(10000)
    )
      throw new AppError(400, "languages.invalid");
    seen.add(item.key);
    if (!item.value.trim()) continue; // Empty input deliberately uses the original fallback.
    const parts = item.key.split(".");
    let target = result;
    for (const part of parts.slice(0, -1)) target = target[part] ||= {};
    target[parts.at(-1)] = item.value;
  }
  return result;
}

function validate(input) {
  const code = canonical(input.code);
  const name = String(input.name || "").trim();
  if (!code || !name || name.length > editorPolicy.cap(80)) throw new AppError(400, "languages.invalid");
  if (input.translations !== undefined && input.messages !== undefined) throw new AppError(400, "languages.invalid");
  const customMessages = {};
  const custom = new Map(i18n.customKeys().map(item => [item.key, item]));
  let rows = input.translations;
  if (rows !== undefined) {
    if (!Array.isArray(rows) || rows.length > i18n.flattenKeys(i18n.baseDictionary("vi")).size + custom.size)
      throw new AppError(400, "languages.invalid");
    const seen = new Set();
    rows = rows.filter(row => {
      if (!row || seen.has(row.key)) throw new AppError(400, "languages.invalid");
      seen.add(row.key);
      const definition = custom.get(row.key);
      if (!definition) return true;
      if (typeof row.value !== "string" || row.value.length > editorPolicy.cap(10000))
        throw new AppError(400, "languages.invalid");
      if (row.value.trim()) {
        const reference = definition.values.vi ?? Object.values(definition.values)[0];
        if (JSON.stringify(variables(row.value)) !== JSON.stringify(variables(reference)))
          throw new AppError(400, "languages.variables", {
            key: row.key,
            variables: variables(reference)
              .map(name => "{{" + name + "}}")
              .join(", ")
          });
        customMessages[row.key] = row.value;
      }
      return false;
    });
  }
  const messages = rows === undefined ? input.messages : fromInputs(rows);
  if (
    !messages ||
    typeof messages !== "object" ||
    Array.isArray(messages) ||
    Buffer.byteLength(JSON.stringify({ messages, customMessages })) > editorPolicy.cap(256 * 1024)
  )
    throw new AppError(400, "languages.invalid");
  const allowed = i18n.flattenKeys(i18n.baseDictionary("vi"));
  const visit = (value, prefix = "") => {
    for (const [key, child] of Object.entries(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) throw new AppError(400, "languages.invalid");
      const full = prefix ? `${prefix}.${key}` : key;
      if (child && typeof child === "object" && !Array.isArray(child)) visit(child, full);
      else if (typeof child !== "string" || child.length > editorPolicy.cap(10000) || !allowed.has(full))
        throw new AppError(400, "languages.invalid");
    }
  };
  visit(messages);
  const base = flatten(i18n.baseDictionary("vi"));
  for (const [key, value] of Object.entries(flatten(messages))) {
    if (JSON.stringify(variables(value)) !== JSON.stringify(variables(base[key])))
      throw new AppError(400, "languages.variables", {
        key,
        variables: variables(base[key])
          .map(name => "{{" + name + "}}")
          .join(", ")
      });
  }
  return { code, name, messages, customMessages };
}

async function save(input, creating = false) {
  if (input.autoTranslate !== undefined && typeof input.autoTranslate !== "boolean")
    throw new AppError(400, "languages.invalid");
  const mode =
    input.translationMode === undefined ? (input.autoTranslate === false ? "manual" : "review") : input.translationMode;
  if (!translation.modes.includes(mode) || (!creating && input.translationMode !== undefined))
    throw new AppError(400, "languages.invalid");
  const saved = localeStore.update(state => {
    const item = validate(input);
    const exists = i18n.managedLanguages(state).find(row => row.code === item.code);
    if (creating && exists) throw new AppError(409, "languages.exists");
    if (!creating && !exists) throw new AppError(404, "errors.not_found");
    if (input.translations === undefined) item.customMessages = exists?.customMessages || {};
    const previous = state.languages[item.code];
    if (
      !creating &&
      input.translationRevision !== undefined &&
      input.translationRevision !== (previous?.translation?.revision || 0)
    )
      throw new AppError(409, "languages.key_conflict");
    state.languages[item.code] = {
      ...(!creating ? previous : null),
      ...item,
      translation: creating
        ? { mode }
        : { ...previous?.translation, revision: (previous?.translation?.revision || 0) + 1 },
      translationGeneration: creating ? crypto.randomUUID() : previous?.translationGeneration || "builtin"
    };
    return item;
  });
  if (creating && mode !== "manual") await translation.queueMissing(saved.code);
  return saved;
}

function removable(state, code) {
  const item = i18n.managedLanguages(state).find(row => row.code === code);
  if (!item) throw new AppError(404, "errors.not_found");
  const current = i18n.normalize(config.get("site_language", "vi"), undefined, state);
  if (item.enabled && (code === current || i18n.languages(state).length <= 1))
    throw new AppError(409, "languages.default_protected");
  return item;
}

function setEnabled(code, input) {
  if (typeof input?.enabled !== "boolean") throw new AppError(400, "languages.invalid");
  return localeStore.update(state => {
    const item = removable(state, code);
    const row = (state.languages[code] ||= { code, name: item.name, messages: {} });
    if (input.generation !== (row.translationGeneration || "builtin") || item.enabled === input.enabled)
      throw new AppError(409, "languages.key_conflict");
    row.enabled = input.enabled;
    // Invalidate jobs already queued or in flight, even across a quick off/on cycle.
    // A visibility change does not invalidate drafts or offline translation files.
    if (!row.enabled) {
      const { revision = 0, modeVersion = 0, manualPause } = row.translation || {};
      row.translation = {
        mode: translation.mode(row),
        revision,
        modeVersion: modeVersion + 1,
        ...(manualPause ? { manualPause, status: "paused" } : {})
      };
    }
    return { code, enabled: row.enabled };
  });
}

async function remove(code) {
  return localeStore.update(state => {
    removable(state, code);
    state.languages[code] = { deleted: true };
    if (state.drafts) delete state.drafts[code];
  });
}
async function addKey(input) {
  if (input.autoTranslate !== undefined && typeof input.autoTranslate !== "boolean")
    throw new AppError(400, "languages.invalid");
  const saved = localeStore.update(state => {
    const key = typeof input?.key === "string" ? input.key.trim() : "";
    if (
      !/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)*$/.test(key) ||
      key.length > editorPolicy.cap(160) ||
      key.split(".").some(part => ["__proto__", "prototype", "constructor"].includes(part))
    )
      throw new AppError(400, "languages.invalid_key");
    const existing = i18n.customKeys();
    if (i18n.flattenKeys(i18n.baseDictionary("vi")).has(key) || existing.some(item => item.key === key))
      throw new AppError(409, "languages.key_exists");
    const codes = new Set(i18n.managedLanguages(state).map(item => item.code));
    if (
      !Array.isArray(input.translations) ||
      input.translations.length !== codes.size ||
      existing.length >= editorPolicy.cap(1000)
    )
      throw new AppError(400, "languages.invalid");
    const values = {};
    for (const row of input.translations) {
      if (
        !row ||
        !codes.delete(row.code) ||
        typeof row.value !== "string" ||
        row.value.length > editorPolicy.cap(10000)
      )
        throw new AppError(400, "languages.invalid");
      if (row.value.trim()) values[row.code] = row.value;
    }
    const reference = values.vi ?? Object.values(values)[0];
    if (!reference) throw new AppError(400, "languages.empty_key");
    for (const value of Object.values(values))
      if (JSON.stringify(variables(value)) !== JSON.stringify(variables(reference)))
        throw new AppError(400, "languages.variables", {
          key,
          variables: variables(reference)
            .map(name => "{{" + name + "}}")
            .join(", ")
        });
    const item = { key, values, sourceLanguage: values.vi ? "vi" : Object.keys(values)[0] };
    const next = [...existing, item];
    if (Buffer.byteLength(JSON.stringify(next)) > editorPolicy.cap(256 * 1024))
      throw new AppError(400, "languages.invalid");
    state.keys = next;
    return item;
  });
  for (const { code } of i18n.languages()) {
    const mode = translation.mode(localeStore.read().languages[code]);
    if (mode === "auto" || (mode === "review" && input.autoTranslate !== false))
      await translation.queueMissing(code, [saved.key]);
  }
  return saved;
}
module.exports = { flatten, validate, save, setEnabled, remove, schema, fromInputs, addKey };
