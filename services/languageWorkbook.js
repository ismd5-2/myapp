"use strict";
const sheets = require("./databaseSpreadsheet");
const AppError = require("./appError");
const invalid = () => new AppError(400, "website_next.xlsxInvalid");
const header = ["key", "language", "revision", "reference", "translation"];
function context(code) {
  const schema = require("./languages").schema();
  const language = schema.languages.find(item => item.code === code);
  if (!language) throw invalid();
  return { language, keys: schema.keys, rev: String(language.translation?.revision || 0) };
}
async function exportData({ keys, language, rev }) {
  const rows = keys.map(row => [
    row.key,
    language.code,
    rev,
    language.code === "vi" ? row.en : row.vi,
    language.values[row.key] || ""
  ]);
  const chunks = [];
  for await (const chunk of sheets.writeSheet([header, ...rows])) chunks.push(chunk);
  return Buffer.concat(chunks);
}
async function parse(bytes, { keys, language, rev }) {
  if (!bytes.length || bytes.length > 2800000) throw invalid();
  const allowed = new Set(keys.map(row => row.key)),
    seen = new Set(),
    changes = [];
  let first = true;
  try {
    for await (const row of sheets.readSheet([bytes], { maxXml: 32 * 1024 * 1024 })) {
      if (row.error) throw invalid();
      if (first) {
        if (JSON.stringify(row.cells) !== JSON.stringify(header)) throw invalid();
        first = false;
        continue;
      }
      const [key, code, revision, , value = ""] = row.cells;
      if (
        row.cells.length > 5 ||
        row.cells.length < 3 ||
        !allowed.has(key) ||
        seen.has(key) ||
        code !== language.code ||
        revision !== rev ||
        value.length > 10000
      )
        throw invalid();
      seen.add(key);
      if ((language.values[key] || "") !== value) changes.push({ key, value });
    }
    if (!seen.size) throw invalid();
    return changes;
  } catch {
    throw invalid();
  }
}
module.exports = { context, exportData, parse };
