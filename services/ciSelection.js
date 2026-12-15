"use strict";
const { createHash } = require("node:crypto");
const { isAndroidTest } = require("../scripts/ci-test-files");
const entries = new Set(require("../ops/ci-test-registry.json").files);
const digest = value => createHash("sha256").update(value).digest("hex");
const limit = 8;
function selectable(file) {
  return (
    typeof file === "string" &&
    file.length <= 200 &&
    /^test\/unit\/[a-zA-Z0-9_][\w.-]*\.test\.js$/.test(file) &&
    !file.includes("..") &&
    !isAndroidTest(file) &&
    entries.has(file)
  );
}
function selection(files, caseId = "") {
  if (
    !Array.isArray(files) ||
    files.length < 1 ||
    files.length > limit ||
    !files.every(selectable) ||
    new Set(files).size !== files.length ||
    typeof caseId !== "string" ||
    (caseId !== "" && (files.length !== 1 || !/^[a-f0-9]{64}$/.test(caseId)))
  )
    throw new Error("invalid_selection");
  return { files: [...files].sort(), caseId };
}
// Parse literal top-level node:test declarations only. Never require or evaluate draft code.
function cases(source) {
  if (typeof source !== "string" || Buffer.byteLength(source) > 512 * 1024) return [];
  const names = new Map();
  try {
    const { program } = require("prettier/plugins/babel").parsers.babel.parse(source, {});
    for (const row of program.body) {
      const call = row.expression;
      if (
        call?.type !== "CallExpression" ||
        call.callee.type !== "Identifier" ||
        call.callee.name !== "test" ||
        call.arguments[0]?.type !== "StringLiteral"
      )
        continue;
      const name = call.arguments[0].value;
      if (!name.trim() || name.length > 240 || /[\x00-\x1f\x7f]/.test(name)) continue;
      const id = digest(name);
      names.set(id, names.has(id) ? null : { name, id, line: row.loc.start.line });
    }
  } catch {
    return [];
  }
  return [...names.values()].filter(Boolean).slice(0, 250);
}
function identity(repositoryId, sha, plan) {
  return digest(JSON.stringify([repositoryId, sha, plan.files, plan.caseId]));
}
async function reserve(repositoryId, sha, plan, store = require("../models/OperationLock")) {
  const id = identity(repositoryId, sha, plan);
  const now = new Date();
  try {
    // Keep the receipt even after an ambiguous network response.
    await store.findOneAndUpdate(
      { _id: "ci-selection:" + id, expiresAt: { $lte: now } },
      { $set: { kind: "ci-selection", expiresAt: new Date(now.getTime() + 120000) } },
      { upsert: true, returnDocument: "after" }
    );
  } catch (error) {
    if (error.code === 11000) return false;
    throw error;
  }
  return true;
}
module.exports = { selectable, selection, cases, identity, reserve, limit };
