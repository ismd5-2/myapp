"use strict";
const crypto = require("node:crypto");
const Component = require("../models/StudioComponent");
const snapshots = require("./studioSnapshots");
const blocks = require("./studioBlocks");
const { tree, components } = require("../admin-assets/js/studio-blocks");
const AppError = require("./appError");
const invalid = () => new AppError(400, "layout.invalid");
const conflict = () => new AppError(409, "studio_pro.component_conflict");
const checkId = id => {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) throw invalid();
};
const meta = ({ id, version, name, digest }) => ({ id, version, name, digest });
async function list(owner) {
  const rows = await Component.find({ owner }).select("-source").sort({ id: 1, version: -1 }).lean();
  const active = new Map();
  for (const row of rows) if (!active.has(row.id)) active.set(row.id, !row.archived);
  return rows.filter(row => active.get(row.id) && !row.archived).map(meta);
}
async function get(owner, id, version) {
  checkId(id);
  if (!Number.isSafeInteger(version) || version < 1) throw invalid();
  const row = await Component.findOne({ _id: id + "." + version, owner, archived: false }).lean();
  if (!row) throw new AppError(404, "errors.not_found");
  const block = await snapshots.open(row.source);
  if (!block || blocks.digest(block) !== row.digest) throw new AppError(503, "layout.source_unavailable");
  return { ...meta(row), block };
}
async function save(owner, input) {
  if (blocks.readonly() || process.env.STUDIO_COMPONENTS_READ_ONLY === "1")
    throw new AppError(409, "studio_pro.tree_frozen");
  if (!input || typeof input !== "object") throw invalid();
  let version = 1,
    id = crypto.randomUUID(),
    name = typeof input.name === "string" ? input.name.trim() : "";
  const archived = input.archive === true;
  if (input.id !== undefined) {
    checkId(input.id);
    id = input.id;
    const previous = await Component.findOne({ owner, id }).sort({ version: -1 }).select("-source").lean();
    if (!previous || previous.version !== input.version || previous.archived) throw conflict();
    name = previous.name;
    version = previous.version + 1;
  } else if (archived || !name || name.length > 100) throw invalid();
  const row = { _id: id + "." + version, owner, id, version, name, archived };
  if (archived) {
    const site = await require("./siteLayout").get();
    if ([site.draft, site.published].some(project => components.affected(project, id, true).length))
      throw new AppError(409, "studio_pro.component_used");
  } else {
    const wrapper = { version: 1, original: "", state: "active", roots: [input.block] };
    blocks.validate(wrapper);
    if (components.linked(input.block)) throw invalid();
    snapshots.checkSource(tree.render(wrapper), "HTML");
    row.digest = blocks.digest(input.block);
  }
  try {
    return await snapshots.transaction([], archived ? [] : [input.block], async session => {
      const record = { ...row };
      if (!archived) record.source = await snapshots.pack(input.block, session);
      await Component.create([record], { session });
      return archived ? { id, version, archived: true } : { ...meta(row), block: input.block };
    });
  } catch (error) {
    if (error.code === 11000) throw conflict();
    throw error;
  }
}
module.exports = { save, list, get };
