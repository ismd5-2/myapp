"use strict";
const sanitize = require("sanitize-html");
const AppError = require("./appError");
const escape = value =>
  String(value ?? "").replace(
    /[&<>"']/g,
    c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
const csp =
  "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https:; base-uri 'none'; form-action 'none'; frame-src 'none'";
function validate(html, css = "", variables = []) {
  if (
    typeof html !== "string" ||
    typeof css !== "string" ||
    Buffer.byteLength(html) > 262144 ||
    Buffer.byteLength(css) > 65536 ||
    /<%|\u0000/.test(html + css)
  )
    throw new AppError(400, "layout.invalid");
  for (const match of (html + css).matchAll(/\{\{([^{}]+)\}\}/g))
    if (!variables.includes(match[1])) throw new AppError(400, "layout.invalid");
  // Preserve full document/table markup and CSS, but reject executable content rather than silently saving a different document.
  if (
    /<\s*\/?(?:script|iframe|object|embed|base|form|input|button|textarea|select|link)\b|\s+on[a-z]+\s*=|(?:javascript|vbscript)\s*:|http-equiv\s*=/i.test(
      html
    ) ||
    /@import|expression\s*\(|javascript\s*:|<\//i.test(css)
  )
    throw new AppError(400, "layout.invalid");
  // Parse attributes to catch encoded protocols, but retain the original code.
  // Full-mode documents require the existing layout.code permission at mutation time.
  sanitize(html, {
    allowedTags: false,
    allowedAttributes: false,
    allowVulnerableTags: true,
    parseStyleAttributes: false,
    transformTags: {
      "*": (tagName, attribs) => {
        if (
          [
            "script",
            "iframe",
            "frame",
            "object",
            "embed",
            "base",
            "form",
            "input",
            "textarea",
            "select",
            "link",
            "animate",
            "set",
            "animatemotion",
            "animatetransform"
          ].includes(tagName)
        )
          throw new AppError(400, "layout.invalid");
        for (const [name, value] of Object.entries(attribs)) {
          if (
            /^on|^srcdoc$|^http-equiv$/i.test(name) ||
            value.includes("{{body}}") ||
            /(?:javascript|vbscript)\s*:|expression\s*\(/i.test(value)
          )
            throw new AppError(400, "layout.invalid");
          if (/^(href|src|xlink:href|action|formaction)$/i.test(name)) {
            const target = value.replace(/[\u0000-\u0020\u007f]+/g, "");
            if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^(https:|mailto:|tel:|data:image\/)/i.test(target))
              throw new AppError(400, "layout.invalid");
          }
        }
        return { tagName, attribs };
      }
    }
  });
  for (const block of html.matchAll(/<(style|title)\b[^>]*>([\s\S]*?)<\/\1>/gi))
    if (/\{\{body\}\}|@import|expression\s*\(|javascript\s*:/i.test(block[2]))
      throw new AppError(400, "layout.invalid");
  if (css.includes("{{body}}")) throw new AppError(400, "layout.invalid");
  return { html, css };
}
function substitute(source, values, raw = []) {
  return String(source || "").replace(/\{\{([a-zA-Z]+)\}\}/g, (_, key) =>
    raw.includes(key)
      ? String(values[key] || "")
      : escape(key === "link" && !/^https:\/\//i.test(String(values[key] || "")) ? "" : values[key])
  );
}
function document(html, css = "", values = {}, raw = [], { editor = false } = {}) {
  // Visual editing uses the original placeholders and only this document's body.
  // Never write a rendered sample or the common wrapper back into a draft.
  html = editor ? String(html || "") : substitute(html, values, raw);
  css = String(css || "");
  const head =
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="' +
    escape(csp) +
    '"><style>' +
    css +
    "</style>";
  return /<html\b/i.test(html)
    ? /<head\b[^>]*>/i.test(html)
      ? html.replace(/<head\b[^>]*>/i, x => x + head)
      : html.replace(/<html\b[^>]*>/i, x => x + "<head>" + head + "</head>")
    : "<!doctype html><html><head>" + head + "</head><body>" + html + "</body></html>";
}
module.exports = { validate, substitute, document, escape, csp };
