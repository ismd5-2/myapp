/* Build-only P2 markup renderer: browser-local Markdown and sanitized HTML preview. */
import { marked } from "marked";
import createDOMPurify from "dompurify";
function safeHtml(text) {
  if (typeof text !== "string" || text.length > 1048576) throw Error("HTML input too large.");
  if (!globalThis.window || !globalThis.document) throw Error("Browser DOM required.");
  return createDOMPurify(globalThis.window).sanitize(text, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ["script", "iframe", "object", "embed", "form", "style", "base", "meta", "link"],
    FORBID_ATTR: ["srcdoc"],
    ALLOW_DATA_ATTR: false
  });
}
function markdown(text) {
  if (typeof text !== "string" || text.length > 1048576) throw Error("Markdown input too large.");
  return safeHtml(marked.parse(text, { gfm: true, async: false, breaks: false }));
}
globalThis.DeveloperToolboxP2Render = { markdown, safeHtml, versions: { marked: "18.2.1", dompurify: "3.4.18" } };
