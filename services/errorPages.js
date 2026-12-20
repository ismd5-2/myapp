"use strict";
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const ErrorPage = require("../models/ErrorPage");
const AppError = require("./appError");
const logger = require("./logger");
const documentHtml = require("./documentHtml");
const keepDocumentHistory = require("./studioDocumentHistory");
const snapshots = require("./studioSnapshots");

const CODES = Object.freeze([400, 401, 403, "403-defense", 404, 429, 500, 502, 503, 504]);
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
  if (value === "403-defense") return value;
  const valueNumber = Number(value);
  if (!CODES.includes(valueNumber) || String(valueNumber) !== String(value))
    throw new AppError(404, "errors.page_not_found");
  return valueNumber;
}
function defaults(code, t) {
  code = codeOf(code);
  if (code === "403-defense") return structuredClone(require("./defenseBlockPage").defaults);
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
  if (input.accentByLanguage !== undefined) {
    result.accentByLanguage = {};
    for (const lang of ["vi", "en"]) {
      const accent = input.accentByLanguage?.[lang];
      if (typeof accent !== "string" || !/^#[0-9a-f]{6}$/i.test(accent)) throw new AppError(400, "errors.validation");
      result.accentByLanguage[lang] = accent.toLowerCase();
    }
  }
  if (input.support !== undefined) result.support = {};
  for (const lang of ["vi", "en"]) {
    for (const [field, limit] of [
      ["title", 120],
      ["description", 1000],
      ...(result.support ? [["support", 1000]] : [])
    ]) {
      const value = input[field]?.[lang];
      if (
        typeof value !== "string" ||
        value.length > limit ||
        value.trim().length < 1 ||
        (field === "title" ? /[\u0000-\u001f\u007f]/ : /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/).test(value)
      )
        throw new AppError(400, "errors.validation");
      result[field][lang] = value.trim().replace(/\r\n?/g, "\n");
    }
  }
  if (input.mode === "full") {
    result.mode = "full";
    result.html = {};
    result.css = input.css ?? "";
    result.layout = input.layout === "standalone" ? "standalone" : "common";
    for (const lang of ["vi", "en"]) {
      const clean = documentHtml.validate(
        input.html?.[lang] ?? "",
        result.css,
        ["appName", "title", "description", "code", "language", "year", "requestId"],
        { language: lang, required: true }
      );
      result.html[lang] = clean.html;
      result.css = clean.css;
    }
  }
  return result;
}
function fullDocument(code, cfg, language = "vi", commonOverride, requestId = "") {
  if (!cfg?.enabled || cfg.mode !== "full") return null;
  const lang = language === "en" ? "en" : "vi",
    html = require("./documentHtml");
  const values = {
    appName: globalThis.configs?.app_name || process.env.APP_NAME || "ISMD5",
    code,
    title: cfg.title[lang],
    description: cfg.description[lang],
    language: lang,
    year: new Date().getFullYear(),
    requestId: /^[a-zA-Z0-9._:-]{1,100}$/.test(String(requestId)) ? String(requestId) : ""
  };
  const body = html.substitute(cfg.html[lang], values) + "<style>" + cfg.css + "</style>";
  return require("./documentTemplates").wrap("http", body, values, cfg.layout === "standalone", commonOverride);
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
    sourceLimits: documentHtml.limits,
    revision: doc?.revision || 0,
    draft: doc?.draft || defaults(code, translator()),
    published: doc?.published || null,
    history: (doc?.history || []).map(x => ({
      id: x.id,
      revision: x.revision,
      at: x.at,
      note: x.note,
      actor: x.actor || null
    })),
    ...(code === "403-defense"
      ? {
          starterHtml: Object.fromEntries(
            ["vi", "en"].map(lang => [lang, require("./defenseBlockPage").starterHtml(lang)])
          )
        }
      : {}),
    static: STATIC.has(code),
    staticSyncPending: Boolean(doc?.staticSyncPending),
    staticPublishConfigured: STATIC.has(code) ? staticReady() : null
  };
}
// ErrorPage uses numeric document IDs. Reserve a separate ID for the defense variant.
function documentId(code) {
  return code === "403-defense" ? -403 : code;
}
async function expandedSnapshot(doc, code) {
  const state = safeSnapshot(doc, code);
  state.draft = await snapshots.open(state.draft);
  state.published = await snapshots.open(state.published);
  return state;
}
async function list({ summaries = false } = {}) {
  const filter = { _id: { $in: CODES.map(documentId) } };
  const docs = summaries
    ? await ErrorPage.aggregate([
        { $match: filter },
        { $project: { staticSyncPending: 1, published: { $ne: [{ $ifNull: ["$published", null] }, null] } } }
      ])
    : await ErrorPage.find(filter).lean();
  const byCode = new Map(docs.map(doc => [doc._id, doc]));
  if (summaries) {
    const configured = staticReady();
    return CODES.map(code => {
      const row = byCode.get(documentId(code));
      const offline = STATIC.has(code);
      return {
        code,
        published: Boolean(row?.published),
        static: offline,
        staticSyncPending: offline && Boolean(row?.staticSyncPending),
        staticPublishConfigured: offline ? configured : null
      };
    });
  }
  return Promise.all(CODES.map(code => expandedSnapshot(byCode.get(documentId(code)), code)));
}
async function get(code) {
  code = codeOf(code);
  return expandedSnapshot(await ErrorPage.findById(documentId(code)).lean(), code);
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
function staticDocument(code, config, commonOverride) {
  code = codeOf(code);
  if (!STATIC.has(code)) throw new AppError(400, "errors.validation");
  const source = require("node:fs").readFileSync(
    path.join(__dirname, "..", "deploy", "error-pages", code + ".html"),
    "utf8"
  );
  if (!config?.enabled) return source;
  if (config.mode === "full") {
    // Both languages are embedded; no app, database, script or network is needed by the gateway.
    const vi = fullDocument(code, config, "vi", commonOverride),
      en = fullDocument(code, config, "en", commonOverride);
    const body = document => document.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] || document;
    const styles = document => [...document.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(x => x[1]).join("\n");
    return require("./documentHtml").document(
      '<nav style="padding:1rem"><a href="#vi">VI</a> · <a href="#en">EN</a></nav><section id="en" class="http-language-en" lang="en">' +
        body(en) +
        '</section><section id="vi" lang="vi">' +
        body(vi) +
        "</section>",
      styles(vi) +
        "\n" +
        styles(en) +
        "\n.http-language-en{display:none}#en:target{display:block}#en:target~#vi{display:none}"
    );
  }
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
      escapeHtml(globalThis.configs?.app_name || process.env.APP_NAME || "ISMD5") +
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
async function mutate(code, input, actor, action, { canCode = false } = {}) {
  code = codeOf(code);
  if (!Number.isSafeInteger(input?.revision) || input.revision < 0) throw new AppError(400, "errors.validation");
  const old = await ErrorPage.findById(documentId(code)).lean();
  const revision = old?.revision || 0;
  if (revision !== input.revision) throw new AppError(409, "layout.conflict");
  let draft = old?.draft || defaults(code, translator());
  let restoredSource;
  let published = old?.published || null;
  let history = old?.history || [];
  if (action === "save") draft = validate(input.draft);
  else if (action === "restore") {
    const snapshot = history.find(item => item.id === input.id);
    if (!snapshot) throw new AppError(404, "layout.version_missing");
    draft = validate((await snapshots.open(snapshot.published)) || defaults(code, translator()));
    restoredSource = snapshot.published;
  } else if (action === "publish") {
    published = validate(await snapshots.open(draft));
    history = keepDocumentHistory([
      ...history,
      {
        id: crypto.randomUUID(),
        revision,
        at: new Date().toISOString(),
        actor,
        note: typeof input.note === "string" ? input.note.trim().slice(0, 160) : "",
        published: old?.published || defaults(code, translator())
      }
    ]);
    // The gateway must never depend on Mongo/Node to render an outage page.
    // Without a shared, writable Nginx volume, do not pretend static publication succeeded.
    if (STATIC.has(code)) await staticTarget(code);
  } else throw new AppError(400, "errors.validation");
  if (!canCode && (await snapshots.open(draft)).mode === "full") throw new AppError(403, "errors.forbidden");
  const next = {
    revision: revision + 1,
    draft,
    published,
    history,
    updatedBy: actor,
    staticSyncPending: (action === "publish" && STATIC.has(code)) || Boolean(old?.staticSyncPending)
  };
  const references = ({ draft, published, history = [] }) => [draft, published, ...history.map(item => item.published)];
  let result;
  try {
    result = await snapshots.transaction(references(old || {}), [draft, published], async session => {
      const nextDraft = snapshots.isStored(restoredSource) ? restoredSource : await snapshots.pack(draft, session);
      const nextPublished =
        action === "publish" && snapshots.isStored(draft) ? draft : await snapshots.pack(published, session);
      const values = { ...next, draft: nextDraft, published: nextPublished };
      keepDocumentHistory.assertFits({ _id: documentId(code), ...values });
      const committed = await ErrorPage.findOneAndUpdate(
        { _id: documentId(code), revision },
        { $set: values },
        { returnDocument: "after", upsert: !old, runValidators: true, session }
      ).lean();
      if (!committed) throw new AppError(409, "layout.conflict");
      await snapshots.retire(references(old || {}), references(values), session);
      return committed;
    });
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "layout.conflict");
    throw error;
  }
  cache.delete(code);
  if (action === "publish" && STATIC.has(code)) {
    // A failed filesystem sync is explicitly reported; the HTML file remains independent
    // of the app. An admin may retry from the published revision after correcting the mount.
    try {
      await syncStaticPage(code, result.revision);
      result.staticSyncPending = false;
    } catch (error) {
      logger.error("error_pages.static_publish_failed", { code, error });
      result.staticSyncPending = true;
    }
  }
  return expandedSnapshot(result, code);
}
async function syncStaticPage(code, expectedRevision = null) {
  return require("./operationLock").run(
    "error-page-static",
    async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const doc = await ErrorPage.findById(documentId(code)).lean();
        if (!doc?.published) return;
        if (expectedRevision !== null && doc.revision !== expectedRevision) throw new AppError(409, "layout.conflict");
        const common = await require("../models/Config").findOne({ key: "document_template_http_layout" }).lean();
        await atomicStatic(
          code,
          staticDocument(code, await snapshots.open(doc.published), (await snapshots.open(common?.value)) || null)
        );
        const current = await require("../models/Config")
          .findOne({ key: "document_template_http_layout" })
          .select("revision updatedAt")
          .lean();
        if (
          (current?.revision || 0) !== (common?.revision || 0) ||
          String(current?.updatedAt || "") !== String(common?.updatedAt || "")
        )
          continue;
        const result = await ErrorPage.updateOne(
          { _id: code, revision: doc.revision },
          { $set: { staticSyncPending: false } }
        );
        if (result.matchedCount === 1) return;
      }
      throw new AppError(409, "layout.conflict");
    },
    { key: "error-page-static-" + code }
  );
}
async function syncStatic() {
  const rows = await ErrorPage.find({ _id: { $in: [...STATIC] }, published: { $ne: null } })
    .select("_id")
    .lean();
  await ErrorPage.updateMany({ _id: { $in: rows.map(row => row._id) } }, { $set: { staticSyncPending: true } });
  for (const row of rows) await syncStaticPage(row._id);
}
async function runtime(code) {
  code = codeOf(code);
  if (STATIC.has(code) || ErrorPage.db.readyState !== 1) return null;
  const cached = cache.get(code);
  if (cached && cached.until > Date.now()) return cached.published;
  try {
    const found = await ErrorPage.findById(documentId(code)).select("published").lean();
    const value = await snapshots.open(found?.published);
    const published = value?.enabled ? value : null;
    cache.set(code, { published, until: Date.now() + TTL });
    return published;
  } catch (error) {
    logger.warn("error_pages.published_unavailable", { code, error: error.message });
    return cached?.published || null;
  }
}
module.exports = {
  CODES,
  STATIC,
  defaults,
  validate,
  codeOf,
  list,
  get,
  mutate,
  runtime,
  staticDocument,
  escapeHtml,
  fullDocument,
  syncStatic,
  syncStaticPage
};
