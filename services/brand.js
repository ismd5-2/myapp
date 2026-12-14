"use strict";

// Keep administrators' custom display names intact. The former product
// default can still be present in a database or an existing .env file.
function displayName(value = "ISMD5") {
  return typeof value === "string" && /^quangit$/i.test(value.trim()) ? "ISMD5" : value;
}

function displaySetting(key, value) {
  if (typeof value !== "string") return value;
  if (["app_name", "site_name", "site_title"].includes(key)) return displayName(value);
  if (key !== "siteDescription" && key !== "site_description") return value;
  // Match the entire former default, never a brand embedded in custom copy or a URL.
  const prefix = value.match(/^\s*hệ thống của\s+/iu)?.[0] || "";
  return prefix + displayName(value.slice(prefix.length));
}

module.exports = { displayName, displaySetting };
