"use strict";

const sanitize = require("sanitize-html");
const { parseDocument, DomUtils } = require("htmlparser2");
const AppError = require("../appError");

const basicTags = ["p", "br", "strong", "b", "em", "i", "ul", "ol", "li", "a"];
const fullTags = [
  ...basicTags,
  "u",
  "s",
  "del",
  "span",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "pre",
  "code",
  "hr",
  "figure",
  "figcaption",
  "table",
  "colgroup",
  "col",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td"
];
const color = /^(?:#[a-f0-9]{3,8}|(?:rgb|hsl)a?\([\d.% ,/+-]+\)|[a-z]{3,20})$/i;
const measure = /^\d{1,4}(?:\.\d{1,3})?(?:px|pt|em|rem|%)$/;
const borders = [/^\d{1,3}px$/, /^(?:none|solid|dotted|dashed|double)$/i, color];
const styles = {
  "*": {
    color: [color],
    "background-color": [color],
    "font-size": [measure],
    "font-family": [/^[\w\s,"'-]{1,120}$/u],
    "text-align": [/^(?:left|center|right|justify|start|end)$/i],
    "margin-left": [/^\d{1,3}px$/],
    "margin-right": [/^\d{1,3}px$/],
    width: [measure],
    height: [measure],
    "border-width": [borders[0]],
    "border-style": [borders[1]],
    "border-color": [borders[2]],
    border: [/^\d{1,3}px (?:none|solid|dotted|dashed|double) (?:#[a-f0-9]{3,8}|[a-z]{3,20})$/i],
    padding: [measure],
    "vertical-align": [/^(?:top|middle|bottom)$/i]
  }
};

function plain(value) {
  return DomUtils.textContent(
    parseDocument(value.replace(/<br\s*\/?>|<\/(?:p|h[2-6]|li|tr|blockquote|pre|figcaption)>/gi, "$&\n"))
  ).trim();
}

function clean(value, { full = false, knowledge = false } = {}) {
  const limit = knowledge ? 65536 : 32768;
  if (typeof value !== "string" || Buffer.byteLength(value) > limit) throw new AppError(400, "errors.validation");
  const html = sanitize(value, {
    allowedTags: knowledge ? [...fullTags, "img"] : full ? fullTags : basicTags,
    allowedAttributes: {
      a: ["href", "target", "rel"],
      ...(full
        ? {
            "*": ["style"],
            figure: ["class"],
            span: ["class"],
            code: ["class"],
            ol: ["start", "reversed"],
            li: ["value"],
            col: ["span"],
            th: ["colspan", "rowspan", "scope"],
            td: ["colspan", "rowspan"]
          }
        : {}),
      ...(knowledge ? { img: ["src", "alt", "width", "height", "loading"] } : {})
    },
    allowedClasses: {
      figure: ["table", "image", "image_resized", "image-style-side", "image-style-block", "image-style-align-*"],
      span: ["image-inline"],
      code: ["language-*"]
    },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["https"] },
    allowProtocolRelative: false,
    allowedStyles: styles,
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...(attribs.href ? { href: attribs.href } : {}), target: "_blank", rel: "noopener noreferrer" }
      }),
      img: (tagName, attribs) => ({ tagName, attribs: { ...attribs, loading: "lazy" } })
    }
  });
  const text = plain(html);
  if (!text || (!knowledge && text.length > 10000) || Buffer.byteLength(html) > limit)
    throw new AppError(400, "errors.validation");
  return { html, text };
}

module.exports = { clean, plain };
