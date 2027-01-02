"use strict";

const { parseDocument, DomUtils } = require("htmlparser2");
const serialize = require("dom-serializer").default;
const view = require("./view");
const layout = require("./siteLayout");
const appearance = require("./appearance");

// Shared shell markup stays passive. The iframe and response CSP
// still enforce the sandbox independently of the markup.
function passive(html, stylesOnly = false) {
  if (!html) return html;
  const doc = parseDocument(html);
  if (stylesOnly)
    return DomUtils.findAll(node => node.name === "style", doc.children)
      .map(node => serialize(node))
      .join("");
  const inactive = new Set(["script", "object", "embed", "iframe", "base", "meta", "link", "frame"]);
  const nodes = DomUtils.findAll(() => true, doc.children);
  for (const node of nodes) {
    if (inactive.has(node.name)) {
      DomUtils.removeElement(node);
      continue;
    }
    for (const key of Object.keys(node.attribs))
      if (/^on|^(?:autofocus|autoplay|formaction|ping)$/i.test(key)) delete node.attribs[key];
  }
  return serialize(doc.children, { encodeEntities: "utf8" });
}

async function render({ draft, theme, lang, slug, viewer, visual = false, slot, scripts = false }) {
  const contact = slot === "contact";
  const t = require("./i18n").translator(lang);
  const user = viewer === "member" ? { name: t("studio_pro.sample_member"), role: "user" } : null;
  const originalUrl = contact ? "/contact" : slug ? "/p/" + slug : "/";
  const selection = slug ? appearance.selectPage(draft, slug, user) : null;
  const title = contact
    ? t("contact_page.title")
    : !selection
      ? t("pages.home_title")
      : (selection.page?.title ?? t(selection.status === "login" ? "pages.login_title" : "errors.page_not_found"));
  const context = { user, title };
  const sections = layout.resolve(draft, context);
  const siteLayout = {
    ...Object.fromEntries(Object.entries(sections).map(([key, html]) => [key, passive(html)])),
    design: draft.design,
    head: passive(appearance.variables(draft.head, draft, context), true)
  };
  // Construct fresh simulation locals. Do not copy the administrator's request,
  // user, tokens, analytics identifiers or the published custom assets.
  const data = view.commonData(
    { lang, t, originalUrl, user },
    {
      title,
      pageDescription: selection?.page?.description,
      siteLayout,
      studioFrame: {
        theme: theme === "dark" ? "dark" : "light",
        css: appearance.css(draft).replace(/<\/style/gi, "<\\/style")
      }
    }
  );
  if (visual) {
    // Use the same isolated, local static origin in both captures.
    data.systemData.dynamicConfig.site_url = "";
    data.systemData.analytics.enabled = false;
  }
  if (contact) {
    const page = appearance.contact(draft, {
      ...context,
      t,
      lang,
      contactEmail: data.systemData.dynamicConfig.site_contact_email
    });
    if (!scripts) {
      page.html = passive(page.html);
      page.js = "";
    }
    siteLayout.contact = page;
    data.studioFrame.contactScripts = scripts;
    return view.renderPageFull("contact/content", data);
  }
  if (!selection) return view.renderPageFull("home", data);
  // Match view.content without sending a redirect or loading the live page.
  data.systemData.render_content = "addons/page";
  const body = selection.page
    ? passive(appearance.variables(selection.page.html, draft, context))
    : selection.status === "login"
      ? '<a data-studio-page="login" href="/auth/login?redirect=' +
        encodeURIComponent(originalUrl) +
        '">' +
        appearance.escape(title) +
        "</a>"
      : '<p data-studio-page="missing">' + appearance.escape(title) + "</p>";
  return view.renderLayout(body, data);
}

module.exports = { render };
