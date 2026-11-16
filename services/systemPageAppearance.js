/** Presentation-only settings for protected forms; never executable layout code. */
const AppError = require("./appError");
const KEYS = ["login", "register", "forgot", "reset", "verify", "captcha", "maintenance"];
const templates = {
  "auth/login": "login",
  "auth/regsiter": "register",
  "auth/password-reset": "forgot",
  "emails/verify": "verify",
  "auth/native-captcha": "captcha",
  "error/maintenance": "maintenance"
};
function defaults() {
  return Object.fromEntries(
    KEYS.map(key => [
      key,
      {
        enabled: false,
        accent: "#1b84ff",
        layout: "split",
        title: { vi: "", en: "" },
        description: { vi: "", en: "" },
        content: { vi: "", en: "" }
      }
    ])
  );
}
function normalize(input, cleanHtml) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(key => !KEYS.includes(key))
  )
    throw new AppError(400, "layout.invalid");
  const result = defaults();
  for (const [key, item] of Object.entries(input)) {
    if (
      !item ||
      typeof item.enabled !== "boolean" ||
      !/^#[a-f0-9]{6}$/i.test(item.accent) ||
      !["split", "center"].includes(item.layout)
    )
      throw new AppError(400, "layout.invalid");
    const value = { enabled: item.enabled, accent: item.accent, layout: item.layout };
    for (const field of ["title", "description", "content"]) {
      value[field] = {};
      for (const lang of ["vi", "en"]) {
        const text = item[field]?.[lang];
        if (typeof text !== "string" || (field !== "content" && text.length > 1000))
          throw new AppError(400, "layout.invalid");
        value[field][lang] = field === "content" ? cleanHtml(text) : text;
      }
    }
    result[key] = value;
  }
  return result;
}
async function presentation(name, data) {
  const key = name === "auth/password-reset" && data.mode === "reset" ? "reset" : templates[name];
  if (!key) return data;
  let item;
  try {
    const project = data.systemPagePreview || (await require("./siteLayout").publicProject());
    item = project.systemPages?.[key];
  } catch {
    // An unavailable layout store must never block login or maintenance.
  }
  const cleanHtml = require("./siteLayout").cleanHtml;
  let safe = defaults()[key];
  try {
    if (item) safe = normalize({ [key]: item }, cleanHtml)[key];
  } catch {
    /* Keep the built-in form available. */
  }
  return { ...data, systemPage: safe.enabled ? safe : defaults()[key], systemPageKey: key };
}
module.exports = { KEYS, templates, defaults, normalize, presentation };
