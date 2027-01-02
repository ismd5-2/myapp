"use strict";
const fs = require("node:fs");
const path = require("node:path");
const AppError = require("./appError");
const { checkSource } = require("./studioSnapshots");

// The private staging snapshot includes views, but not arbitrary top-level directories.
const read = extension =>
  fs.readFileSync(path.join(__dirname, "../views/themes/default/contact/page." + extension), "utf8");
const template = read("html");
// Keep the source in old projects stable even when language overrides change.
const localized = labels => template.replace(/\[\[(\w+)\]\]/g, (_, key) => labels[key]);
const builtIn = Object.freeze({
  enabled: false,
  vi: localized(require("../locales/vi.json").contact_page),
  en: localized(require("../locales/en.json").contact_page),
  css: read("css"),
  js: read("js")
});
const fields = Object.keys(builtIn);
function defaults() {
  return { ...builtIn };
}
function normalize(input = builtIn) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(key => !fields.includes(key)) ||
    typeof input.enabled !== "boolean"
  )
    throw new AppError(400, "layout.invalid");
  const result = { enabled: input.enabled };
  for (const key of ["vi", "en", "css", "js"]) {
    const markup = key === "vi" || key === "en";
    const value = checkSource(input[key], markup ? "HTML" : key.toUpperCase());
    if (markup && value.includes("<%")) throw new AppError(400, "layout.no_template_code");
    result[key] = value;
  }
  return result;
}
function codeChanged(next = builtIn, previous = builtIn) {
  return fields.some(key => next[key] !== previous[key]);
}
async function validateCode(item) {
  if (!item.enabled) return;
  const code = require("./customCode");
  for (const type of ["css", "js"]) await code.format(type, item[type], { limit: false, checkOnly: true });
}
function source(item, lang, t, escape) {
  const active = item?.enabled ? item : builtIn;
  const key = lang === "en" ? "en" : "vi";
  return {
    html:
      active.enabled && active[key]?.trim()
        ? active[key]
        : t
          ? template.replace(/\[\[(\w+)\]\]/g, (_, name) => escape(t("contact_page." + name)))
          : builtIn[key],
    css: active.css.replace(/<\/style/gi, "<\\/style"),
    js: active.js.replace(/<\/script/gi, "<\\/script")
  };
}
module.exports = { defaults, normalize, codeChanged, validateCode, source };
