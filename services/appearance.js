/** Appearance data shared by publishing, public rendering and the visual editor. */
const AppError = require("./appError");
const { checkSource } = require("./studioSnapshots");
const escape = value =>
  String(value ?? "").replace(
    /[&<>"']/g,
    c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
const CSP_KEYS = ["script", "style", "img", "font", "connect", "frame", "media", "form"];
function defaults() {
  return {
    css: "",
    js: "",
    head: "",
    pages: [],
    systemPages: require("./systemPageAppearance").defaults(),
    legalPages: Object.fromEntries(["about", "terms", "privacy"].map(key => [key, { vi: "", en: "" }])),
    navigation: [],
    design: {
      primary: "#1b84ff",
      background: "",
      color: "",
      font: "",
      radius: "",
      width: "",
      bodyClass: "",
      toolbar: true,
      csp: {}
    }
  };
}
function text(value) {
  if (typeof value !== "string") throw new AppError(400, "layout.invalid");
  return value;
}
function href(value) {
  const url = text(value).trim();
  if (!/^(\/(?!\/)|https?:\/\/|mailto:|tel:|#)/i.test(url) || /[\u0000-\u001f]/.test(url))
    throw new AppError(400, "layout.invalid");
  return url;
}
function sources(input = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(k => !CSP_KEYS.includes(k))
  )
    throw new AppError(400, "layout.invalid");
  return Object.fromEntries(
    Object.entries(input).map(([key, entries]) => {
      if (
        !Array.isArray(entries) ||
        entries.some(
          item =>
            typeof item !== "string" ||
            !/^(https?:\/\/[a-z0-9*._:-]+(?:\/[a-z0-9._~%/*-]*)?|https?:|data:|blob:)$/.test(item)
        )
      )
        throw new AppError(400, "layout.invalid");
      return [key, [...new Set(entries)]];
    })
  );
}
function normalizeLegalPages(input = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(key => !["about", "terms", "privacy"].includes(key))
  )
    throw new AppError(400, "layout.invalid");
  const cleanHtml = require("./siteLayout").cleanHtml;
  return Object.fromEntries(
    ["about", "terms", "privacy"].map(key => {
      const translations = input[key] ?? {};
      if (
        !translations ||
        typeof translations !== "object" ||
        Array.isArray(translations) ||
        Object.keys(translations).some(lang => !["vi", "en"].includes(lang))
      )
        throw new AppError(400, "layout.invalid");
      return [key, Object.fromEntries(["vi", "en"].map(lang => [lang, cleanHtml(translations[lang] ?? "")]))];
    })
  );
}
const colorKeys = ["primary", "background", "color"];
function expandHex(value) {
  if (typeof value !== "string" || !/^#(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(value)) return "";
  const hex = value.slice(1).toLowerCase();
  return "#" + (hex.length < 5 ? hex.replace(/./g, "$&$&") : hex);
}
function normalize(input, section) {
  const base = defaults();
  const design = { ...base.design, ...input.design };
  for (const key of colorKeys) {
    if (design[key] === "") continue;
    design[key] = expandHex(design[key]);
    if (!design[key]) throw new AppError(400, "layout.invalid");
  }
  for (const key of ["width", "radius"])
    if (typeof design[key] !== "string" || (design[key] && !/^\d+(?:\.\d+)?(?:px|rem|em|%|vw)$/.test(design[key])))
      throw new AppError(400, "layout.invalid");
  if (typeof design.font !== "string" || /[{};<>]/.test(design.font)) throw new AppError(400, "layout.invalid");
  design.bodyClass = text(design.bodyClass);
  design.toolbar = design.toolbar !== false;
  design.csp = sources(design.csp);
  const navigation = input.navigation ?? [];
  if (!Array.isArray(navigation)) throw new AppError(400, "layout.invalid");
  const menu = navigation.map(item => ({
    label: text(item?.label),
    href: href(item?.href),
    newTab: item?.newTab === true
  }));
  const pages = input.pages ?? [];
  if (!Array.isArray(pages)) throw new AppError(400, "layout.invalid");
  const slugs = new Set();
  const normalizedPages = pages.map(item => {
    if (!item || typeof item.slug !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(item.slug) || slugs.has(item.slug))
      throw new AppError(400, "layout.invalid");
    slugs.add(item.slug);
    return {
      ...section(item),
      slug: item.slug,
      title: text(item.title),
      description: text(item.description || ""),
      visibility: item.visibility === "authenticated" ? "authenticated" : "public"
    };
  });
  return {
    css: checkSource(input.css ?? "", "CSS"),
    js: checkSource(input.js ?? "", "JS"),
    head: checkSource(input.head ?? "", "HTML"),
    design,
    navigation: menu,
    systemPages: require("./systemPageAppearance").normalize(input.systemPages ?? {}, value =>
      require("./siteLayout").cleanHtml(value)
    ),
    legalPages: normalizeLegalPages(input.legalPages ?? {}),
    pages: normalizedPages
  };
}
// Shared by the public route and the isolated Studio frame. Never return
// restricted page content to the anonymous renderer.
function selectPage(project, slug, user) {
  const page = project.pages?.find(item => item.slug === slug && item.enabled);
  if (!page) return { status: "missing" };
  if (page.visibility === "authenticated" && !user) return { status: "login" };
  return { status: "visible", page };
}
function variables(html, project, context = {}) {
  const c = globalThis.configs || {};
  const values = {
    siteName: c.app_name || process.env.APP_NAME || "ISMD5",
    siteDescription: c.siteDescription || "",
    year: new Date().getFullYear(),
    logo: c.site_logo || "/media/logos/logo-2.svg",
    pageTitle: context.title || "",
    userName: context.user?.name || "",
    accountUrl: context.user ? "/profile" : "/auth/login"
  };
  const menu = (project.navigation || [])
    .map(
      item =>
        `<a class="nav-link" href="${escape(item.href)}"${item.newTab ? ' target="_blank" rel="noopener noreferrer"' : ""}>${escape(item.label)}</a>`
    )
    .join("");
  return String(html || "").replace(
    /\{\{(siteName|siteDescription|year|logo|pageTitle|userName|accountUrl|navigation)\}\}/g,
    (_, key) => (key === "navigation" ? menu : escape(values[key]))
  );
}
function css(project) {
  const d = { ...defaults().design, ...project?.design };
  let style = ":root{";
  // Published layouts from before normalization can still contain short HEX.
  for (const key of colorKeys) d[key] = expandHex(d[key]);
  if (d.primary)
    style += `--bs-primary:${d.primary};--bs-primary-rgb:${parseInt(d.primary.slice(1, 3), 16)},${parseInt(d.primary.slice(3, 5), 16)},${parseInt(d.primary.slice(5, 7), 16)};`;
  if (d.radius) style += `--bs-border-radius:${d.radius};`;
  style +=
    "}body{" +
    (d.background ? `background:${d.background};` : "") +
    (d.color ? `color:${d.color};` : "") +
    (d.font ? `font-family:${d.font};` : "") +
    "}";
  if (d.width) style += `.app-container{max-width:${d.width};margin-inline:auto}`;
  return style + "\n" + (project?.css || "");
}
function codeChanged(next, previous) {
  if (require("./systemPageAppearance").codeChanged(next.systemPages, previous?.systemPages)) return true;
  if (["css", "js", "head"].some(key => next[key] !== previous?.[key])) return true;
  if (JSON.stringify(next.design?.csp) !== JSON.stringify(previous?.design?.csp)) return true;
  return (
    ["header", "footer", "homepage"].some(
      key => next[key]?.mode === "full" && (previous?.[key]?.mode !== "full" || next[key].html !== previous[key].html)
    ) ||
    (next.pages || []).some(item => {
      const old = previous?.pages?.find(old => old.slug === item.slug);
      return item.mode === "full" && (old?.mode !== "full" || old.html !== item.html);
    })
  );
}
module.exports = {
  selectPage,
  defaults,
  normalize,
  normalizeLegalPages,
  sources,
  variables,
  css,
  codeChanged,
  escape,
  CSP_KEYS
};
