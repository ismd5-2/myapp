const sanitize = require("sanitize-html");
const { parseDocument, DomUtils } = require("htmlparser2");
const MAX_HTML_BYTES = 512 * 1024;

module.exports = function editorContent(value, max, invalid) {
  if (typeof value !== "string" || Buffer.byteLength(value) > MAX_HTML_BYTES) throw invalid();
  const html = sanitize(value, {
    allowedTags: ["p", "br", "b", "strong", "i", "em", "a", "ul", "ol", "li"],
    allowedAttributes: { a: ["href", "target", "rel"], ol: ["start"] },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowProtocolRelative: false,
    transformTags: { a: sanitize.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer" }) }
  });
  const text = DomUtils.textContent(parseDocument(html.replace(/<br\s*\/?>|<\/(?:p|li)>/gi, "$&\n"))).trimEnd();
  if (text.length > max || Buffer.byteLength(html) > MAX_HTML_BYTES) throw invalid();
  return { html, text };
};
