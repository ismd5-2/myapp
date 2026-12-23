/**
 * Registry các mảnh giao diện (section/modal) được phép nạp động qua AJAX.
 */
const AppError = require("./appError");
const view = require("./view");
const announcementTemplate = require("./announcementTemplate");
const i18n = require("./i18n");

const sections = new Map();
const modals = new Map();

function key(type, action) {
  return `${String(type || "").trim()}:${String(action || "").trim()}`;
}

function registerSection(type, action, definition) {
  sections.set(key(type, action), definition);
}

function registerModal(type, action, definition) {
  modals.set(key(type, action), definition);
}

async function resolveDefinition(registry, type, action, req) {
  const definition = registry.get(key(type, action));
  if (!definition) {
    throw new AppError(404, "errors.fragment_not_found");
  }
  if (definition.auth && !req.user) {
    throw new AppError(401, "errors.unauthorized");
  }
  if (
    definition.auth &&
    req.user?.accountControl?.forcePasswordChange === true &&
    !(String(type) === "settings" && String(action) === "security")
  ) {
    throw new AppError(403, "auth.password_change_required");
  }
  const data = definition.data ? await definition.data(req) : {};
  return { definition, data };
}

async function section(req, type, action) {
  const { definition, data } = await resolveDefinition(sections, type, action, req);
  return {
    id: view.fragmentId("section"),
    html: await view.renderSection(definition.view, view.commonData(req, { ...data, sectionData: req.body || {} }))
  };
}

async function modal(req, type, action) {
  const { definition, data } = await resolveDefinition(modals, type, action, req);
  const id = view.fragmentId("modal");
  return {
    id,
    html: await view.renderModal(
      definition.view,
      view.commonData(req, {
        ...data,
        modalData: { ...(req.body || {}), id },
        modalId: id
      })
    )
  };
}

// Registry replaces the old dynamic EJS path concatenation.
registerSection("settings", "profile", {
  view: "account/profile",
  auth: true
});

registerSection("settings", "security", {
  view: "account/security",
  auth: true
});

registerSection("settings", "notifications", {
  view: "account/notifications",
  auth: true
});

registerSection("settings", "activity", {
  view: "account/activity",
  auth: true
});

registerModal("home", "test", {
  view: "test"
});

registerModal("site", "announcement", {
  view: "site-announcement",
  data: async req => {
    const configs = globalThis.configs || {};
    const enabled = configs.site_announcement_enabled === true;
    const preview = req.user?.role === "admin" && req.body?.preview === true;
    if (!enabled && !preview) throw new AppError(404, "errors.fragment_not_found");
    const format = preview ? req.body?.format || "text" : configs.site_announcement_format || "text";
    if (!["text", "template"].includes(format)) throw new AppError(400, "admin.site_announcement_invalid");
    const content = preview ? String(req.body?.content || "") : String(configs.site_announcement_content || "");
    const lang = preview ? i18n.normalize(req.body?.language, req.lang) : req.lang;
    return {
      announcement: {
        language: lang,
        previewT: preview ? i18n.translator(lang) : null,
        format,
        document:
          format === "template"
            ? await require("./adminEditorPolicy").stored(() => announcementTemplate.render(content, lang))
            : "",
        title: preview ? String(req.body?.title || "") : String(configs.site_announcement_title || ""),
        content: preview ? String(req.body?.content || "") : String(configs.site_announcement_content || ""),
        version: Number(configs.site_announcement_version || 1) || 1,
        preview
      }
    };
  }
});

module.exports = {
  registerSection,
  registerModal,
  section,
  modal
};
