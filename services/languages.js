/** Languages persist in the existing Config collection and reuse its refreshed cache. */
const config = require("./config");
const i18n = require("./i18n");
const AppError = require("./appError");

function flatten(value, prefix = "", result = {}) {
  for (const [key, child] of Object.entries(value || {})) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) flatten(child, full, result);
    else if (typeof child === "string") result[full] = child;
  }
  return result;
}
function variables(value) {
  return [...new Set([...String(value).matchAll(/{{\s*([^}\s]+)\s*}}/g)].map(match => match[1]))].sort();
}
function schema() {
  const vi = flatten(i18n.baseDictionary("vi"));
  const en = flatten(i18n.baseDictionary("en"));
  return {
    defaultLanguage: i18n.normalize(config.get("site_language", "vi")),
    keys: Object.keys(vi)
      .sort()
      .map(key => ({ key, vi: vi[key], en: en[key], variables: variables(vi[key]) })),
    languages: i18n.languages().map(item => ({ code: item.code, name: item.name, values: flatten(item.messages) }))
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
      item.value.length > 10000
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
  const code = String(input.code || "")
    .trim()
    .toLowerCase();
  const name = String(input.name || "").trim();
  if (!/^[a-z]{2}$/.test(code) || !name || name.length > 80) throw new AppError(400, "languages.invalid");
  if (input.translations !== undefined && input.messages !== undefined) throw new AppError(400, "languages.invalid");
  const messages = input.translations === undefined ? input.messages : fromInputs(input.translations);
  if (
    !messages ||
    typeof messages !== "object" ||
    Array.isArray(messages) ||
    Buffer.byteLength(JSON.stringify(messages)) > 256 * 1024
  )
    throw new AppError(400, "languages.invalid");
  const allowed = i18n.flattenKeys(i18n.baseDictionary("vi"));
  const visit = (value, prefix = "") => {
    for (const [key, child] of Object.entries(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) throw new AppError(400, "languages.invalid");
      const full = prefix ? `${prefix}.${key}` : key;
      if (child && typeof child === "object" && !Array.isArray(child)) visit(child, full);
      else if (typeof child !== "string" || child.length > 10000 || !allowed.has(full))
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
  return { code, name, messages };
}

async function save(input, creating = false) {
  const item = validate(input);
  const exists = i18n.languages().some(row => row.code === item.code);
  if (creating && exists) throw new AppError(409, "languages.exists");
  if (!creating && !exists) throw new AppError(404, "errors.not_found");
  await config.set(`language_${item.code}`, item, "object", "Managed language");
  return item;
}

async function remove(code) {
  const list = i18n.languages();
  if (!list.some(item => item.code === code)) throw new AppError(404, "errors.not_found");
  const current = i18n.normalize(config.get("site_language", "vi"));
  if (list.length <= 1 || code === current) throw new AppError(409, "languages.default_protected");
  await config.set(`language_${code}`, { deleted: true }, "object", "Deleted language");
}
module.exports = { validate, save, remove, schema, fromInputs };
