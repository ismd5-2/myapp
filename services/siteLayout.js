const editorPolicy = require("./adminEditorPolicy");
/** Editable HTML fragments are data, never EJS or executable server templates. */
const sanitize = require("sanitize-html");
const crypto = require("node:crypto");
const Layout = require("../models/SiteLayout");
const Version = require("../models/SiteLayoutVersion");
const appearance = require("./appearance");
const customCode = require("./customCode");
const config = require("./config");
const logger = require("./logger");
const { calculateObjectSize } = require("bson");
const AppError = require("./appError");
const SLOTS = ["header", "footer", "homepage"];
const MAX_HTML = 64 * 1024;
const cssSize = [/^\d{1,3}(px|rem|em|%)$/];
function cleanHtml(source) {
  if (typeof source !== "string" || Buffer.byteLength(source) > editorPolicy.cap(MAX_HTML))
    throw new AppError(400, "layout.invalid");
  if (source.includes("<%")) throw new AppError(400, "layout.no_template_code");
  return sanitize(source, {
    allowedTags: [
      "a",
      "p",
      "div",
      "span",
      "section",
      "header",
      "footer",
      "nav",
      "article",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "strong",
      "em",
      "b",
      "i",
      "u",
      "s",
      "br",
      "hr",
      "ul",
      "ol",
      "li",
      "img",
      "blockquote",
      "pre",
      "code",
      "table",
      "thead",
      "tbody",
      "tr",
      "td",
      "th"
    ],
    allowedAttributes: {
      "*": ["class", "style", "title"],
      a: ["href", "rel"],
      img: ["src", "alt", "width", "height", "loading"],
      th: ["colspan", "rowspan"],
      td: ["colspan", "rowspan"]
    },
    allowedClasses: {
      "*": [
        /^(container(-fluid)?|row|col(-(?:sm|md|lg|xl))?(-(?:[1-9]|1[0-2]|auto))?|card(-body|-header|-title|-footer)?|d-(flex|block|grid|none)|flex-(wrap|column|row)|align-items-(center|start|end)|justify-content-(center|between|start|end)|text-(start|center|end|break|muted|primary|gray-[1-9]00)|fw-(bold|normal|semibold)|fs-[1-7]|btn(-sm|-primary|-secondary|-light|-light-primary)?|rounded(-[0-9])?|border|shadow-sm|w-(100|auto)|(?:m|p)[tbsexy]?-[0-9]|gap-[0-9])$/
      ]
    },
    allowedStyles: {
      "*": {
        color: [/^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/],
        "background-color": [/^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/],
        "text-align": [/^(left|right|center)$/],
        "font-size": cssSize,
        "font-weight": [/^(normal|bold|[1-9]00)$/],
        padding: cssSize,
        margin: cssSize,
        "border-radius": cssSize,
        "max-width": cssSize,
        width: cssSize
      }
    },
    allowedSchemes: ["https", "http", "mailto", "tel"],
    allowedSchemesByTag: { img: ["https", "http"] },
    allowProtocolRelative: false,
    transformTags: {
      a: sanitize.simpleTransform("a", { rel: "noopener noreferrer" }),
      img: sanitize.simpleTransform("img", { loading: "lazy" })
    }
  });
}
function section(input) {
  if (!input || typeof input.enabled !== "boolean" || typeof input.html !== "string")
    throw new AppError(400, "layout.invalid");
  return input.mode === "full"
    ? { enabled: input.enabled, html: input.html, mode: "full" }
    : { enabled: input.enabled, html: cleanHtml(input.html), mode: "safe" };
}
function normalize(input) {
  const keys = [...SLOTS, ...Object.keys(appearance.defaults())];
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(key => !keys.includes(key))
  )
    throw new AppError(400, "layout.invalid");
  return {
    ...Object.fromEntries(SLOTS.map(key => [key, section(input[key])])),
    ...appearance.normalize(input, section)
  };
}
function defaults() {
  return {
    ...appearance.defaults(),
    header: {
      enabled: false,
      html: '<nav class="d-flex gap-3 p-3"><a href="/">{{siteName}}</a><a href="/addons">Tiện ích</a></nav>'
    },
    footer: { enabled: false, html: '<footer class="text-center p-4">© {{year}} {{siteName}}</footer>' },
    homepage: {
      enabled: false,
      html: '<section class="card"><div class="card-body"><h1>{{siteName}}</h1><p>{{siteDescription}}</p><a class="btn btn-sm btn-primary" href="/addons">Khám phá tiện ích</a></div></section>'
    }
  };
}
async function get() {
  const doc = await Layout.findById("site").lean();
  const oldCode = !doc?.draft?.css && !doc?.published?.css ? await customCode.getAll() : {};
  const base = { ...defaults(), css: oldCode.css || "", js: oldCode.js || "" };
  const history = await Version.find({}).sort({ createdAt: -1, _id: -1 }).limit(20).select("-layout").lean();
  return {
    _id: "site",
    revision: 0,
    ...doc,
    draft: {
      ...base,
      ...doc?.draft,
      systemPages: { ...base.systemPages, ...doc?.draft?.systemPages },
      legalPages: Object.fromEntries(
        Object.entries(base.legalPages).map(([key, values]) => [key, { ...values, ...doc?.draft?.legalPages?.[key] }])
      )
    },
    published: {
      ...base,
      ...doc?.published,
      systemPages: { ...base.systemPages, ...doc?.published?.systemPages },
      legalPages: Object.fromEntries(
        Object.entries(base.legalPages).map(([key, values]) => [
          key,
          { ...values, ...doc?.published?.legalPages?.[key] }
        ])
      )
    },
    history: [
      ...history.map(item => ({
        id: item._id,
        at: item.createdAt,
        actor: item.actor,
        note: item.note,
        revision: item.revision
      })),
      ...(doc?.history || [])
    ].slice(0, 20)
  };
}
async function versions(before) {
  const [date, id] = String(before || "").split("~");
  const at = new Date(date);
  if (before && (!Number.isFinite(at.getTime()) || (id && !/^[a-f0-9-]{36}$/.test(id))))
    throw new AppError(400, "layout.invalid");
  const query = before
    ? id
      ? { $or: [{ createdAt: { $lt: at } }, { createdAt: at, _id: { $lt: id } }] }
      : { createdAt: { $lt: at } }
    : {};
  return Version.find(query).sort({ createdAt: -1, _id: -1 }).limit(50).select("-layout").lean();
}
async function mutate(input, actor, action) {
  if (!Number.isSafeInteger(input?.revision) || input.revision < 0) throw new AppError(400, "layout.invalid");
  const doc = await get();
  if (doc.revision !== input.revision) throw new AppError(409, "layout.conflict");
  let draft = doc.draft,
    published = doc.published,
    version = null;
  if (action === "save") draft = normalize(input.draft);
  else if (action === "restore") {
    const old = await Version.findById(String(input.id)).lean();
    const snapshot =
      old?.layout || (await Layout.findById("site").lean())?.history?.find(item => item.id === input.id)?.layout;
    if (!snapshot) throw new AppError(404, "layout.version_missing");
    draft = normalize({ ...defaults(), ...snapshot });
  } else if (action === "publish") {
    published = normalize(doc.draft);
    await require("./systemPageAppearance").validateCode(published.systemPages);
    await Promise.all([
      customCode.format("css", published.css, { limit: false }),
      customCode.format("js", published.js, { limit: false })
    ]);
    version = {
      _id: crypto.randomUUID(),
      revision: doc.revision,
      actor,
      note: String(input.note || ""),
      layout: doc.published
    };
  } else throw new AppError(400, "layout.invalid");
  for (const old of doc.history.filter(item => item.layout))
    await Version.updateOne(
      { _id: old.id },
      { $setOnInsert: { revision: 0, actor: old.actor, layout: old.layout, createdAt: old.at } },
      { upsert: true }
    );
  const next = { draft, published, history: [], updatedBy: actor, revision: doc.revision + 1 };
  // Respect MongoDB's document ceiling rather than imposing editor-specific HTML/file limits.
  if (calculateObjectSize({ _id: "site", ...next }) >= 16 * 1024 * 1024)
    throw new AppError(413, "layout.project_too_large");
  if (version) await Version.create(version);
  let committed = false;
  try {
    const result = await Layout.findOneAndUpdate(
      { _id: "site", revision: doc.revision },
      { $set: next },
      { new: true, upsert: doc.revision === 0, runValidators: true }
    ).lean();
    if (!result) throw new AppError(409, "layout.conflict");
    committed = true;
    if (action === "publish") {
      await config
        .setMany([
          {
            key: "appearance_csp",
            value: published.design.csp,
            type: "object",
            description: "Published website sources"
          },
          { key: "custom_code_version", value: result.revision, type: "number", public: true }
        ])
        .catch(error => logger.warn("layout.config_sync_failed", { error }));
    }
    require("./realtime").emitLocalPermission?.("layout.read", "appearance:changed", {
      revision: result.revision,
      action
    });
    return get();
  } catch (error) {
    if (version && !committed) await Version.deleteOne({ _id: version._id }).catch(() => {});
    if (error.code === 11000) throw new AppError(409, "layout.conflict");
    throw error;
  }
}
function escape(value) {
  return String(value).replace(
    /[&<>"']/g,
    ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]
  );
}
function resolve(layout = {}, context = {}) {
  return Object.fromEntries(
    SLOTS.map(key => {
      const item = layout[key];
      if (!item?.enabled) return [key, null];
      const html = appearance.variables(item.html, layout, context);
      return [key, item.mode === "full" ? html : editorPolicy.stored(() => cleanHtml(html))];
    })
  );
}
async function published(context = {}) {
  if (Layout.db.readyState !== 1) return resolve({});
  const doc = await Layout.findById("site").select("published revision").lean();
  const project = doc?.published || {};
  return {
    ...resolve(project, context),
    head: appearance.variables(project.head, project, context),
    design: project.design || {},
    legalPages: appearance.normalizeLegalPages(project.legalPages || {}),
    revision: doc?.revision || 0
  };
}
async function publicProject() {
  if (Layout.db.readyState !== 1) return {};
  return (await Layout.findById("site").select("published").lean())?.published || {};
}
async function asset(type) {
  const project = await publicProject();
  if (typeof project[type] !== "string") return customCode.read(type);
  return type === "css" ? appearance.css(project) : project.js;
}
module.exports = {
  SLOTS,
  section,
  cleanHtml,
  normalize,
  defaults,
  get,
  mutate,
  resolve,
  published,
  versions,
  publicProject,
  asset
};
