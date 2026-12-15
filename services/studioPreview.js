"use strict";

const { parseDocument, DomUtils } = require("htmlparser2");
const serialize = require("dom-serializer").default;
const view = require("./view");
const layout = require("./siteLayout");
const appearance = require("./appearance");

// Only the full, script-free frame uses this path. The iframe and response CSP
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

async function render({ draft, theme, lang }) {
  const t = require("./i18n").translator(lang);
  const title = t("pages.home_title");
  const context = { user: null, title };
  const sections = layout.resolve(draft, context);
  const siteLayout = {
    ...Object.fromEntries(Object.entries(sections).map(([key, html]) => [key, passive(html)])),
    design: draft.design,
    head: passive(appearance.variables(draft.head, draft, context), true)
  };
  // Construct fresh guest locals. Do not copy the administrator's request,
  // user, tokens, analytics identifiers or the published custom assets.
  const data = view.commonData(
    { lang, t, originalUrl: "/" },
    {
      title,
      siteLayout,
      studioFrame: {
        theme: theme === "dark" ? "dark" : "light",
        css: appearance.css(draft).replace(/<\/style/gi, "<\\/style")
      }
    }
  );
  return view.renderPageFull("home", data);
}

module.exports = { render };
