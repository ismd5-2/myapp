/**
 * Đa ngôn ngữ: nạp file locale, chuẩn hoá mã ngôn ngữ và dịch chuỗi có tham số.
 */
const fs = require("fs");
const path = require("path");
const logger = require("./logger");

const SUPPORTED = Object.freeze(["vi", "en"]);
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

function normalize(value, fallback = DEFAULT) {
  if (typeof value !== "string") return fallback;
  const lang = value.trim().toLowerCase().split(/[-_]/)[0];
  return SUPPORTED.includes(lang) ? lang : fallback;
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
  return (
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
  if (req.cookies?.lang) return normalize(req.cookies.lang);
  const configured = normalize(globalThis.configs?.site_language, null);
  if (configured) return configured;
  const header = req.get?.("accept-language") || "";
  for (const part of header.split(",")) {
    const candidate = normalize(part.split(";")[0], null);
    if (candidate) return candidate;
  }
  return DEFAULT;
}

function translator(lang) {
  return (key, vars) => translate(lang, key, vars);
}

loadDictionaries();
module.exports = { SUPPORTED, DEFAULT, FALLBACK, normalize, translate, translator, detect, has, validateDictionaries };
