/** Addon-scoped translations loaded only from the installed immutable package. */
const fs = require("node:fs/promises");
const path = require("node:path");
const cache = require("../cache");

const CACHE_NAMESPACE = "addon.i18n";
cache.configure(CACHE_NAMESPACE, { ttlMs: 0, maxEntries: 500 });

function flatten(value, prefix = "", output = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return output;
  for (const [key, child] of Object.entries(value)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) flatten(child, full, output);
    else output[full] = child;
  }
  return output;
}

function interpolate(text, vars = {}) {
  return String(text).replace(/{{\s*([^}\s]+)\s*}}/g, (_, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : `{{${key}}}`
  );
}

function locale(value, definition) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase()
    .split(/[-_]/)[0];
  return Object.hasOwn(definition.locales, normalized) ? normalized : definition.default;
}

async function dictionaries(doc) {
  const definition = doc.manifest?.i18n;
  if (!definition) return null;
  const cacheKey = `${doc._id}:${doc.digest}`;
  const cached = cache.get(CACHE_NAMESPACE, cacheKey);
  if (cached) return cached;

  const directory = require("./manager").directory(doc._id, doc.digest);
  const loaded = {};
  for (const [language, file] of Object.entries(definition.locales)) {
    loaded[language] = JSON.parse(await fs.readFile(path.join(directory, file), "utf8"));
  }
  cache.set(CACHE_NAMESPACE, cacheKey, loaded);
  return loaded;
}

async function bundle(doc, lang) {
  const definition = doc.manifest?.i18n;
  if (!definition) return {};
  const loaded = await dictionaries(doc);
  const selected = locale(lang, definition);
  return {
    ...flatten(loaded[definition.fallback] || {}),
    ...flatten(loaded[definition.default] || {}),
    ...flatten(loaded[selected] || {})
  };
}

async function translator(doc, lang) {
  const messages = await bundle(doc, lang);
  const shared = {
    appName: String(globalThis.configs?.app_name || process.env.APP_NAME || "Application"),
    addonName: String(doc.manifest?.name || doc._id)
  };
  return (key, vars = {}) =>
    Object.hasOwn(messages, key) ? interpolate(messages[key], { ...shared, ...vars }) : String(key);
}

async function translate(doc, lang, key, vars = {}) {
  return (await translator(doc, lang))(key, vars);
}

function clear(addonId = "") {
  if (!addonId) return cache.clear(CACHE_NAMESPACE);
  let removed = 0;
  for (const key of cache.keys(CACHE_NAMESPACE)) {
    if (!key.startsWith(addonId + ":")) continue;
    if (cache.remove(CACHE_NAMESPACE, key)) removed += 1;
  }
  return removed;
}

module.exports = { bundle, translator, translate, clear };
