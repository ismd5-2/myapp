"use strict";
const AppError = require("./appError");

function validate(items, key) {
  if (!Array.isArray(items) || !items.length || items.length > 50 || new Set(items.map(key)).size !== items.length)
    throw new AppError(400, "errors.validation");
}

// Run serially under the caller's backup lease. Only a known, item-specific
// refusal is safe to skip. Stop on lost ownership, audit or storage failures.
async function run(rows, purge, assert) {
  const items = [];
  for (const row of rows) {
    assert();
    const target = row.handle ? { id: row.id, handle: row.handle } : { id: row.id };
    try {
      await purge(row);
      items.push({ ...target, status: "purged" });
    } catch (error) {
      assert();
      if (!(error instanceof AppError) || ![404, 409].includes(error.statusCode)) throw error;
      items.push({ ...target, status: "blocked", reason: error.i18nKey });
    }
  }
  return { items };
}
module.exports = { validate, run };
