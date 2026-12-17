"use strict";
const crypto = require("node:crypto");
const Theme = require("../models/StudioTheme");
const storage = require("./storage"),
  snapshots = require("./studioSnapshots"),
  AppError = require("./appError");
const layout = () => require("./siteLayout");
const FORMAT = "studio-theme-v1";
const bad = () => new AppError(400, "layout.invalid"),
  conflict = () => new AppError(409, "studio_pro.theme_changed");
const writable = () => process.env.STUDIO_THEMES_READ_ONLY !== "1";
function validateKey(id, version) {
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id) || !Number.isSafeInteger(version) || version <= 0)
    throw bad();
}
function meta({ id, version, name, description, cover, archived, createdAt }) {
  return { id, version, name, description, cover, archived, createdAt };
}
async function list() {
  return (await Theme.find().select("-draft -assets").sort({ id: 1, version: -1 }).lean()).map(meta);
}
async function record(id, version) {
  validateKey(id, version);
  const row = await Theme.findById(id + "." + version).lean();
  if (!row) throw new AppError(404, "errors.not_found");
  return row;
}
async function get(id, version) {
  const row = await record(id, version);
  return { format: FORMAT, ...meta(row), draft: await snapshots.open(row.draft), assets: row.assets };
}
async function manifest(draft, cover) {
  const refs = new Set();
  require("./repairTools").collectUrls(draft, refs);
  if (cover) refs.add(cover);
  if (refs.size > 512) throw new AppError(413, "layout.project_too_large");
  const assets = [];
  let remaining = 128 * 1024 ** 2;
  for (const url of [...refs].sort()) {
    const parsed = storage.parseUrl(url);
    if (!parsed || !/^site(?:\/|$)/.test(parsed.namespace) || storage.url(parsed.namespace, parsed.name) !== url)
      throw bad();
    try {
      const { bytes, hash } = await require("./studioAssetTrash").fingerprint(parsed.namespace, parsed.name, remaining);
      if (!bytes || !hash) throw conflict();
      remaining -= bytes;
      assets.push({ url, bytes, hash });
    } catch (err) {
      if (err.statusCode === 413) throw err;
      throw new AppError(409, "studio_pro.theme_missing", { url });
    }
  }
  return assets;
}
function text(value, max) {
  if (typeof value !== "string" || value.length > max) throw bad();
  return value.trim();
}
async function inspect(input) {
  const pack = input?.pack;
  if (!pack || ![FORMAT, "app-appearance-v1"].includes(pack.format)) throw bad();
  const name = text(input.name ?? pack.name ?? "", 100),
    description = text(input.description ?? pack.description ?? "", 500),
    cover = text(input.cover ?? pack.cover ?? "", 500);
  if (!name || (cover && !/^\/uploads\/site\/(?:studio\/)?[a-z0-9%._-]+\.(?:png|jpe?g|gif|webp|avif)$/i.test(cover)))
    throw bad();
  const draft = layout().normalize(pack.draft),
    assets = await manifest(draft, cover);
  if (pack.format === FORMAT && !require("node:util").isDeepStrictEqual(pack.assets, assets))
    throw new AppError(409, "studio_pro.theme_missing");
  return { name, description, cover, assets, draft };
}
async function verify(id, version) {
  const pack = await get(id, version);
  const head = await Theme.findOne({ id }).sort({ version: -1 }).select("archived").lean();
  if (pack.archived || head?.archived) throw conflict();
  return inspect({ pack });
}
async function save(input, actor, allowCode, archive = false) {
  if (!writable()) throw conflict();
  const old = input?.id !== undefined ? await record(input.id, input.version) : null;
  if (old && ((await Theme.exists({ id: old.id, version: { $gt: old.version } })) || old.archived)) throw conflict();
  if (archive && !old) throw bad();
  const id = old?.id || crypto.randomUUID(),
    version = (old?.version || 0) + 1;
  return require("./operationLock").run(
    "studio-theme-version",
    async lease => {
      await require("./storageLifecycle").assertNoTransition();
      const checked = archive ? old : await inspect(input);
      if (!archive) {
        const prior = old ? await snapshots.open(old.draft) : (await layout().get()).draft;
        if (!allowCode && require("./appearance").codeChanged(checked.draft, prior))
          throw new AppError(403, "errors.forbidden");
        if (require("./studioBlocks").readonly()) require("./studioBlocks").guard(prior, checked.draft);
      }
      const { name, description, cover, assets, draft } = checked;
      const row = { _id: id + "." + version, id, version, name, description, cover, assets, actor, archived: archive };
      try {
        return await snapshots.transaction([], archive ? [] : [draft], async session => {
          const packed = archive ? draft : await snapshots.pack(draft, session);
          lease.assert();
          const [stored] = await Theme.create([{ ...row, draft: packed }], { session });
          return meta(stored.toObject());
        });
      } catch (error) {
        if (error.code === 11000) throw conflict();
        throw error;
      }
    },
    { key: "storage" }
  );
}
async function clone(input, actor, allowCode) {
  const pack =
    input.id !== undefined
      ? await get(input.id, input.version)
      : { format: "app-appearance-v1", draft: (await layout().get()).published };
  return save({ pack, name: input.name }, actor, allowCode);
}
module.exports = { save, get, list, clone, inspect, verify, writable };
