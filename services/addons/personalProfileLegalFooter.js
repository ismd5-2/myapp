"use strict";

const ejs = require("ejs");

// Older installed Personal Profile packages live on a persistent Docker volume.
// Inject the public policy links only into their dedicated portfolio footer.
// The current example template already has these links, so this is idempotent.
module.exports = function personalProfileLegalFooter(html, translate) {
  if (typeof html !== "string" || typeof translate !== "function") return html;
  const footer = /<footer\b[^>]*class=(["'])[^"']*\bportfolio-footer\b[^"']*\1[^>]*>/i;
  const start = html.search(footer);
  if (start === -1) return html;
  const end = html.indexOf("</footer>", start);
  if (end === -1) return html;
  const existing = html.slice(start, end);
  if (/href=["']\/terms["']/i.test(existing) && /href=["']\/privacy["']/i.test(existing)) return html;

  const label = key => ejs.escapeXML(translate(key));
  const nav =
    '<nav class="footer-legal-links d-flex flex-wrap align-items-center justify-content-center gap-3 mt-4" aria-label="' +
    label("legal.links_label") +
    '">' +
    '<a href="/terms" class="text-gray-600 text-hover-primary" data-standalone-navigation data-native-navigation>' +
    label("legal.terms") +
    "</a>" +
    '<a href="/privacy" class="text-gray-600 text-hover-primary" data-standalone-navigation data-native-navigation>' +
    label("legal.privacy") +
    "</a></nav>";
  return html.slice(0, end) + nav + html.slice(end);
};
