"use strict";
const sanitize = require("sanitize-html");
const AppError = require("./appError");
const { sourceLimit } = require("./studioSnapshots");
const escape = value =>
  String(value ?? "").replace(
    /[&<>"']/g,
    c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
const csp =
  "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https:; base-uri 'none'; form-action 'none'; frame-src 'none'";
const limits = Object.freeze({ html: sourceLimit, css: sourceLimit });

function checkSize(source, field, language) {
  const vars = { language: language?.toUpperCase(), limit: limits[field] / 1024 ** 2 };
  if (typeof source !== "string") throw new AppError(400, "layout.document_" + field, vars);
  if (Buffer.byteLength(source) > limits[field]) {
    const key = field === "html" && !language ? "html_source_size" : field + "_size";
    throw new AppError(413, "layout.document_" + key, vars);
  }
}
function validate(html, css = "", variables = [], { language, required = false, requiredVariable } = {}) {
  const invalid = (reason, vars = {}) =>
    new AppError(400, "layout.document_" + reason, {
      ...vars,
      language: language?.toUpperCase()
    });
  checkSize(html, "html", language);
  checkSize(css, "css");
  if ((required || requiredVariable) && !html.trim()) throw invalid("html_required");
  if (/<%|\u0000/.test(html)) throw invalid("html");
  if (/<%|\u0000/.test(css)) throw invalid("css");
  for (const source of [html, css])
    for (const match of source.matchAll(/\{\{([^{}]+)\}\}/g))
      if (!variables.includes(match[1])) throw invalid("variable");
  // Preserve full document/table markup and CSS, but reject executable content rather than silently saving a different document.
  const tag = /<\s*\/?(script|iframe|object|embed|base|form|input|button|textarea|select|link)\b/i.exec(html)?.[1];
  if (tag) throw invalid("tag", { tag: tag.toLowerCase() });
  if (/\son[a-z]+\s*=|(?:javascript|vbscript)\s*:|http-equiv\s*=/i.test(html)) throw invalid("html");
  if (/@import|expression\s*\(|javascript\s*:|<\//i.test(css)) throw invalid("css");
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
          throw invalid("tag", { tag: tagName });
        for (const [name, value] of Object.entries(attribs)) {
          if (
            /^on|^srcdoc$|^http-equiv$/i.test(name) ||
            value.includes("{{body}}") ||
            /(?:javascript|vbscript)\s*:|expression\s*\(/i.test(value)
          )
            throw invalid("html");
          if (/^(href|src|xlink:href|action|formaction)$/i.test(name)) {
            const target = value.replace(/[\u0000-\u0020\u007f]+/g, "");
            if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^(https:|mailto:|tel:|data:image\/)/i.test(target))
              throw invalid("html");
          }
        }
        return { tagName, attribs };
      }
    }
  });
  for (const block of html.matchAll(/<(style|title)\b[^>]*>([\s\S]*?)<\/\1>/gi))
    if (/\{\{body\}\}|@import|expression\s*\(|javascript\s*:/i.test(block[2]))
      throw invalid(block[1].toLowerCase() === "style" ? "css" : "html");
  if (css.includes("{{body}}")) throw invalid("css");
  if (requiredVariable && !html.includes(requiredVariable))
    throw invalid("required_variable", { variable: requiredVariable });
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
module.exports = { limits, checkSize, validate, substitute, document, escape, csp };
