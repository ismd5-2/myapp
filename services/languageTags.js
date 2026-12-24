"use strict";

// Only language, script and region identify catalogs. Extensions are formatting preferences.
function canonical(value) {
  if (typeof value !== "string") return null;
  const tag = value.trim().replaceAll("_", "-");
  if (!/^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|[0-9]{3}))?$/i.test(tag)) return null;
  try {
    return Intl.getCanonicalLocales(tag)[0] || null;
  } catch {
    return null;
  }
}
function parents(value) {
  const result = [];
  let tag = canonical(value);
  while (tag) {
    result.push(tag);
    tag = tag.includes("-") ? tag.slice(0, tag.lastIndexOf("-")) : null;
  }
  return result;
}
function match(value, available, fallback = null) {
  return parents(value).find(tag => available.includes(tag)) || fallback;
}
function formatLocale(value) {
  const tag = canonical(value) || "vi";
  return tag === "vi" ? "vi-VN" : tag === "en" ? "en-US" : tag;
}
module.exports = { canonical, parents, match, formatLocale };
