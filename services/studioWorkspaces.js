"use strict";
const Workspace = require("../models/StudioWorkspace"),
  { Presence } = Workspace;
const crypto = require("node:crypto"),
  layout = require("./siteLayout"),
  snapshots = require("./studioSnapshots"),
  AppError = require("./appError");
const eq = (a, b) => String(a) === String(b);
const invalid = () => new AppError(400, "layout.invalid"),
  stale = () => new AppError(409, "layout.conflict");
const enabled = () => process.env.STUDIO_WORKSPACES_READ_ONLY !== "1";
function writable() {
  if (!enabled()) throw stale();
}
function meta(row, owner) {
  return {
    id: row.id,
    revision: row.revision,
    name: row.name,
    own: eq(row.owner, owner),
    proposed: row.proposed,
    baseRevision: row.baseRevision,
    theme: row.theme,
    updatedAt: row.updatedAt
  };
}
async function list(owner) {
  const rows = await Workspace.find({ $or: [{ owner }, { proposed: true }] })
    .sort({ updatedAt: -1 })
    .select("-base -draft -comments")
    .lean();
  const latest = new Map();
  for (const row of rows) {
    if (eq(row.owner, owner) && (!latest.has(row.id) || latest.get(row.id).revision < row.revision))
      latest.set(row.id, row);
  }
  return {
    enabled: enabled(),
    mine: [...latest.values()].map(row => meta(row, owner)),
    proposals: rows.filter(row => row.proposed).map(row => meta(row, owner))
  };
}
async function record(owner, id, version, privateOnly = false) {
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) throw invalid();
  if (version !== undefined && (!Number.isSafeInteger(version) || version <= 0)) throw invalid();
  const scope = privateOnly || version === undefined ? { owner } : { $or: [{ owner }, { proposed: true }] };
  const row = await Workspace.findOne({ id, ...scope, ...(version ? { revision: version } : {}) })
    .sort({ revision: -1 })
    .lean();
  if (!row) throw new AppError(404, "errors.not_found");
  return row;
}
async function read(owner, id, version) {
  const row = await record(owner, id, version);
  return {
    ...meta(row, owner),
    comments: row.comments,
    base: { contact: require("./contactPage").defaults(), ...(await snapshots.open(row.base)) },
    draft: { contact: require("./contactPage").defaults(), ...(await snapshots.open(row.draft)) }
  };
}
async function create(owner, name, revision) {
  writable();
  const state = await layout.get();
  if (typeof name !== "string" || !name.trim() || name.length > 100) throw invalid();
  if (state.revision !== revision) throw stale();
  const id = crypto.randomUUID();
  await snapshots.transaction([], [state.draft], async session => {
    const base = await snapshots.pack(state.draft, session);
    await Workspace.create(
      [
        {
          _id: id + ".1",
          id,
          owner,
          name: name.trim(),
          revision: 1,
          theme: state.activeTheme || null,
          baseRevision: revision,
          base,
          draft: base
        }
      ],
      { session }
    );
  });
  return read(owner, id);
}
async function save(owner, id, input, code) {
  writable();
  const prior = await record(owner, id, undefined, true);
  if (input.revision !== prior.revision) throw stale();
  const draft = layout.normalize(input.draft),
    previous = await snapshots.open(prior.draft);
  if (!code && require("./appearance").codeChanged(draft, previous)) throw new AppError(403, "errors.forbidden");
  require("./studioBlocks").guard(previous, draft, input.replaceBlockPages);
  const revision = prior.revision + 1;
  try {
    await snapshots.transaction([], [draft], async session => {
      await Workspace.create(
        [
          {
            _id: id + "." + revision,
            id,
            revision,
            owner,
            name: prior.name,
            theme: prior.theme,
            baseRevision: prior.baseRevision,
            base: prior.base,
            draft: await snapshots.pack(draft, session)
          }
        ],
        { session }
      );
    });
  } catch (error) {
    if (error.code === 11000) throw stale();
    throw error;
  }
  return read(owner, id, revision);
}
async function propose(owner, id, revision) {
  writable();
  const row = await record(owner, id, revision, true);
  await Workspace.updateOne({ _id: row._id, owner }, { $set: { proposed: true } });
  require("./realtime").emitLocalPermission?.("layout.read", "appearance:proposal", { id, revision });
  return { id, revision };
}
async function comment(owner, id, { revision, page, block, text }) {
  writable();
  const row = await record(owner, id, revision),
    project = await snapshots.open(row.draft);
  const node = project.pages.find(p => p.slug === page)?.builder;
  const exists = items => items.some(item => item.id === block || exists(item.children));
  if (!node || !exists(node.roots) || typeof text !== "string" || !text.trim() || text.length > 1000) throw invalid();
  const item = { id: crypto.randomUUID(), author: String(owner), at: new Date(), page, block, text: text.trim() };
  const result = await Workspace.updateOne(
    { _id: row._id, "comments.199": { $exists: false } },
    { $push: { comments: item } }
  );
  if (!result.modifiedCount) throw stale();
  return item;
}
async function present(actor, now = Date.now()) {
  return Presence.find({ actor: { $ne: actor }, expiresAt: { $gt: new Date(now) } })
    .select("name slot expiresAt -_id")
    .limit(40)
    .lean();
}
async function presence(user, slot, client) {
  if (
    !enabled() ||
    typeof client !== "string" ||
    !/^[a-z0-9-]{1,50}$/i.test(client) ||
    typeof slot !== "string" ||
    !/^([a-z]+|page:[a-z0-9-]+)$/i.test(slot) ||
    slot.length > 128
  )
    throw invalid();
  await Presence.updateOne(
    { _id: user._id + "." + client },
    {
      $set: {
        actor: user._id,
        name: String(user.name || user.username || "").slice(0, 80),
        slot,
        expiresAt: new Date(Date.now() + 45000)
      }
    },
    { upsert: true }
  );
  return present(user._id);
}
module.exports = { list, create, save, read, comment, propose, presence, present };
