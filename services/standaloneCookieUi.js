"use strict";

const path = require("node:path");
const ejs = require("ejs");

const shared = path.join(__dirname, "../views/themes/default/shared");

/**
 * Native add-ons can own the homepage and return a complete standalone HTML
 * document, bypassing the Metronic container. Apply the same first-party
 * consent and JavaScript-disabled experience without rewriting installed
 * add-on packages, persisted profiles, or their native route contracts.
 */
async function decorate(html, data = {}) {
  if (typeof html !== "string" || !/<html(?:\s|>)/i.test(html)) return html;
  if (!/<head(?:\s|>)|<body(?:\s|>)/i.test(html)) return html;
  if (!/<\/head\s*>/i.test(html) || !/<\/body\s*>/i.test(html)) return html;
  if (/id=["']app-cookie-consent["']/i.test(html)) return html;

  const lang = data.lang === "en" ? "en" : "vi";
  const locals = { ...data, lang, i18n: data.i18n || { language: lang } };
  const [noJavaScript, preferences, headAssets, footerAssets] = await Promise.all([
    ejs.renderFile(path.join(shared, "javascript-required.ejs"), locals),
    ejs.renderFile(path.join(shared, "cookie-consent.ejs"), locals),
    ejs.renderFile(path.join(shared, "consent-assets.ejs"), { placement: "head" }),
    ejs.renderFile(path.join(shared, "consent-assets.ejs"), { placement: "footer" })
  ]);

  let output = html.replace(/<\/head\s*>/i, headAssets + "\n</head>");
  output = output.replace(/<body\b[^>]*>/i, match => match + "\n" + noJavaScript);
  output = output.replace(/<\/body\s*>/i, preferences + "\n" + footerAssets + "\n</body>");

  // Personal Profile and other independently rendered pages own their footers.
  // Make withdrawing consent possible on subsequent visits without repackaging
  // a versioned add-on already installed in production.
  if (!/data-cookie-settings/i.test(output)) {
    const link =
      '<a href="/privacy#cookie-settings" data-cookie-settings class="link-primary disable-smooth">' +
      (lang === "en" ? "Cookie settings" : "Cài đặt cookie") +
      "</a>";
    const footer = /(<nav\b[^>]*class=["'][^"']*\bfooter-legal-links\b[^"']*["'][^>]*>)([\s\S]*?)(<\/nav\s*>)/i;
    output = output.replace(
      footer,
      (_match, opening, inner, closing) => opening + inner + "\n" + link + "\n" + closing
    );
  }
  return output;
}

module.exports = { decorate };
