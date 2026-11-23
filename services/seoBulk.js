"use strict";
const AppError = require("./appError");
const validation = require("./seoValidation");
const rendering = require("./seoRendering");

function preview(draft, input, language) {
  const invalid = () => {
    throw new AppError(400, "seo_manager.invalid");
  };
  const { pages = [], redirects = [] } = input || {};
  if (
    !Array.isArray(pages) ||
    !Array.isArray(redirects) ||
    pages.length + redirects.length < 1 ||
    pages.length + redirects.length > 50
  )
    invalid();
  const working = structuredClone(draft);
  const pageMap = new Map(working.pages.map(row => [row.path, row]));
  const redirectMap = new Map(working.redirects.map(row => [row.from, row]));
  const seen = new Set();
  const fields = ["title", "description", "canonical", "sitemap"];
  for (const row of pages) {
    if (!row || typeof row !== "object" || Array.isArray(row)) invalid();
    const { path, ...changes } = row;
    const target = validation.path(path);
    if (
      seen.has("page:" + target) ||
      !Object.keys(changes).length ||
      Object.keys(changes).some(key => !fields.includes(key))
    )
      invalid();
    seen.add("page:" + target);
    pageMap.set(target, { ...pageMap.get(target), ...changes, path: target });
  }
  for (const row of redirects) {
    if (!row || typeof row !== "object" || Array.isArray(row)) invalid();
    const target = validation.path(row.from);
    if (seen.has("redirect:" + target) || Object.keys(row).some(key => !["from", "to", "status"].includes(key)))
      invalid();
    seen.add("redirect:" + target);
    redirectMap.set(target, { ...row, from: target });
  }
  const next = validation.normalize({ ...working, pages: [...pageMap.values()], redirects: [...redirectMap.values()] });
  const originalPages = new Map(working.pages.map(row => [row.path, row]));
  const originalRedirects = new Map(working.redirects.map(row => [row.from, row]));
  const changes = [];
  for (const row of next.pages) {
    if (!seen.has("page:" + row.path)) continue;
    const before = originalPages.get(row.path);
    const meta = Object.fromEntries(
      fields
        .filter(key => !before || before[key] !== row[key])
        .map(key => [key, { before: before?.[key] ?? null, after: row[key] }])
    );
    const result = rendering.resolve(next, row.path, language);
    if (Object.keys(meta).length)
      changes.push({
        path: row.path,
        kind: "page",
        fields: meta,
        preview: { title: result.title, description: result.description, canonical: result.canonical }
      });
  }
  for (const row of next.redirects) {
    if (!seen.has("redirect:" + row.from)) continue;
    const before = originalRedirects.get(row.from);
    if (!before || before.to !== row.to || before.status !== row.status)
      changes.push({
        path: row.from,
        kind: "redirect",
        fields: {
          to: { before: before?.to ?? null, after: row.to },
          status: { before: before?.status ?? null, after: row.status }
        }
      });
  }
  return { draft: next, changes };
}
module.exports = { preview };
