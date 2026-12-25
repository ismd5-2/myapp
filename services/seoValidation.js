const editorPolicy = require("./adminEditorPolicy");
const AppError = require("./appError");
const safeHttp = require("./cronHttp");
const MAX_BYTES = 128 * 1024;
const PRIVATE =
  /^\/(?:api|app|admin|auth|setup|profile|settings|wallet|shop|affiliate|r|files|notes|share|addons|login|register|logout|forgot-password|reset-password|change-language)(?:\/|$)/i;
// Native addon public routes are served under /share or under an addon child URL.
const PUBLIC_ADDON_TARGET = /^\/(?:share\/[^/]+(?:\/.*)?|addons\/(?!catalog\/|manage\/)[a-z][a-z0-9-]{2,49}\/.+)$/;
const invalid = () => {
  throw new AppError(400, "seo_manager.invalid");
};
function string(value = "", max = 500) {
  if (typeof value !== "string" || value.length > editorPolicy.cap(max) || /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))
    invalid();
  return value.trim();
}
function bool(value, fallback = true) {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") invalid();
  return value;
}
function object(value, keys) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(key => !keys.includes(key))
  )
    invalid();
  return value;
}
function path(value, { redirectTarget = false } = {}) {
  const raw = string(value, 500);
  if (!raw.startsWith("/") || raw.startsWith("//") || /[\\?#\s<>"']/.test(raw)) invalid();
  let decoded;
  try {
    decoded = decodeURIComponent(raw).normalize("NFC");
  } catch {
    invalid();
  }
  if (
    /[\\?#\s<>"'\0]/.test(decoded) ||
    decoded.startsWith("//") ||
    decoded.split("/").some(x => x === "." || x === "..")
  )
    invalid();
  const result = new URL(decoded, "https://validation.invalid").pathname;
  if (
    (PRIVATE.test(result) && !(redirectTarget && PUBLIC_ADDON_TARGET.test(result))) ||
    /\.(?:js|css|json|xml|txt|map|woff2?|ttf|ico)$/i.test(result)
  )
    invalid();
  return result;
}
function siteOrigin() {
  for (const value of [globalThis.configs?.site_url, process.env.APP_URL]) {
    try {
      const u = new URL(value);
      if (["https:", "http:"].includes(u.protocol) && !u.username && !u.password) return u.origin;
    } catch {}
  }
  return "";
}
function redirectDestination(value) {
  const raw = string(value, 2048);
  if (raw.startsWith("/")) return path(raw, { redirectTarget: true });
  if (!/^https?:\/\//i.test(raw) || /[\\\s<>"']/.test(raw)) invalid();
  try {
    const target = new URL(raw);
    const own = siteOrigin();
    if (own && target.hostname === new URL(own).hostname) {
      if (target.origin !== own || target.username || target.password || target.search || target.hash) invalid();
      return path(target.pathname, { redirectTarget: true });
    }
    const fragment = target.hash;
    target.hash = "";
    const destination = safeHttp.validateUrl(target.href);
    if (destination.hostname.endsWith(".")) invalid();
    return destination.href + fragment;
  } catch {
    invalid();
  }
}
function url(value, relative = true) {
  const raw = string(value, 2048);
  if (!raw) return "";
  if (relative && raw.startsWith("/") && !raw.startsWith("//") && !/[\\\r\n]/.test(raw)) return raw;
  let u;
  try {
    u = new URL(raw);
  } catch {
    invalid();
  }
  if (!["https:", "http:"].includes(u.protocol) || u.username || u.password || /[\r\n]/.test(raw)) invalid();
  return u.href;
}
function schema(value = null) {
  if (value === null || value === "") return null;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      invalid();
    }
  }
  if (value === null) return null;
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    JSON.stringify(value).length > editorPolicy.cap(16384)
  )
    invalid();
  function walk(item, depth = 0) {
    if (depth > 12) invalid();
    if (item === null || ["string", "boolean", "number"].includes(typeof item)) return;
    if (typeof item !== "object") invalid();
    if (Array.isArray(item) && item.length > editorPolicy.cap(100)) invalid();
    for (const [key, child] of Object.entries(item)) {
      if (["__proto__", "constructor", "prototype"].includes(key)) invalid();
      walk(child, depth + 1);
    }
  }
  walk(value);
  if (value["@context"] && !["https://schema.org", "http://schema.org"].includes(value["@context"])) invalid();
  return value;
}
function defaults() {
  return {
    enabled: false,
    global: {
      siteName: "",
      title: "",
      titleTemplate: "",
      description: "",
      keywords: "",
      author: "",
      image: "",
      twitterSite: "",
      twitterCard: "summary_large_image",
      index: true,
      follow: true,
      maxImagePreview: "large",
      locales: { vi: {}, en: {} }
    },
    pages: [],
    redirects: [],
    robots: "User-agent: *\nAllow: /\n",
    verification: { google: "", bing: "", yandex: "", pinterest: "", googleFile: "" },
    schema: { type: "none", name: "", logo: "", sameAs: [] }
  };
}
function metadata(source = {}) {
  object(source, [
    "title",
    "description",
    "keywords",
    "author",
    "image",
    "canonical",
    "ogTitle",
    "ogDescription",
    "ogType",
    "index",
    "follow",
    "schema",
    "alternates",
    "lastmod",
    "sitemap"
  ]);
  const value = Object.fromEntries(
    ["title", "description", "keywords", "author", "ogTitle", "ogDescription"].map(k => [
      k,
      string(source[k] || "", k === "title" ? 200 : 500)
    ])
  );
  value.image = url(source.image || "");
  value.canonical = url(source.canonical || "");
  value.ogType = source.ogType || "website";
  if (!["website", "article"].includes(value.ogType)) invalid();
  value.index = bool(source.index);
  value.follow = bool(source.follow);
  value.sitemap = bool(source.sitemap);
  value.schema = schema(source.schema);
  value.lastmod = string(source.lastmod || "", 30);
  if (
    value.lastmod &&
    (!/^\d{4}-\d{2}-\d{2}(?:T.*Z)?$/.test(value.lastmod) || !Number.isFinite(Date.parse(value.lastmod)))
  )
    invalid();
  if (value.lastmod && new Date(value.lastmod).toISOString().slice(0, 10) !== value.lastmod.slice(0, 10)) invalid();
  if (!Array.isArray(source.alternates || []) || (source.alternates || []).length > editorPolicy.cap(20)) invalid();
  value.alternates = (source.alternates || []).map(x => {
    object(x, ["lang", "url"]);
    const lang = string(x.lang, 30);
    if (!/^(?:x-default|[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)$/.test(lang)) invalid();
    const href = url(x.url);
    if (!href) invalid();
    return { lang, url: href };
  });
  if (new Set(value.alternates.map(x => x.lang)).size !== value.alternates.length) invalid();
  return value;
}
function normalize(source) {
  object(source, ["enabled", "global", "pages", "redirects", "robots", "verification", "schema"]);
  const base = defaults();
  const g = object(source.global || {}, [
    "siteName",
    "title",
    "titleTemplate",
    "description",
    "keywords",
    "author",
    "image",
    "twitterSite",
    "twitterCard",
    "index",
    "follow",
    "maxImagePreview",
    "locales"
  ]);
  const global = Object.fromEntries(
    ["siteName", "title", "titleTemplate", "description", "keywords", "author"].map(k => [
      k,
      string(g[k] || "", k === "description" ? 500 : 200)
    ])
  );
  if (
    global.titleTemplate &&
    (!global.titleTemplate.includes("{title}") || /\{(?!title\}|siteName\})/.test(global.titleTemplate))
  )
    invalid();
  global.image = url(g.image || "");
  global.twitterSite = string(g.twitterSite || "", 30);
  if (global.twitterSite && !/^@[a-zA-Z0-9_]{1,15}$/.test(global.twitterSite)) invalid();
  global.twitterCard = g.twitterCard || "summary_large_image";
  global.maxImagePreview = g.maxImagePreview || "large";
  if (
    !["summary", "summary_large_image"].includes(global.twitterCard) ||
    !["none", "standard", "large"].includes(global.maxImagePreview)
  )
    invalid();
  global.index = bool(g.index);
  global.follow = bool(g.follow);
  const tags = new Set(["vi", "en", ...Object.keys(g.locales || {})]);
  for (const tag of tags) if (require("./languageTags").canonical(tag) !== tag) invalid();
  const locales = object(g.locales || { vi: {}, en: {} }, [...tags]);
  global.locales = Object.fromEntries(
    [...tags].map(lang => {
      const v = object(locales[lang] || {}, ["title", "description"]);
      return [lang, { title: string(v.title || "", 200), description: string(v.description || "", 500) }];
    })
  );
  if (
    !Array.isArray(source.pages || []) ||
    (source.pages || []).length > editorPolicy.cap(100) ||
    !Array.isArray(source.redirects || []) ||
    (source.redirects || []).length > editorPolicy.cap(100)
  )
    invalid();
  const pages = (source.pages || []).map(p => {
    object(p, [
      "path",
      "title",
      "description",
      "keywords",
      "author",
      "image",
      "canonical",
      "ogTitle",
      "ogDescription",
      "ogType",
      "index",
      "follow",
      "schema",
      "alternates",
      "lastmod",
      "sitemap"
    ]);
    return { path: path(p.path), ...metadata(Object.fromEntries(Object.entries(p).filter(([k]) => k !== "path"))) };
  });
  if (new Set(pages.map(p => p.path.toLowerCase())).size !== pages.length) invalid();
  const redirects = (source.redirects || []).map(r => {
    object(r, ["from", "to", "status"]);
    const from = path(r.from),
      to = redirectDestination(r.to),
      status = r.status || 301;
    if (from === to || ![301, 302, 307, 308].includes(status)) invalid();
    return { from, to, status };
  });
  if (new Set(redirects.map(r => r.from)).size !== redirects.length) invalid();
  const graph = new Map(redirects.map(r => [r.from, r.to]));
  for (const start of graph.keys()) {
    let at = start;
    const seen = new Set();
    while (graph.has(at)) {
      if (seen.has(at) || seen.size >= 10) invalid();
      seen.add(at);
      at = graph.get(at);
    }
  }
  const robots = string(source.robots ?? base.robots, 8192);
  let agent = false;
  for (const line of robots.split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith("#")) continue;
    const m = /^(User-agent|Allow|Disallow|Crawl-delay):\s*(.*)$/i.exec(s);
    if (!m) invalid();
    if (m[1].toLowerCase() === "user-agent") {
      if (!/^[a-zA-Z0-9_*.-]{1,100}$/.test(m[2])) invalid();
      agent = true;
    } else if (!agent) invalid();
    else if (m[1].toLowerCase() === "crawl-delay") {
      if (!/^\d{1,3}$/.test(m[2])) invalid();
    } else if (m[2] && (!m[2].startsWith("/") || /[\\\r\n]/.test(m[2]))) invalid();
  }
  if (!agent) invalid();
  const v = object(source.verification || base.verification, Object.keys(base.verification));
  const verification = Object.fromEntries(Object.keys(base.verification).map(k => [k, string(v[k] || "", 500)]));
  for (const [k, vv] of Object.entries(verification))
    if (vv && !(k === "googleFile" ? /^google[a-f0-9]{8,64}\.html$/ : /^[a-zA-Z0-9_.=-]{1,500}$/).test(vv)) invalid();
  const s = object(source.schema || base.schema, ["type", "name", "logo", "sameAs"]);
  const data = {
    type: s.type || "none",
    name: string(s.name || "", 200),
    logo: url(s.logo || ""),
    sameAs: s.sameAs || []
  };
  if (
    !["none", "Person", "Organization", "LocalBusiness"].includes(data.type) ||
    !Array.isArray(data.sameAs) ||
    data.sameAs.length > editorPolicy.cap(20)
  )
    invalid();
  data.sameAs = data.sameAs.map(u => url(u, false));
  if (data.type !== "none" && !data.name) invalid();
  const value = {
    enabled: bool(source.enabled, false),
    global,
    pages,
    redirects,
    robots: robots + "\n",
    verification,
    schema: data
  };
  if (Buffer.byteLength(JSON.stringify(value)) > editorPolicy.cap(MAX_BYTES))
    throw new AppError(413, "seo_manager.too_large");
  return value;
}
module.exports = { defaults, normalize, metadata, path, url, schema, string, siteOrigin, PRIVATE, MAX_BYTES };
