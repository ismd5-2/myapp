"use strict";
const { calculateObjectSize } = require("bson");
const AppError = require("./appError");

// Leave room for both locales, the live draft, draft archives and document metadata.
const historyBytes = 9 * 1024 * 1024;
const documentBytes = 16 * 1024 * 1024 - 2048;

function keepHistory(entries) {
  const keep = [];
  let bytes = 0;
  for (const entry of entries.slice(-20).reverse()) {
    bytes += calculateObjectSize(entry) + 16;
    if (bytes > historyBytes) break;
    keep.push(entry);
  }
  return keep.reverse();
}
keepHistory.assertFits = value => {
  if (calculateObjectSize(value) > documentBytes) throw new AppError(413, "layout.project_too_large");
};

module.exports = keepHistory;
