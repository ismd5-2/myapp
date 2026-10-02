/** Languages persist in the existing Config collection and reuse its refreshed cache. */
const config = require("./config");
const i18n = require("./i18n");
const AppError = require("./appError");

function validate(input) {
  const code = String(input.code || "")
    .trim()
    .toLowerCase();
  const name = String(input.name || "").trim();
  if (!/^[a-z]{2}$/.test(code) || !name || name.length > 80) throw new AppError(400, "languages.invalid");
  const messages = input.messages;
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
module.exports = { validate, save, remove };
