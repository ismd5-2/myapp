"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { workspace, optional } = require("./codeEditorStorage");
const AppError = require("./appError");
const fail = key => {
  throw new AppError(409, "code_editor." + key);
};
const partialAllowed = () => process.env.CODE_EDITOR_PARTIAL_PUBLISH !== "off";
const movesFile = dir => path.join(workspace(dir), "moves.json");
async function moves(dir) {
  const data = await optional(fs.readFile(movesFile(dir), "utf8"));
  return new Map(data ? JSON.parse(data) : []);
}
async function recordMoves(dir, items, atomic) {
  const pairs = await moves(dir);
  for (const [from, to] of items) {
    const previous = pairs.get(from) || from;
    pairs.delete(from);
    if (previous !== to) pairs.set(to, previous);
    else pairs.delete(to);
  }
  await atomic(movesFile(dir), JSON.stringify([...pairs]));
}
async function detect(dir, files, hashes) {
  const deleted = files.filter(file => file.base64 === null);
  const added = files.filter(file => file.base64 !== null && file.beforeHash === null);
  if (!deleted.length || !added.length) return [];
  const tracked = await moves(dir);
  const remaining = new Set(deleted.map(file => file.path));
  const matches = new Map();
  for (const file of deleted) matches.set(file.beforeHash, matches.has(file.beforeHash) ? null : file.path);
  const pairs = [];
  for (const file of added) {
    const original = tracked.get(file.path) || matches.get(hashes[file.path]);
    if (!remaining.delete(original)) continue;
    pairs.push([original, file.path]);
  }
  return pairs;
}
// Omitted files keep their base hashes. Advancing the selected PR never marks an
// unrelated, unpublished file as merged, including local adds and deletions.
function select(snapshot, selected) {
  if (selected === undefined) return snapshot;
  if (!partialAllowed()) fail("partial_disabled");
  if (!Array.isArray(selected) || !selected.length || selected.some(file => typeof file !== "string"))
    fail("selection_changed");
  const paths = new Set(selected);
  if (paths.size !== selected.length) fail("selection_changed");
  for (const [from, to] of snapshot.renames || []) if (paths.has(from) !== paths.has(to)) fail("rename_pair");
  const files = snapshot.files.filter(file => paths.has(file.path));
  if (files.length !== paths.size || files.length === snapshot.files.length) fail("selection_changed");
  const hashes = Object.assign(Object.create(null), snapshot.hashes);
  for (const file of snapshot.files) {
    if (paths.has(file.path)) continue;
    if (file.beforeHash === null) delete hashes[file.path];
    else hashes[file.path] = file.beforeHash;
  }
  return { ...snapshot, hashes, files, partial: true };
}
function revision(snapshot, runtimeSha = process.env.RELEASE_SHA || "") {
  const { baseSha, files, partial, branch, binding } = snapshot;
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ baseSha, runtimeSha, files, partial, branch, binding }))
    .digest("hex");
}
module.exports = {
  revision,
  select,
  detect,
  recordMoves,
  partialAllowed,
  clear: dir => fs.rm(movesFile(dir), { force: true })
};
