const validation = require("./seoValidation");
const escape = value =>
  String(value ?? "").replace(
    /[&<>"']/g,
    c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
const decode = value =>
  String(value || "").replace(/&#(\d+);|&#x([a-f0-9]+);|&(amp|lt|gt|quot|apos);/gi, (_, n, h, k) =>
    n || h
      ? String.fromCodePoint(Math.min(0x10ffff, parseInt(n || h, h ? 16 : 10)))
      : { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[k.toLowerCase()]
  );
const origin = validation.siteOrigin;
function attributes(tag) {
  const out = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g))
    out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4]);
  return out;
}
function tokens(head, visit) {
  return head.replace(
    /<script\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/script\s*>|<style\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/style\s*>|<title\b[^>]*>[\s\S]*?<\/title\s*>|<(?:meta|link)\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi,
    tag => visit(tag)
  );
}
function readHtml(html) {
  const head = /<head\b[^>]*>([\s\S]*?)<\/head\s*>/i.exec(html)?.[1] || "";
  const data = { title: "", description: "", canonical: "", robots: "", meta: {} };
  tokens(head, tag => {
    if (/^<title/i.test(tag)) data.title = decode(tag.replace(/^<title[^>]*>|<\/title\s*>$/gi, ""));
    if (/^<meta/i.test(tag)) {
      const a = attributes(tag),
        key = (a.name || a.property || "").toLowerCase();
      data.meta[key] = a.content || "";
    }
    if (/^<link/i.test(tag)) {
      const a = attributes(tag);
      if (a.rel === "canonical") data.canonical = a.href || "";
    }
    return tag;
  });
  data.description = data.meta.description || "";
  data.robots = data.meta.robots || "";
  return data;
}
function resolve(config, path = "/", lang = "vi", fallback = {}) {
  const g = config.global,
    p = config.pages.find(x => x.path === path) || {},
    locale = Object.assign(
      {},
      ...require("./languageTags")
        .parents(lang)
        .reverse()
        .map(tag => Object.fromEntries(Object.entries(g.locales[tag] || {}).filter(([, text]) => text)))
    );
  const siteName = g.siteName || globalThis.configs?.app_name || process.env.APP_NAME || "";
  const raw = p.title || locale.title || g.title || fallback.title || siteName;
  const title = g.titleTemplate
    ? g.titleTemplate.replace(/\{(title|siteName)\}/g, (_, key) => (key === "title" ? raw : siteName))
    : raw;
  const description = p.description || locale.description || g.description || fallback.description || "";
  const canonical = new URL(p.canonical || path, origin() || "https://localhost").href;
  const image = p.image || g.image;
  return {
    path,
    title,
    description,
    canonical,
    siteName,
    image: image ? new URL(image, origin() || "https://localhost").href : "",
    keywords: p.keywords || g.keywords,
    author: p.author || g.author,
    ogTitle: p.ogTitle || title,
    ogDescription: p.ogDescription || description,
    ogType: p.ogType || "website",
    index: g.index !== false && p.index !== false,
    follow: g.follow !== false && p.follow !== false,
    twitterCard: g.twitterCard,
    twitterSite: g.twitterSite,
    maxImagePreview: g.maxImagePreview,
    alternates: (p.alternates || []).map(x => ({ ...x, url: new URL(x.url, origin() || "https://localhost").href })),
    schema: p.schema || null,
    locale: require("./languageTags").formatLocale(lang).replaceAll("-", "_")
  };
}
function structured(config, meta) {
  const graph = [];
  const base = origin();
  const s = config.schema;
  if (meta.siteName)
    graph.push({ "@type": "WebSite", "@id": base + "/#website", url: base + "/", name: meta.siteName });
  if (s.type !== "none")
    graph.push({
      "@type": s.type,
      "@id": base + "/#identity",
      name: s.name,
      url: base + "/",
      ...(s.logo ? { logo: new URL(s.logo, base).href } : {}),
      ...(s.sameAs.length ? { sameAs: s.sameAs } : {})
    });
  if (meta.schema) graph.push({ ...meta.schema });
  if (!graph.length) return "";
  return JSON.stringify({ "@context": "https://schema.org", "@graph": graph }).replace(
    /[<>&\u2028\u2029]/g,
    c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")
  );
}
function head(config, meta, nonce = "") {
  const tags = [
    "<title>" + escape(meta.title) + "</title>",
    '<link rel="canonical" href="' + escape(meta.canonical) + '">'
  ];
  const named = {
    description: meta.description,
    keywords: meta.keywords,
    author: meta.author,
    robots:
      (meta.index ? "index" : "noindex") +
      ", " +
      (meta.follow ? "follow" : "nofollow") +
      ", max-image-preview:" +
      meta.maxImagePreview,
    "twitter:card": meta.twitterCard,
    "twitter:site": meta.twitterSite,
    "twitter:title": meta.ogTitle,
    "twitter:description": meta.ogDescription,
    "twitter:image": meta.image,
    "google-site-verification": config.verification.google,
    "msvalidate.01": config.verification.bing,
    "yandex-verification": config.verification.yandex,
    "p:domain_verify": config.verification.pinterest
  };
  for (const [name, content] of Object.entries(named))
    if (content) tags.push('<meta name="' + name + '" content="' + escape(content) + '">');
  for (const [name, content] of Object.entries({
    title: meta.ogTitle,
    description: meta.ogDescription,
    url: meta.canonical,
    site_name: meta.siteName,
    type: meta.ogType,
    image: meta.image,
    locale: meta.locale
  }))
    if (content) tags.push('<meta property="og:' + name + '" content="' + escape(content) + '">');
  for (const x of meta.alternates)
    tags.push('<link rel="alternate" hreflang="' + escape(x.lang) + '" href="' + escape(x.url) + '">');
  const data = structured(config, meta);
  if (data)
    tags.push('<script type="application/ld+json" data-seo-schema nonce="' + escape(nonce) + '">' + data + "</script>");
  return tags.join("\n");
}
function applyHtml(html, config, path, lang, nonce) {
  if (!config.enabled || typeof html !== "string" || html.length > 2 * 1024 * 1024) return html;
  const match = /<head\b[^>]*>([\s\S]*?)<\/head\s*>/i.exec(html);
  if (!match) return html;
  const meta = resolve(config, path, lang, readHtml(html));
  const managed = new Set([
    "description",
    "keywords",
    "author",
    "robots",
    "google-site-verification",
    "msvalidate.01",
    "yandex-verification",
    "p:domain_verify"
  ]);
  const clean = tokens(match[1], tag => {
    if (/^<title/i.test(tag)) return "";
    if (/^<script/i.test(tag) && /\bdata-seo-schema\b/.test(tag)) return "";
    if (/^<meta/i.test(tag)) {
      const a = attributes(tag),
        key = (a.name || a.property || "").toLowerCase();
      if (managed.has(key) || key.startsWith("og:") || key.startsWith("twitter:")) return "";
    }
    if (/^<link/i.test(tag)) {
      const a = attributes(tag);
      if (a.rel === "canonical" || (a.rel === "alternate" && a.hreflang)) return "";
    }
    return tag;
  });
  return html.replace(
    match[0],
    () => match[0].slice(0, match[0].indexOf(">") + 1) + clean + "\n" + head(config, meta, nonce) + "\n</head>"
  );
}
function sitemap(config) {
  const base = origin();
  const redirects = new Set(config.enabled ? config.redirects.map(x => x.from) : []);
  const entries = config.enabled
    ? [
        config.pages.find(x => x.path === "/") || { path: "/", index: true, sitemap: true },
        ...config.pages.filter(x => x.path !== "/")
      ]
    : [{ path: "/" }];
  const seen = new Set();
  const rows = entries
    .filter(
      p =>
        !seen.has(p.path) &&
        seen.add(p.path) &&
        !redirects.has(p.path) &&
        (!config.enabled || (config.global.index && p.index !== false && p.sitemap !== false))
    )
    .filter(p => !p.canonical || new URL(p.canonical, base).href === new URL(p.path, base).href)
    .map(
      p =>
        "<url><loc>" +
        escape(base + p.path) +
        "</loc>" +
        (p.lastmod ? "<lastmod>" + escape(p.lastmod) + "</lastmod>" : "") +
        (p.alternates || [])
          .map(
            x =>
              '<xhtml:link rel="alternate" hreflang="' +
              escape(x.lang) +
              '" href="' +
              escape(new URL(x.url, base).href) +
              '"/>'
          )
          .join("") +
        "</url>"
    );
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">' +
    rows.join("") +
    "</urlset>\n"
  );
}
module.exports = { origin, attributes, readHtml, resolve, head, applyHtml, sitemap, escape, decode };
