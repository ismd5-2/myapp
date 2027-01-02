"use strict";

const path = require("node:path");
const ejs = require("ejs");
const i18n = require("./i18n");

const shared = path.join(__dirname, "../views/themes/default/shared");
const i18nScript = /<script\b[^>]*\bsrc=["']\/js\/i18n\.js(?:\?[^"']*)?["']/i;
const consentScript = /<script\b[^>]*\bsrc=["']\/js\/cookie-consent\.js(?:\?[^"']*)?["']/i;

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
  if (consentScript.test(html) || /id=["']app-cookie-consent["']/i.test(html)) return html;

  const lang = data.lang || "vi";
  const locals = { ...data, lang, i18n: data.i18n || { language: lang } };
  const [noJavaScript, headAssets, footerAssets] = await Promise.all([
    ejs.renderFile(path.join(shared, "javascript-required.ejs"), locals),
    ejs.renderFile(path.join(shared, "consent-assets.ejs"), { placement: "head" }),
    ejs.renderFile(path.join(shared, "consent-assets.ejs"), {
      placement: "footer",
      includeI18n: !i18nScript.test(html)
    })
  ]);

  let output = html.replace(/<\/head\s*>/i, headAssets + "\n</head>");
  if (data.systemData?.loggedin && data.systemData.dataUser?.role === "admin")
    output = output.replace(/<body\b/i, '$& data-app-full-admin="true"');
  output = output.replace(/<body\b[^>]*>/i, match => match + "\n" + noJavaScript);
  // The standalone page does not load the application shell. Attach only the
  // server-issued visit, without serializing a session or a visitor identifier.
  const measurement = data.systemData?.analytics;
  const visit = String(measurement?.visitId || "");
  const existing = /<script\b[^>]*\bsrc=["'][^"']*\/(?:js\/scripts|socket\.io\/socket\.io)\.js(?:\?[^"']*)?["']/i;
  const revision = String(process.env.RELEASE_SHA || "dev").slice(0, 12);
  const tracking =
    measurement?.enabled === true && /^[a-f0-9]{24}$/i.test(visit) ? ' data-qit-standalone-visit="' + visit + '"' : "";
  const socket = existing.test(html)
    ? ""
    : [
        `<link href="/css/ui-feedback.css?v=${revision}" rel="stylesheet">`,
        `<script src="/js/ui-feedback.js?v=${revision}" defer></script>`,
        `<script src="/socket.io/socket.io.js" data-qit-standalone-update${tracking} defer></script>`
      ].join("\n");
  output = output.replace(/<\/body\s*>/i, socket + footerAssets + "\n</body>");

  // Personal Profile and other independently rendered pages own their footers.
  // Make withdrawing consent possible on subsequent visits without repackaging
  // a versioned add-on already installed in production.
  if (!/data-cookie-settings/i.test(output)) {
    const link =
      '<span data-nosnippet><a href="/privacy#cookie-settings" data-cookie-settings class="link-primary disable-smooth">' +
      ejs.escapeXML(i18n.translate(lang, "frontend.cookie_consent.settings")) +
      "</a></span>";
    const footer = /(<nav\b[^>]*class=["'][^"']*\bfooter-legal-links\b[^"']*["'][^>]*>)([\s\S]*?)(<\/nav\s*>)/i;
    output = output.replace(
      footer,
      (_match, opening, inner, closing) => opening + inner + "\n" + link + "\n" + closing
    );
  }
  return output;
}

module.exports = { decorate };
