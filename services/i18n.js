/**
 * Đa ngôn ngữ: nạp file locale, chuẩn hoá mã ngôn ngữ và dịch chuỗi có tham số.
 */
const i18next = require("i18next");
const tags = require("./languageTags");
const loadDictionary = require("../locales");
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
  for (const lang of SUPPORTED) dictionaries[lang] = loadDictionary(lang);
  validateDictionaries();
}

function validateDictionaries() {
  const base = flattenKeys(dictionaries[DEFAULT]);
  for (const lang of SUPPORTED) {
    const keys = flattenKeys(dictionaries[lang]);
    const missing = [...base].filter(key => !keys.has(key));
    const extra = [...keys].filter(key => !base.has(key));
    const invalid = [...base].filter(
      key =>
        variables(getPath(dictionaries[DEFAULT], key)).join(" ") !==
        variables(getPath(dictionaries[lang], key)).join(" ")
    );
    if (missing.length || extra.length || invalid.length) {
      const details = [
        invalid.length ? "variables: " + invalid.join(", ") : "",
        missing.length ? `missing: ${missing.join(", ")}` : "",
        extra.length ? `extra: ${extra.join(", ")}` : ""
      ]
        .filter(Boolean)
        .join("; ");
      throw new Error(`Locale ${lang} is inconsistent (${details})`);
    }
  }
}

function variables(text) {
  return [...new Set(Array.from(String(text).matchAll(/{{\s*([^}\s]+)\s*}}/g), m => m[1]))].sort();
}

// The editor must keep disabled catalogs addressable, including built-ins.
function managedLanguages(state = localeStore.read()) {
  const records = new Map(
    Object.entries(BUILTINS).map(([code, name]) => [code, { code, name, enabled: true, messages: dictionaries[code] }])
  );
  for (const [code, row] of Object.entries(state.languages)) {
    if (!row || tags.canonical(code) !== code) continue;
    if (row.deleted) records.delete(code);
    else
      records.set(code, {
        code,
        name: row.name,
        enabled: row.enabled !== false,
        messages: row.messages,
        customMessages: row.customMessages
      });
  }
  return [...records.values()];
}

function languages(state = localeStore.read()) {
  return managedLanguages(state).filter(item => item.enabled);
}

function normalize(value, fallback, state = localeStore.read()) {
  const active = languages(state).map(row => row.code);
  const alternate =
    fallback !== undefined ? fallback : tags.match(globalThis.configs?.site_language, active, active[0] || DEFAULT);
  return tags.match(value, active, alternate);
}

function dictionary(lang) {
  return languages().find(item => item.code === lang)?.messages || dictionaries[lang];
}
function customKeys() {
  return localeStore.read().keys;
}

function getPath(object, key) {
  return String(key)
    .split(".")
    .reduce(
      (node, part) => (node && typeof node === "object" && Object.hasOwn(node, part) ? node[part] : undefined),
      object
    );
}

// The immutable source dictionaries are shared. Managed overrides stay in the
// request snapshot, never in a global mutable i18next language or resource store.
const resources = {};
const engines = new Map();
function engine(code) {
  if (!engines.has(code)) {
    const instance = i18next.createInstance();
    instance.init({
      lng: code,
      fallbackLng: [DEFAULT, FALLBACK],
      resources,
      initAsync: false,
      keySeparator: false,
      nsSeparator: false,
      ignoreJSONStructure: false,
      showSupportNotice: false
    });
    engines.set(code, instance);
  }
  return engines.get(code);
}
function namespace(key) {
  return key.includes(".") ? key.slice(0, key.indexOf(".")) : "common";
}
function snapshot(lang, state = localeStore.read(), skipCurrent = false) {
  const code = skipCurrent ? lang : normalize(lang, undefined, state);
  const instance = engine(code);
  const definitions = new Map(state.keys.map(item => [item.key, item]));
  // Prefer enabled parents and source languages. Keep the immutable source as a
  // last resort when a custom site has switched off both built-in languages.
  const layers = [];
  for (const tag of instance.languages) {
    const row = state.languages[tag];
    if (skipCurrent && tag === code) layers.push([tag, undefined]);
    else if (row?.enabled !== false && !row?.deleted) layers.push([tag, row]);
  }
  if (!layers.some(([tag]) => SUPPORTED.includes(tag))) layers.push([DEFAULT, undefined]);
  function value(key) {
    const definition = definitions.get(key);
    for (const [tag, override] of layers) {
      if (definition) {
        const text = override?.customMessages?.[key] ?? definition.values[tag];
        if (typeof text === "string" && text.trim()) return text;
      } else {
        const text = getPath(override?.messages, key);
        if (typeof text === "string" && text.trim()) return text;
        const label = pluralLabels.get(key);
        if (label) {
          const previous = getPath(override?.messages, label);
          if (
            typeof previous === "string" &&
            previous.trim() &&
            previous !== instance.getResource(tag, namespace(label), label)
          )
            return previous;
        }
        const base = instance.getResource(tag, namespace(key), key);
        if (typeof base === "string") return base;
      }
    }
    if (definition) return Object.values(definition.values)[0];
  }
  return { code, value, definitions };
}
function bundle(lang, selectedKeys) {
  const { value, definitions } = snapshot(lang);
  const keys = new Set(selectedKeys || [...baseKeys, ...definitions.keys()]);
  for (const key of keys) if (plurals.has(key)) for (const form of plurals.get(key)) keys.add(form);
  return Object.fromEntries([...keys].map(key => [key, value(key)]));
}
function has(lang, key) {
  return typeof key === "string" && snapshot(lang).value(key) !== undefined;
}
function translator(lang) {
  const { code, value } = snapshot(lang);
  const appName = String(globalThis.configs?.app_name || process.env.APP_NAME || "ISMD5");
  return (key, vars = {}) => {
    key = String(key);
    let text;
    if (plurals.has(key) && Number.isFinite(vars?.count)) {
      const category = new Intl.PluralRules(code).select(vars.count);
      text = value(key + "_" + category) ?? value(key + "_other");
    }
    text ??= value(key);
    if (text === undefined) return key;
    const data = { appName, ...vars };
    return text.replace(/{{\s*([^}\s]+)\s*}}/g, (_, name) =>
      Object.hasOwn(data, name) ? String(data[name]) : "{{" + name + "}}"
    );
  };
}
function translate(lang, key, vars) {
  const result = translator(lang)(key, vars);
  if (result === key && process.env.NODE_ENV !== "production" && !has(lang, key))
    logger.warn("i18n.missing_key", { key, lang: normalize(lang) });
  return result;
}

function detect(req) {
  const selected = normalize(req.cookies?.lang, null);
  if (selected) return selected;
  const configured = normalize(globalThis.configs?.site_language, null);
  if (configured) return configured;
  const header = req.get?.("accept-language") || "";
  const choices = header
    .split(",")
    .slice(0, 32)
    .map(part => {
      const [tag, quality = "1"] = part.split(/;\s*q=/i);
      return { tag, q: Number(quality) };
    })
    .filter(({ q }) => q > 0 && q <= 1)
    .sort((a, b) => b.q - a.q);
  for (const { tag } of choices) {
    const candidate = normalize(tag, null);
    if (candidate) return candidate;
  }
  return normalize(DEFAULT, languages()[0]?.code || DEFAULT);
}

loadDictionaries();
const baseKeys = flattenKeys(dictionaries[DEFAULT]);
const plurals = new Map();
for (const code of SUPPORTED) {
  const groups = (resources[code] = Object.create(null));
  for (const key of baseKeys) {
    (groups[namespace(key)] ||= Object.create(null))[key] = getPath(dictionaries[code], key);
    if (code === DEFAULT && key.endsWith("_other") && baseKeys.has(key.slice(0, -6))) {
      const base = key.slice(0, -6);
      plurals.set(
        base,
        ["zero", "one", "two", "few", "many", "other"].map(form => base + "_" + form).filter(k => baseKeys.has(k))
      );
    }
  }
}
// Preserve existing managed count labels until the editor supplies a
// category-specific translation for the same locale.
const pluralLabels = new Map();
for (const [label, forms] of plurals) for (const form of forms) pluralLabels.set(form, label);

module.exports = {
  variables,
  direction: lang => {
    const code = normalize(lang);
    return engine(code).dir(code);
  },
  SUPPORTED,
  DEFAULT,
  FALLBACK,
  normalize,
  translate,
  translator,
  detect,
  has,
  validateDictionaries,
  managedLanguages,
  languages,
  dictionary,
  bundle,
  flattenKeys,
  customKeys,
  fallbackReader: (code, state) => snapshot(code, state, true).value,
  baseDictionary: lang => dictionaries[lang]
};
