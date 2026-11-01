"use strict";
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const ErrorPage = require("../models/ErrorPage");
const AppError = require("./appError");
const logger = require("./logger");

const CODES = Object.freeze([400, 401, 403, 404, 429, 500, 502, 503, 504]);
const STATIC = new Set([502, 503, 504]);
const STATIC_DEFAULTS = {
  502: {
    vi: [
      "Mất kết nối máy chủ",
      "Máy chủ ứng dụng hiện không phản hồi. Chúng tôi đang cố gắng khôi phục kết nối. Vui lòng thử lại sau ít phút."
    ],
    en: [
      "Unable to reach the server",
      "The application server is not responding. We are working to restore the connection. Please try again shortly."
    ],
    accent: "#6554f1"
  },
  503: {
    vi: ["Dịch vụ tạm gián đoạn", "Dịch vụ đang bận hoặc được bảo trì. Vui lòng quay lại sau ít phút."],
    en: [
      "Service temporarily unavailable",
      "The service is busy or undergoing maintenance. Please come back in a few minutes."
    ],
    accent: "#e58a13"
  },
  504: {
    vi: ["Máy chủ phản hồi quá chậm", "Yêu cầu mất nhiều thời gian hơn dự kiến. Bạn có thể thử lại sau ít phút."],
    en: [
      "Server response timed out",
      "Your request is taking longer than expected. Please try again in a few minutes."
    ],
    accent: "#804ced"
  }
};
const DEFAULT_COLORS = {
  400: "#e7765e",
  401: "#7553e6",
  403: "#d64d71",
  404: "#4b7ed9",
  429: "#cb8a23",
  500: "#c84d71"
};
const cache = new Map();
const TTL = 12000;

function codeOf(value) {
  const valueNumber = Number(value);
  if (!CODES.includes(valueNumber) || String(valueNumber) !== String(value))
    throw new AppError(404, "errors.page_not_found");
  return valueNumber;
}
function defaults(code, t) {
  code = codeOf(code);
  const locale = {
    vi: STATIC.has(code)
      ? STATIC_DEFAULTS[code].vi
      : [
          t("vi", code === 404 ? "pages.error_404_title" : "http_error." + code + ".title"),
          t("vi", code === 404 ? "pages.error_404_description" : "http_error." + code + ".description")
        ],
    en: STATIC.has(code)
      ? STATIC_DEFAULTS[code].en
      : [
          t("en", code === 404 ? "pages.error_404_title" : "http_error." + code + ".title"),
          t("en", code === 404 ? "pages.error_404_description" : "http_error." + code + ".description")
        ]
  };
  return {
    enabled: true,
    accent: STATIC.has(code) ? STATIC_DEFAULTS[code].accent : DEFAULT_COLORS[code],
    title: { vi: locale.vi[0], en: locale.en[0] },
    description: { vi: locale.vi[1], en: locale.en[1] }
  };
}
function translator() {
  const i18n = require("./i18n");
  return (lang, key) => i18n.translator(lang)(key);
}
function validate(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    typeof input.enabled !== "boolean" ||
    typeof input.accent !== "string" ||
    !/^#[0-9a-fA-F]{6}$/.test(input.accent)
  )
    throw new AppError(400, "errors.validation");
  const result = { enabled: input.enabled, accent: input.accent.toLowerCase(), title: {}, description: {} };
  for (const lang of ["vi", "en"]) {
    for (const [field, limit] of [
      ["title", 120],
      ["description", 1000]
    ]) {
      const value = input[field]?.[lang];
      if (
        typeof value !== "string" ||
        value.length > limit ||
        value.trim().length < 1 ||
        /[\u0000-\u001f\u007f]/.test(value)
      )
        throw new AppError(400, "errors.validation");
      result[field][lang] = value.trim();
    }
  }
  return result;
}
function staticReady() {
  const folder = process.env.ERROR_PAGES_STATIC_DIR;
  if (!folder || !path.isAbsolute(folder)) return false;
  try {
    const real = fsSync.realpathSync(folder);
    if (path.basename(real) !== "nginx-error-pages") return false;
    fsSync.accessSync(real, fsSync.constants.W_OK);
    return fsSync.readFileSync(path.join(real, ".error-pages-shared"), "utf8").trim() === "ep3-shared-error-pages-v1";
  } catch {
    return false;
  }
}
function safeSnapshot(doc, code) {
  return {
    code,
    revision: doc?.revision || 0,
    draft: doc?.draft || defaults(code, translator()),
    published: doc?.published || null,
    history: (doc?.history || []).map(x => ({ id: x.id, revision: x.revision, at: x.at, note: x.note })),
    static: STATIC.has(code),
    staticSyncPending: Boolean(doc?.staticSyncPending),
    staticPublishConfigured: STATIC.has(code) ? staticReady() : null
  };
}
async function list() {
  const docs = await ErrorPage.find({ _id: { $in: CODES } }).lean();
  const byCode = new Map(docs.map(doc => [doc._id, doc]));
  return CODES.map(code => safeSnapshot(byCode.get(code), code));
}
async function get(code) {
  code = codeOf(code);
  return safeSnapshot(await ErrorPage.findById(code).lean(), code);
}
function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]
  );
}
function escapeJs(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}
function staticDocument(code, config) {
  code = codeOf(code);
  if (!STATIC.has(code)) throw new AppError(400, "errors.validation");
  const source = require("node:fs").readFileSync(
    path.join(__dirname, "..", "deploy", "error-pages", code + ".html"),
    "utf8"
  );
  if (!config?.enabled) return source;
  let html = source;
  function once(regex, replacement) {
    if (!regex.test(html)) throw new Error("EP3 static template mismatch: " + code);
    html = html.replace(regex, replacement);
  }
  once(/--accent:#[0-9a-fA-F]{6};/, "--accent:" + config.accent + ";");
  once(
    /<title>[\s\S]*?<\/title>/,
    "<title>" +
      code +
      " · " +
      escapeHtml(config.title.vi) +
      " · " +
      escapeHtml(globalThis.configs?.app_name || process.env.APP_NAME || "Application") +
      "</title>"
  );
  once(
    /<h1 id="headline" data-i18n="title">[\s\S]*?<\/h1>/,
    '<h1 id="headline" data-i18n="title">' + escapeHtml(config.title.vi) + "</h1>"
  );
  once(
    /<p data-i18n="description">[\s\S]*?<\/p>/,
    '<p data-i18n="description">' + escapeHtml(config.description.vi) + "</p>"
  );
  for (const lang of ["vi", "en"]) {
    // Strict template match: only replace the initial two translated properties, never user-authored markup.
    // Build regex from source token structure; verify that it matched.
    const search = lang + ':{title:"';
    const begin = html.indexOf(search);
    if (begin < 0) throw new Error("EP3 missing static messages for " + lang);
    const end = html.indexOf(",retry:", begin);
    if (end < 0) throw new Error("EP3 malformed static messages for " + lang);
    const replacement =
      lang + ":{title:" + escapeJs(config.title[lang]) + ",description:" + escapeJs(config.description[lang]);
    html = html.slice(0, begin) + replacement + html.slice(end);
  }
  return html;
}
async function staticTarget(code) {
  const folder = process.env.ERROR_PAGES_STATIC_DIR;
  if (!folder || !path.isAbsolute(folder)) throw new AppError(503, "errors.internal");
  const real = await fs.realpath(folder).catch(() => null);
  // Explicit mountpoint + marker prevent writes to a container-private lookalike directory.
  if (!real || path.basename(real) !== "nginx-error-pages") throw new AppError(503, "errors.internal");
  const marker = await fs.readFile(path.join(real, ".error-pages-shared"), "utf8").catch(() => null);
  if (marker?.trim() !== "ep3-shared-error-pages-v1") throw new AppError(503, "errors.internal");
  await fs.access(real, fsSync.constants.W_OK).catch(() => {
    throw new AppError(503, "errors.internal");
  });
  return path.join(real, code + ".html");
}
async function atomicStatic(code, text) {
  const target = await staticTarget(code);
  const name = target + "." + process.pid + "." + crypto.randomUUID() + ".tmp";
  try {
    await fs.writeFile(name, text, { flag: "wx", mode: 0o644 });
    await fs.rename(name, target);
  } finally {
    await fs.rm(name, { force: true }).catch(() => {});
  }
}
async function mutate(code, input, actor, action) {
  code = codeOf(code);
  if (!Number.isSafeInteger(input?.revision) || input.revision < 0) throw new AppError(400, "errors.validation");
  const old = await ErrorPage.findById(code).lean();
  const revision = old?.revision || 0;
  if (revision !== input.revision) throw new AppError(409, "layout.conflict");
  let draft = old?.draft || defaults(code, translator());
  let published = old?.published || null;
  let history = old?.history || [];
  if (action === "save") draft = validate(input.draft);
  else if (action === "restore") {
    const snapshot = history.find(item => item.id === input.id);
    if (!snapshot) throw new AppError(404, "layout.version_missing");
    draft = validate(snapshot.published || defaults(code, translator()));
  } else if (action === "publish") {
    published = validate(draft);
    history = [
      ...history,
      {
        id: crypto.randomUUID(),
        revision,
        at: new Date().toISOString(),
        note: typeof input.note === "string" ? input.note.trim().slice(0, 160) : "",
        published: old?.published || defaults(code, translator())
      }
    ].slice(-20);
    // The gateway must never depend on Mongo/Node to render an outage page.
    // Without a shared, writable Nginx volume, do not pretend static publication succeeded.
    if (STATIC.has(code)) await staticTarget(code);
  } else throw new AppError(400, "errors.validation");
  const next = {
    revision: revision + 1,
    draft,
    published,
    history,
    updatedBy: actor,
    staticSyncPending: action === "publish" && STATIC.has(code)
  };
  let result;
  try {
    result = await ErrorPage.findOneAndUpdate(
      { _id: code, revision },
      { $set: next },
      { new: true, upsert: !old, runValidators: true }
    ).lean();
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "layout.conflict");
    throw error;
  }
  if (!result) throw new AppError(409, "layout.conflict");
  cache.delete(code);
  if (action === "publish" && STATIC.has(code)) {
    // A failed filesystem sync is explicitly reported; the HTML file remains independent
    // of the app. An admin may retry from the published revision after correcting the mount.
    try {
      await atomicStatic(code, staticDocument(code, published));
      await ErrorPage.updateOne({ _id: code, revision: result.revision }, { $set: { staticSyncPending: false } });
      result.staticSyncPending = false;
    } catch (error) {
      logger.error("error_pages.static_publish_failed", { code, error });
      throw new AppError(503, "errors.internal");
    }
  }
  return safeSnapshot(result, code);
}
async function runtime(code) {
  code = codeOf(code);
  if (STATIC.has(code) || ErrorPage.db.readyState !== 1) return null;
  const cached = cache.get(code);
  if (cached && cached.until > Date.now()) return cached.published;
  try {
    const found = await ErrorPage.findById(code).select("published").lean();
    const published = found?.published?.enabled ? found.published : null;
    cache.set(code, { published, until: Date.now() + TTL });
    return published;
  } catch (error) {
    logger.warn("error_pages.published_unavailable", { code, error: error.message });
    return cached?.published || null;
  }
}
module.exports = { CODES, STATIC, defaults, validate, codeOf, list, get, mutate, runtime, staticDocument, escapeHtml };
