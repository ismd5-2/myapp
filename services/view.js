/**
 * Lớp render EJS: dựng dữ liệu chung cho view, map tên trang -> file template,
 * và chỉ cho phép render file nằm trong thư mục theme (chống path traversal).
 */
const AppError = require("./appError");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const ejs = require("ejs");
const navigation = require("./pageNavigation");
const registration = require("./registrationPolicy");
const siteTime = require("./siteTime");
const languageCountries = require("./languageCountries.json");

const preview = process.env.STAGING_SANDBOX === "true" && process.env.CODE_EDITOR_PREVIEW_SANDBOX === "true";
const cache = process.env.NODE_ENV === "production" && !preview;
const ROOT = preview ? "/seed/current/views" : path.join(__dirname, "..", "views");
const THEME = path.join(ROOT, "themes", "default");

function safeName(value) {
  return (
    typeof value === "string" && /^[a-zA-Z0-9/_-]+$/.test(value) && !value.includes("..") && !value.startsWith("/")
  );
}
function viewPath(group, name) {
  if (!safeName(name)) return null;
  const base = path.join(ROOT, group);
  const file = path.resolve(base, `${name}.ejs`);
  return file.startsWith(path.resolve(base) + path.sep) ? file : null;
}
function exists(group, name) {
  const file = viewPath(group, name);
  return Boolean(file && fs.existsSync(file));
}
function normalizeCopyright(value) {
  return String(value || "")
    .replace(/\bAll right(?:s)? reversed\b/gi, "All rights reserved.")
    .replace(/\bAll right reserved\b/gi, "All rights reserved.")
    .trim();
}

function siteConfig() {
  const c = globalThis.configs || {};
  const url = c.site_url || process.env.APP_URL || "";
  return {
    site_url: url === "/" ? "" : String(url).replace(/\/$/, ""),
    site_name: String(c.app_name || process.env.APP_NAME || "ISMD5").trim(),
    site_title: c.site_title || c.app_name || String(process.env.APP_NAME || "ISMD5").trim(),
    site_description:
      c.siteDescription || c.site_description || c.app_name || String(process.env.APP_NAME || "ISMD5").trim(),
    site_keywords: c.site_keywords || String(process.env.APP_NAME || "ISMD5").trim(),
    site_logo: c.site_logo || "/media/logos/logo-2.svg",
    site_contact_email: require("./siteSettings").publicContactEmail(c.site_public_contact_email),
    site_shortcut_icon: c.site_shortcut_icon || "/media/logos/favicon.ico",
    pwa_icon_version: Number(c.pwa_icon_version || 1) || 1,
    site_canonical: c.site_canonical || url || "/",
    site_font: c.site_font || "https://fonts.googleapis.com/css?family=Inter:300,400,500,600,700",
    site_og_locale: c.site_og_locale || "vi_VN",
    site_copyright:
      normalizeCopyright(c.site_copyright) || String(c.app_name || process.env.APP_NAME || "ISMD5").trim(),
    site_theme: ["light", "dark", "system"].includes(c.site_theme) ? c.site_theme : "system",
    site_page_loader: c.site_page_loader === "metronic" ? "metronic" : "skeleton",
    site_language: require("./i18n").normalize(c.site_language),
    ...siteTime.settings(),
    custom_code_version: Number(c.custom_code_version || 1) || 1,
    registration_enabled: registration.enabled(),
    site_announcement_enabled: c.site_announcement_enabled === true,
    site_announcement_version: Number(c.site_announcement_version || 1) || 1
  };
}
function languageOption({ code, name }) {
  // Use the same region and bundled flags as the language editor.
  const region = new Intl.Locale(code).maximize().region;
  const country = languageCountries[region];
  if (country?.[0]) return { code, name, flag: country[0] };
  const emoji = country ? String.fromCodePoint(...[...region].map(letter => 127397 + letter.charCodeAt(0))) : "🌐";
  return { code, name, emoji };
}

function legacyData(req, data = {}, renderContent = "home/content") {
  const t = req?.t || (key => key);
  const user = req?.user || null;
  return {
    siteLayout: {},
    formatDateTime: siteTime.formatDateTime,
    ...data,
    user,
    configs: globalThis.configs || {},
    languages: require("./i18n").languages().map(languageOption),
    lang: req?.lang || "vi",
    currentPath: req?.originalUrl || "/",
    t,
    csrfToken: req?.csrfToken ? req.csrfToken() : "",
    cspNonce: req?.cspNonce || "",
    cspScope: req?.res?.get?.("X-App-CSP-Scope") || null,
    realtimeAppsVisible:
      require("./realtimeApps/policy").configured && require("./realtimeApps/policy").permitted(user),
    adminGrants: require("./permissionEngine").effective(user).grants,
    i18n: { language: req?.lang || "vi", t, messages: {} },
    systemData: {
      dynamicConfig: { ...siteConfig(), ...(data.pageDescription ? { site_description: data.pageDescription } : {}) },
      systemConfig: {
        app: { lang: req?.lang || "vi" },
        pusher: { key: "", cluster: "" }
      },
      loggedin: Boolean(user),
      canAdmin: require("./adminPermissions").any(user),
      dataUser: user || {},
      analytics: {
        enabled: require("./analyticsToggle").enabled(),
        visitorId: req?.analytics?.visitorId || "",
        sessionId: req?.analytics?.sessionId || "",
        visitId: req?.analytics?.visitId || ""
      },
      render_content: renderContent
    }
  };
}
function commonData(req, data = {}) {
  return legacyData(req, data);
}
async function render(group, name, data = {}) {
  const file = viewPath(group, name);
  if (!file || !fs.existsSync(file)) throw new AppError(404, "errors.view_not_found");
  return ejs.renderFile(file, data, { cache });
}
const PAGE_MAP = {
  home: "home/content",
  profile: "account/content",
  settings: "account/settings",
  admin: "users/content",
  404: "error/404",
  500: "error/500",
  maintenance: "error/maintenance",
  setup: "setup/content"
};
const AUTH_MAP = {
  login: "auth/login",
  register: "auth/regsiter",
  "forgot-password": "auth/password-reset",
  "reset-password": "auth/password-reset",
  "verify-email": "emails/verify"
};
async function renderLegacyFile(name, data) {
  const file = path.resolve(THEME, `${name}.ejs`);
  if (!file.startsWith(THEME + path.sep) || !fs.existsSync(file)) throw new AppError(404, "errors.view_not_found");
  data = await require("./systemPageAppearance").presentation(name, data);
  const html = await ejs.renderFile(file, data, {
    root: THEME,
    views: [THEME],
    cache
  });
  return require("./systemPageAppearance").render(html, data);
}
async function renderPage(page, data = {}) {
  return renderLegacyFile(PAGE_MAP[page] || page, data);
}
async function renderSection(section, data = {}) {
  const map = {
    "account/profile": "account/info",
    "account/security": "account/settings",
    "account/activity": "account/activity"
  };
  return renderLegacyFile(map[section] || section, data);
}
async function renderModal(modal, data = {}) {
  const legacy = path.join(THEME, "modals", `${modal}.ejs`);
  return fs.existsSync(legacy)
    ? ejs.renderFile(legacy, data, { views: [THEME], cache })
    : renderLegacyFile("modals/default", data);
}
async function renderLayout(body, data = {}) {
  return ejs.renderFile(path.join(THEME, "container.ejs"), { ...data, body }, { views: [THEME], cache });
}
async function renderPageFull(page, data = {}) {
  if (page === "maintenance") return renderLegacyFile("error/maintenance", data);
  if (AUTH_MAP[page]) return renderLegacyFile(AUTH_MAP[page], data);
  const mapped = PAGE_MAP[page] || page;
  const legacy = { ...data, systemData: { ...data.systemData, render_content: mapped } };
  return ejs.renderFile(path.join(THEME, "container.ejs"), legacy, {
    views: [THEME],
    cache
  });
}
function page(pageName, title, options = {}) {
  return async (req, res, next) => {
    try {
      const resolvedTitle = typeof title === "function" ? await title(req) : title;
      let customData = typeof options === "function" ? await options(req) : options;
      if (customData && typeof customData === "object") {
        const resolved = {};
        for (const [key, value] of Object.entries(customData))
          resolved[key] = typeof value === "function" ? await value(req) : value;
        customData = resolved;
      }
      const mapped = PAGE_MAP[pageName] || AUTH_MAP[pageName] || pageName;
      const data = legacyData(req, { ...customData, title: resolvedTitle }, mapped);
      if (
        pageName !== "admin" &&
        !pageName.startsWith("wallet/") &&
        !pageName.startsWith("realtime/") &&
        !pageName.startsWith("shop/") &&
        !pageName.startsWith("affiliate/") &&
        !pageName.startsWith("support/") &&
        !pageName.startsWith("mobile/") &&
        !AUTH_MAP[pageName]
      )
        data.siteLayout = await require("./siteLayout").published({
          user: req.user,
          title: resolvedTitle,
          contact: mapped === "contact/content",
          t: data.t,
          lang: data.lang,
          contactEmail: data.systemData.dynamicConfig.site_contact_email
        });
      if (data.siteLayout?.publicationRevision)
        data.systemData.dynamicConfig.custom_code_version = data.siteLayout.publicationRevision;
      const standalone = Boolean(AUTH_MAP[pageName]) || pageName === "maintenance";
      const partial = navigation.fragment(req, res, !standalone && !["setup", "404", "500"].includes(pageName));
      data.appPageFragment = partial;
      const html = partial ? await renderPage(pageName, data) : await renderPageFull(pageName, data);
      return navigation.sendHtml(req, res, html, {
        partial,
        title: resolvedTitle,
        layout: standalone ? "standalone" : "metronic"
      });
    } catch (error) {
      next(error);
    }
  };
}
function fragmentId(prefix = "fragment") {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}
function content(title, options, renderer) {
  return async (req, res, next) => {
    try {
      const custom = typeof options === "function" ? await options(req) : options;
      const data = legacyData(
        req,
        { ...custom, title: typeof title === "function" ? await title(req) : title },
        "addons/page"
      );
      data.siteLayout = await require("./siteLayout").published({ user: req.user, title: data.title });
      if (data.siteLayout?.publicationRevision)
        data.systemData.dynamicConfig.custom_code_version = data.siteLayout.publicationRevision;
      const body = await renderer(data, req);
      const partial = navigation.fragment(req, res);
      return navigation.sendHtml(req, res, partial ? body : await renderLayout(body, data), {
        partial,
        title: data.title
      });
    } catch (error) {
      next(error);
    }
  };
}
module.exports = {
  exists,
  commonData,
  renderPage,
  renderSection,
  renderModal,
  renderLayout,
  renderPageFull,
  fragmentId,
  page,
  content
};
