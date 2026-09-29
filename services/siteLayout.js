/** Editable HTML fragments are data, never EJS or executable server templates. */
const sanitize = require("sanitize-html");
const crypto = require("node:crypto");
const Layout = require("../models/SiteLayout");
const AppError = require("./appError");
const SLOTS = ["header", "footer", "homepage"];
const MAX_HTML = 64 * 1024;
const cssSize = [/^\d{1,3}(px|rem|em|%)$/];
function cleanHtml(source) {
  if (typeof source !== "string" || Buffer.byteLength(source) > MAX_HTML) throw new AppError(400, "layout.invalid");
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
function normalize(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(key => !SLOTS.includes(key))
  )
    throw new AppError(400, "layout.invalid");
  return Object.fromEntries(
    SLOTS.map(key => {
      const section = input[key];
      if (!section || typeof section.enabled !== "boolean") throw new AppError(400, "layout.invalid");
      return [key, { enabled: section.enabled, html: cleanHtml(section.html) }];
    })
  );
}
function defaults() {
  return {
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
  return (
    (await Layout.findById("site").lean()) || {
      _id: "site",
      revision: 0,
      draft: defaults(),
      published: {},
      history: []
    }
  );
}
async function mutate(input, actor, action) {
  if (!Number.isSafeInteger(input?.revision) || input.revision < 0) throw new AppError(400, "layout.invalid");
  const doc = await get();
  if (doc.revision !== input.revision) throw new AppError(409, "layout.conflict");
  let draft = doc.draft,
    published = doc.published,
    history = doc.history;
  if (action === "save") draft = normalize(input.draft);
  else if (action === "restore") {
    const old = history.find(item => item.id === input.id);
    if (!old) throw new AppError(404, "layout.version_missing");
    draft = { ...defaults(), ...old.layout };
  } else if (action === "publish") {
    published = normalize(doc.draft);
    history = [
      { id: crypto.randomUUID(), at: new Date(), actor: String(actor), layout: doc.published },
      ...history
    ].slice(0, 10);
  } else throw new AppError(400, "layout.invalid");
  const next = { draft, published, history, updatedBy: actor, revision: doc.revision + 1 };
  // CAS rejects a second browser overwriting newer edits; first insertion handles duplicate-key too.
  try {
    const result = await Layout.findOneAndUpdate(
      { _id: "site", revision: doc.revision },
      { $set: next },
      { new: true, upsert: doc.revision === 0, runValidators: true }
    ).lean();
    if (!result) throw new AppError(409, "layout.conflict");
    return result;
  } catch (error) {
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
function resolve(layout = {}) {
  const c = globalThis.configs || {};
  const values = {
    siteName: c.app_name || process.env.APP_NAME || "Application",
    siteDescription: c.siteDescription || c.site_description || "",
    year: new Date().getFullYear()
  };
  return Object.fromEntries(
    SLOTS.map(key => [
      key,
      layout[key]?.enabled
        ? cleanHtml(
            layout[key].html.replace(/\{\{(siteName|siteDescription|year)\}\}/g, (_, name) => escape(values[name]))
          )
        : null
    ])
  );
}
async function published() {
  // Keep the original public layout available before DB setup or while disconnected.
  if (Layout.db.readyState !== 1) return resolve({});
  const doc = await Layout.findById("site").select("published").lean();
  return resolve(doc?.published);
}
module.exports = { SLOTS, cleanHtml, normalize, defaults, get, mutate, resolve, published };
