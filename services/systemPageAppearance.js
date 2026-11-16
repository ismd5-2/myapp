/** Per-page protected appearance; executable customization requires layout.code. */
const crypto = require("node:crypto");
const AppError = require("./appError");
const KEYS = ["login", "register", "forgot", "reset", "verify", "captcha", "maintenance"];
// Room for a full custom page without letting Prettier parse megabytes per request.
const CODE_LIMIT = 256 * 1024;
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
        content: { vi: "", en: "" },
        mode: "safe",
        html: "{{authContent}}",
        css: "",
        js: ""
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
    value.mode = item.mode === "full" ? "full" : "safe";
    for (const field of ["html", "css", "js"]) {
      const source = item[field] ?? (field === "html" ? "{{authContent}}" : "");
      if (typeof source !== "string" || source.includes("<%")) throw new AppError(400, "layout.no_template_code");
      // Every code field is formatted by Prettier on save/publish, which is synchronous CPU work.
      // Refuse oversized input here so one authenticated admin cannot stall the event loop.
      if (Buffer.byteLength(source) > CODE_LIMIT) throw new AppError(413, "system_studio.code_too_large");
      value[field] = source;
    }
    const slots = value.html.match(/\{\{auth(?:Content|Form)\}\}/g) || [];
    if (value.mode === "full" && (slots.length > 1 || (key !== "maintenance" && slots.length !== 1)))
      throw new AppError(400, "system_studio.slot_required");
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
// Prettier is synchronous CPU work, so remember what already parsed. Studio previews call this on
// every render while the stored draft is usually unchanged.
const verified = new Map();
function fingerprint(item) {
  return crypto
    .createHash("sha256")
    .update(item.css || "")
    .update("\u0000")
    .update(item.js || "")
    .digest("base64");
}
async function validateCode(items = {}) {
  const code = require("./customCode");
  for (const [key, item] of Object.entries(items)) {
    if (item.mode !== "full") continue;
    const digest = fingerprint(item);
    if (verified.get(key) === digest) continue;
    await code.format("css", item.css, { limit: false });
    await code.format("js", item.js, { limit: false });
    verified.set(key, digest);
  }
}
function codeChanged(next = {}, previous = {}) {
  const base = defaults();
  return KEYS.some(key => {
    const n = { ...base[key], ...next[key] },
      p = { ...base[key], ...previous[key] };
    return (
      ["html", "css", "js", "mode"].some(field => n[field] !== p[field]) ||
      (n.mode === "full" && n.enabled !== p.enabled)
    );
  });
}
function render(html, data) {
  const item = data.systemPage;
  if (!item?.enabled || item.mode !== "full") return html;
  const { parseDocument, DomUtils } = require("htmlparser2");
  const serialize = require("dom-serializer").default;
  const doc = parseDocument(html);
  const body = DomUtils.findOne(node => node.name === "body", doc.children, true);
  if (!body) return html;
  const scripts = DomUtils.findAll(node => node.name === "script", body.children);
  const nativeScripts = scripts.map(node => serialize(node)).join("");
  for (const script of scripts) DomUtils.removeElement(script);
  const form =
    DomUtils.findOne(node => node.name === "form", body.children, true) ||
    DomUtils.findOne(
      node => node.attribs?.class?.split(" ").includes("card-body") || node.name === "main",
      body.children,
      true
    );
  const content = body.children.map(node => serialize(node)).join("");
  const appearance = require("./appearance");
  const wrapper = appearance
    .variables(item.html, {}, { user: data.user, title: data.title })
    .replace(/\{\{auth(Content|Form)\}\}/g, (_, key) => (key === "Form" && form ? serialize(form) : content));
  const nonce = appearance.escape(data.cspNonce || "");
  const css = item.css.replace(/<\/style/gi, "<\\/style");
  const js = item.js.replace(/<\/script/gi, "<\\/script");
  const replacement =
    wrapper +
    (data.systemPagePreviewMode ? "" : nativeScripts) +
    (js && data.systemPagePreviewMode !== "safe"
      ? '<script data-system-page-script nonce="' + nonce + '">' + js + "</script>"
      : "");
  // Preserve the original document shell, metadata, native initialization and nonce policy.
  return html
    .replace(/<body([^>]*)>[\s\S]*<\/body>/i, (_, attrs) => "<body" + attrs + ">" + replacement + "</body>")
    .replace("</head>", '<style nonce="' + nonce + '" data-system-page-css>' + css + "</style></head>");
}
module.exports = { KEYS, CODE_LIMIT, templates, defaults, normalize, presentation, validateCode, codeChanged, render };
