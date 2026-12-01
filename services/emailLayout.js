const fs = require("fs");
const path = require("path");
const ejs = require("ejs");
const config = require("./config");

const FILE = path.join(__dirname, "..", "views", "themes", "default", "emails", "layout.ejs");
let cached = "";

const escapeHtml = value =>
  String(value ?? "").replace(
    /[&<>"']/g,
    char =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      })[char]
  );

function source() {
  if (!cached || process.env.NODE_ENV !== "production") cached = fs.readFileSync(FILE, "utf8");
  return cached;
}

function baseUrl() {
  return String(config.get("site_url", process.env.APP_URL || "") || "").replace(/\/$/, "");
}

function absoluteAsset(value) {
  const asset = String(value || "").trim();
  if (!asset) return "";
  if (/^https:\/\//i.test(asset)) return asset;
  const base = baseUrl();
  return base && asset.startsWith("/") ? base + asset : "";
}

function textHtml(value) {
  return escapeHtml(value).replace(/\r?\n/g, "<br>");
}

function render({ subject = "", bodyHtml = "", actionUrl = "", actionLabel = "", language } = {}) {
  const appName = String(config.get("app_name", process.env.APP_NAME || "Application") || "Application").trim();
  const safeAction = /^https:\/\//i.test(String(actionUrl || "")) ? String(actionUrl) : "";
  const locale = (language || config.get("site_language", "vi")) === "en" ? "en" : "vi";
  const common = require("./documentTemplates").common("email");
  if (common?.mode === "full")
    return require("./documentTemplates").wrap("email", String(bodyHtml || ""), {
      subject,
      appName,
      language: locale,
      year: new Date().getFullYear()
    });
  return ejs.render(source(), {
    language: locale,
    subject: String(subject || "").slice(0, 500),
    appName,
    description: String(config.get("siteDescription", config.get("site_description", appName)) || ""),
    siteUrl: baseUrl() || safeAction || "#",
    logo: absoluteAsset(config.get("site_logo", "/media/logos/logo-2.svg")),
    bodyHtml: String(bodyHtml || ""),
    actionUrl: safeAction,
    actionLabel: safeAction ? String(actionLabel || "") : "",
    year: new Date().getFullYear()
  });
}

module.exports = { render, textHtml, escapeHtml, absoluteAsset, baseUrl };
