/**
 * Đa ngôn ngữ: nạp file locale, chuẩn hoá mã ngôn ngữ và dịch chuỗi có tham số.
 */
const fs = require("fs");
const path = require("path");
const logger = require("./logger");
const localeStore = require("./localeStore");

const SUPPORTED = Object.freeze(["vi", "en"]);
const BUILTINS = { vi: "Tiếng Việt", en: "English" };
const DEFAULT = "vi";
const FALLBACK = "en";
const dictionaries = Object.create(null);

function flattenKeys(value, prefix = "", output = new Set()) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return output;
  for (const [key, child] of Object.entries(value)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) flattenKeys(child, full, output);
    else output.add(full);
  }
  return output;
}

function loadDictionaries() {
  for (const lang of SUPPORTED) {
    const file = path.join(__dirname, "..", "locales", `${lang}.json`);
    dictionaries[lang] = JSON.parse(fs.readFileSync(file, "utf8"));
  }
  validateDictionaries();
}

function validateDictionaries() {
  const base = flattenKeys(dictionaries[DEFAULT]);
  for (const lang of SUPPORTED) {
    const keys = flattenKeys(dictionaries[lang]);
    const missing = [...base].filter(key => !keys.has(key));
    const extra = [...keys].filter(key => !base.has(key));
    if (missing.length || extra.length) {
      const details = [
        missing.length ? `missing: ${missing.join(", ")}` : "",
        extra.length ? `extra: ${extra.join(", ")}` : ""
      ]
        .filter(Boolean)
        .join("; ");
      throw new Error(`Locale ${lang} is inconsistent (${details})`);
    }
  }
}

function languages() {
  const records = new Map(
    Object.entries(BUILTINS).map(([code, name]) => [code, { code, name, messages: dictionaries[code] }])
  );
  for (const [key, value] of Object.entries(localeStore.read().languages).map(([code, value]) => [
    `language_${code}`,
    value
  ])) {
    if (!/^language_[a-z]{2}$/.test(key) || !value || typeof value !== "object") continue;
    const code = key.slice(9);
    if (value.deleted) records.delete(code);
    else records.set(code, { code, name: value.name, messages: value.messages, customMessages: value.customMessages });
  }
  return [...records.values()];
}

function normalize(value, fallback = DEFAULT) {
  if (typeof value !== "string") return fallback;
  const lang = value.trim().toLowerCase().split(/[-_]/)[0];
  return languages().some(item => item.code === lang) ? lang : fallback;
}

function dictionary(lang) {
  return languages().find(item => item.code === lang)?.messages || dictionaries[lang];
}

function customKeys() {
  const rows = localeStore.read().keys;
  return Array.isArray(rows) ? rows : [];
}

function bundle(lang, selectedKeys) {
  // Resolve the managed state once for the whole page, rather than stat/read it per key.
  const normalized = normalize(lang);
  const language = languages().find(item => item.code === normalized);
  const custom = new Map(customKeys().map(item => [item.key, item]));
  const keys = selectedKeys
    ? new Set(selectedKeys)
    : new Set([...flattenKeys(dictionaries[DEFAULT]), ...custom.keys()]);
  return Object.fromEntries(
    [...keys].map(key => {
      const definition = custom.get(key);
      const value = definition
        ? (language?.customMessages?.[key] ??
          definition.values[normalized] ??
          definition.values[DEFAULT] ??
          definition.values[FALLBACK] ??
          Object.values(definition.values)[0])
        : (getPath(language?.messages, key) ??
          getPath(dictionaries[normalized], key) ??
          getPath(dictionaries[DEFAULT], key) ??
          getPath(dictionaries[FALLBACK], key));
      return [key, value];
    })
  );
}

function getPath(object, key) {
  if (!object || !key) return undefined;
  return String(key)
    .split(".")
    .reduce((value, part) => value?.[part], object);
}

function interpolate(text, vars = {}) {
  return String(text).replace(/{{\s*([^}\s]+)\s*}}/g, (_, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : `{{${key}}}`
  );
}

function resolve(lang, key) {
  const normalized = normalize(lang);
  const custom = customKeys().find(item => item.key === key);
  if (custom) {
    const language = languages().find(item => item.code === normalized);
    return (
      language?.customMessages?.[key] ??
      custom.values[normalized] ??
      custom.values[DEFAULT] ??
      custom.values[FALLBACK] ??
      Object.values(custom.values)[0]
    );
  }
  return (
    getPath(dictionary(normalized), key) ??
    getPath(dictionaries[normalized], key) ??
    getPath(dictionaries[DEFAULT], key) ??
    getPath(dictionaries[FALLBACK], key)
  );
}

function has(lang, key) {
  return resolve(lang, key) !== undefined;
}

function translate(lang, key, vars = {}) {
  const value = resolve(lang, key);
  vars = { appName: String(globalThis.configs?.app_name || process.env.APP_NAME || "Application"), ...vars };
  if (value === undefined) {
    if (process.env.NODE_ENV !== "production") logger.warn("i18n.missing_key", { key, lang: normalize(lang) });
    return String(key);
  }
  return interpolate(value, vars);
}

function detect(req) {
  const selected = normalize(req.cookies?.lang, null);
  if (selected) return selected;
  const configured = normalize(globalThis.configs?.site_language, null);
  if (configured) return configured;
  const header = req.get?.("accept-language") || "";
  for (const part of header.split(",")) {
    const candidate = normalize(part.split(";")[0], null);
    if (candidate) return candidate;
  }
  return normalize(DEFAULT, languages()[0]?.code || DEFAULT);
}

function translator(lang) {
  // Capture one managed snapshot per render, without stat/read on each translated key.
  const available = languages();
  const normalized = typeof lang === "string" ? lang.toLowerCase().split(/[-_]/)[0] : DEFAULT;
  const language = available.find(item => item.code === normalized) || available.find(item => item.code === DEFAULT);
  const custom = new Map(customKeys().map(item => [item.key, item]));
  return (key, vars = {}) => {
    const definition = custom.get(key);
    const value = definition
      ? (language?.customMessages?.[key] ??
        definition.values[language?.code] ??
        definition.values[DEFAULT] ??
        definition.values[FALLBACK] ??
        Object.values(definition.values)[0])
      : (getPath(language?.messages, key) ??
        getPath(dictionaries[DEFAULT], key) ??
        getPath(dictionaries[FALLBACK], key));
    return interpolate(value === undefined ? key : value, {
      appName: String(globalThis.configs?.app_name || process.env.APP_NAME || "Application"),
      ...vars
    });
  };
}

loadDictionaries();
module.exports = {
  SUPPORTED,
  DEFAULT,
  FALLBACK,
  normalize,
  translate,
  translator,
  detect,
  has,
  validateDictionaries,
  languages,
  dictionary,
  bundle,
  flattenKeys,
  customKeys,
  baseDictionary: lang => dictionaries[lang]
};
