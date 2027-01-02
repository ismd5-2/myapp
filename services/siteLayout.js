const editorPolicy = require("./adminEditorPolicy");
/** Editable HTML fragments are data, never EJS or executable server templates. */
const sanitize = require("sanitize-html");
const crypto = require("node:crypto");
const Layout = require("../models/SiteLayout");
const Version = require("../models/SiteLayoutVersion");
const appearance = require("./appearance");
const blocks = require("./studioBlocks");
const customCode = require("./customCode");
const config = require("./config");
const logger = require("./logger");
const snapshots = require("./studioSnapshots");
const limitDocument = require("./studioDocumentHistory").assertFits;
const AppError = require("./appError");
const SLOTS = ["header", "footer", "homepage"];
const MAX_HTML = snapshots.sourceLimit;
const cssSize = [/^\d{1,3}(px|rem|em|%)$/];
function cleanHtml(source) {
  if (typeof source !== "string") throw new AppError(400, "layout.invalid");
  if (Buffer.byteLength(source) > MAX_HTML)
    throw new AppError(413, "layout.fragment_too_large", { limit: MAX_HTML / 1024 ** 2 });
  if (source.includes("<%")) throw new AppError(400, "layout.no_template_code");
  const cleaned = sanitize(source, {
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
        /^sb-(?:grid|flex|(?:xs|md|lg)-(?:[1-9]|1[0-2]|gap-(?:[0-9]|10)|column|row|hide|show))$/,
        /^(card-bordered|h-100|g-4|border-top|bg-light-(?:primary|success)|container(-fluid)?|row|col(-(?:sm|md|lg|xl))?(-(?:[1-9]|1[0-2]|auto))?|card(-body|-header|-title|-footer)?|d-(flex|block|grid|none)|flex-(wrap|column|row)|align-items-(center|start|end)|justify-content-(center|between|start|end)|text-(start|center|end|break|muted|primary|gray-[1-9]00)|fw-(bold|normal|semibold)|fs-[1-7]|btn(-sm|-primary|-secondary|-light|-light-primary)?|rounded(-[0-9])?|border|shadow-sm|w-(100|auto)|(?:m|p)[tbsexy]?-[0-9]|gap-[0-9])$/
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
  if (Buffer.byteLength(cleaned) > MAX_HTML)
    throw new AppError(413, "layout.fragment_too_large", { limit: MAX_HTML / 1024 ** 2 });
  return cleaned;
}
function section(input) {
  if (!input || typeof input.enabled !== "boolean" || typeof input.html !== "string")
    throw new AppError(400, "layout.invalid");
  return input.mode === "full"
    ? { enabled: input.enabled, html: snapshots.checkSource(input.html, "HTML"), mode: "full" }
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
  return assemble(await Layout.findById("site").lean());
}
let liveSnapshot;
function openPublished(value) {
  if (!snapshots.isStored(value)) {
    liveSnapshot = null;
    return Promise.resolve(value);
  }
  if (liveSnapshot?.id !== value.bundle) {
    const id = value.bundle;
    const content = snapshots.open(value).catch(error => {
      if (liveSnapshot?.id === id) liveSnapshot = null;
      throw error;
    });
    liveSnapshot = { id, content };
  }
  return liveSnapshot.content;
}
async function withActors(entries) {
  const ids = [...new Set(entries.map(item => String(item.actor || "")).filter(id => /^[0-9a-f]{24}$/i.test(id)))];
  if (!ids.length) return entries;
  const users = await require("../models/User")
    .find({ _id: { $in: ids } })
    .select("name")
    .lean();
  const names = new Map(users.map(user => [String(user._id), user.name]));
  return entries.map(item => ({ ...item, actorName: names.get(String(item.actor)) || "" }));
}
async function assemble(doc) {
  const published = await openPublished(doc?.published);
  const draft =
    snapshots.isStored(doc?.draft) && doc.draft.bundle === doc?.published?.bundle
      ? published
      : await snapshots.open(doc?.draft);
  const oldCode = !draft?.css && !published?.css ? await customCode.getAll() : {};
  const base = { ...defaults(), css: oldCode.css || "", js: oldCode.js || "" };
  const history = await Version.find({}).sort({ createdAt: -1, _id: -1 }).limit(20).select("-layout").lean();
  return {
    _id: "site",
    revision: 0,
    ...doc,
    componentWrites: process.env.STUDIO_COMPONENTS_READ_ONLY !== "1",
    blockWrites: !blocks.readonly(),
    sourceLimits: { fragment: MAX_HTML, code: snapshots.sourceLimit },
    draft: {
      ...base,
      ...draft,
      systemPages: { ...base.systemPages, ...draft?.systemPages },
      legalPages: Object.fromEntries(
        Object.entries(base.legalPages).map(([key, values]) => [key, { ...values, ...draft?.legalPages?.[key] }])
      )
    },
    published: {
      ...base,
      ...published,
      systemPages: { ...base.systemPages, ...published?.systemPages },
      legalPages: Object.fromEntries(
        Object.entries(base.legalPages).map(([key, values]) => [key, { ...values, ...published?.legalPages?.[key] }])
      )
    },
    history: await withActors(
      [
        ...history.map(item => ({
          id: item._id,
          at: item.createdAt,
          actor: item.actor,
          note: item.note,
          revision: item.revision
        })),
        ...(doc?.history || [])
      ].slice(0, 20)
    )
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
  return withActors(await Version.find(query).sort({ createdAt: -1, _id: -1 }).limit(50).select("-layout").lean());
}
async function historicalLayout(id) {
  if (typeof id !== "string" || !id || id.length > 128) throw new AppError(404, "layout.version_missing");
  const old = await Version.findById(id).select("layout").lean();
  const snapshot =
    old?.layout ||
    (await Layout.findById("site").select("history").lean())?.history?.find(item => item.id === id)?.layout;
  if (!snapshot) throw new AppError(404, "layout.version_missing");
  return { ...defaults(), ...(await snapshots.open(snapshot)) };
}
async function checkedPublication(draft) {
  const published = normalize(draft);
  await require("./systemPageAppearance").validateCode(published.systemPages);
  await Promise.all([
    require("./contactPage").validateCode(published.contact),
    customCode.format("css", published.css, { limit: false, checkOnly: true }),
    customCode.format("js", published.js, { limit: false, checkOnly: true })
  ]);

  return published;
}
async function candidate(input, state) {
  if (!input.theme) return state.draft;
  const { id, version } = input.theme;
  const themes = require("./studioThemes");
  if (input.confirmTheme !== id + "." + version) throw new AppError(400, "layout.invalid");
  if (!themes.writable() || process.env.STUDIO_THEME_ACTIVATION_DISABLED === "1")
    throw new AppError(409, "studio_pro.theme_changed");
  return (await themes.verify(id, version)).draft;
}
async function mutate(input, actor, action, worker = null) {
  if (!Number.isSafeInteger(input?.revision) || input.revision < 0) throw new AppError(400, "layout.invalid");
  const stored = await Layout.findById("site").lean();
  const doc = await assemble(stored);
  if (doc.revision !== input.revision) throw new AppError(409, "layout.conflict");
  let review = null;
  let draft = doc.draft,
    published = doc.published,
    version = null;
  if (action === "save") {
    draft = normalize(input.draft);
    blocks.guard(doc.draft, draft, input.replaceBlockPages);
  } else if (action === "restore") {
    draft = normalize(await historicalLayout(input.id));
    if (blocks.readonly()) blocks.guard(doc.draft, draft);
  } else if (action === "publish") {
    published = await checkedPublication(await candidate(input, doc));
    review = await require("./studioReviews").authorize(doc, input, published);
    version = {
      _id: crypto.randomUUID(),
      revision: doc.revision,
      theme: doc.activeTheme || null,
      actor,
      note: String(input.note || ""),
      layout: snapshots.isStored(stored?.published) ? stored.published : doc.published
    };
  } else throw new AppError(400, "layout.invalid");
  let committed = false;
  let writtenVersion = false;
  try {
    const result = await snapshots.transaction(
      [stored?.draft, stored?.published],
      [draft, published, version?.layout],
      async session => {
        const nextDraft =
          action === "publish" && snapshots.isStored(stored?.draft)
            ? stored.draft
            : await snapshots.pack(draft, session);
        const nextPublished =
          action === "publish"
            ? !input.theme && snapshots.isStored(nextDraft)
              ? nextDraft
              : await snapshots.pack(published, session)
            : snapshots.isStored(stored?.published)
              ? stored.published
              : await snapshots.pack(published, session);
        for (const old of doc.history.filter(item => item.layout))
          await Version.updateOne(
            { _id: old.id },
            { $setOnInsert: { revision: 0, actor: old.actor, layout: old.layout, createdAt: old.at } },
            { upsert: true, session }
          );
        const next = {
          draft: nextDraft,
          published: nextPublished,
          history: [],
          ...(action !== "publish" ? { draftBy: actor } : {}),
          ...(action === "publish"
            ? {
                publicationRevision: doc.revision + 1,
                activeTheme: input.theme ? { id: input.theme.id, version: input.theme.version } : null
              }
            : {}),
          updatedBy: actor,
          revision: doc.revision + 1
        };
        limitDocument({ _id: "site", ...next });
        if (review) await require("./studioReviews").consume(review, session, next.revision, worker);
        if (version) {
          const entry = { ...version, layout: await snapshots.pack(version.layout, session) };
          if (session) await Version.create([entry], { session });
          else {
            await Version.create(entry);
            writtenVersion = true;
          }
        }
        worker?.assertLease?.();
        const result = await Layout.findOneAndUpdate(
          { _id: "site", revision: doc.revision },
          { $set: next },
          { returnDocument: "after", upsert: doc.revision === 0, runValidators: true, session }
        ).lean();
        if (!result) throw new AppError(409, "layout.conflict");
        // A restored version and the published version may both reference existing history.
        // Only a separately saved draft is known to be unreferenced after replacement.
        const draftUsedByVersion =
          snapshots.isStored(stored?.draft) &&
          (await Version.exists({ "layout.bundle": stored.draft.bundle }).session(session ?? null));
        await snapshots.retire(
          [stored?.draft],
          [nextDraft, nextPublished, stored?.published, draftUsedByVersion ? stored.draft : null],
          session
        );
        return result;
      },
      action === "publish" && (!!input.theme || !!review)
    );
    committed = true;
    if (review) await require("./studioReviews").notify({ ...review, status: "published" });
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
    if (writtenVersion && !committed) await Version.deleteOne({ _id: version._id }).catch(() => {});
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
  const doc =
    Layout.db.readyState === 1
      ? await Layout.findById("site").select("published revision publicationRevision").lean()
      : null;
  const project = (await openPublished(doc?.published)) || {};
  return {
    ...resolve(project, context),
    ...(context.contact ? { contact: appearance.contact(project, context) } : {}),
    head: appearance.variables(project.head, project, context),
    design: project.design || {},
    legalPages: appearance.normalizeLegalPages(project.legalPages || {}),
    publicationRevision: doc?.publicationRevision,
    revision: doc?.revision || 0
  };
}
async function publicProject() {
  if (Layout.db.readyState !== 1) return {};
  const doc = await Layout.findById("site").select("published").lean();
  return (await openPublished(doc?.published)) || {};
}
async function asset(type) {
  const project = await publicProject();
  if (type === "css" && project.design?.tokens) {
    const css = typeof project.css === "string" ? project.css : await customCode.read("css");
    return appearance.css({ ...project, css });
  }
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
  historicalLayout,
  checkedPublication,
  candidate,
  publicProject,
  asset
};
