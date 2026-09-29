/** Host-owned file operations. Every lookup binds the resource to the authenticated owner. */
const File = require("../../models/ManagedFile");
const AppError = require("../appError");
const validation = require("../validation");
const MAX_FILE = 10 * 1024 * 1024;
const MAX_TOTAL = 100 * 1024 * 1024;
const MAX_ITEMS = 200;
function name(value) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 180 ||
    /[\\/\x00-\x1f\x7f]/.test(value) ||
    [".", ".."].includes(value.trim())
  )
    throw new AppError(400, "files.invalid_name");
  return value.trim().normalize("NFC");
}
function folder(value = "") {
  if (typeof value !== "string" || value.length > 500) throw new AppError(400, "files.invalid_folder");
  if (!value) return "";
  const parts = value.split("/");
  if (parts.length > 8) throw new AppError(400, "files.invalid_folder");
  return parts.map(name).join("/");
}
async function existingFolder(owner, value) {
  const clean = folder(value);
  if (clean) {
    const parts = clean.split("/");
    const last = parts.pop();
    if (!(await File.exists({ owner, kind: "folder", folder: parts.join("/"), name: last })))
      throw new AppError(404, "files.folder_missing");
  }
  return clean;
}
async function usage(owner) {
  const rows = await File.find({ owner }).select("bytes").lean();
  return {
    bytes: rows.reduce((sum, item) => sum + item.bytes, 0),
    count: rows.length,
    maxBytes: MAX_TOTAL,
    maxFile: MAX_FILE,
    maxItems: MAX_ITEMS
  };
}
async function list(owner, input = {}) {
  const current = await existingFolder(owner, input.folder || "");
  const search = typeof input.q === "string" ? input.q.trim().slice(0, 100) : "";
  const filter = { owner, folder: current };
  if (search) filter.name = new RegExp(validation.escapeRegex(search), "i");
  const page = validation.integer(input.page, { min: 1, max: 200, fallback: 1 });
  const [items, total, quota] = await Promise.all([
    File.find(filter)
      .select("-data")
      .sort({ kind: -1, name: 1 })
      .skip((page - 1) * 30)
      .limit(30)
      .lean(),
    File.countDocuments(filter),
    usage(owner)
  ]);
  return { items, total, page, limit: 30, folder: current, quota };
}
async function create(owner, input, buffer = null) {
  const cleanName = name(input.name);
  const parent = await existingFolder(owner, input.folder || "");
  const kind = buffer === null ? "folder" : "file";
  if (kind === "folder" && (parent ? parent.split("/").length : 0) >= 8)
    throw new AppError(400, "files.invalid_folder");
  const bytes = buffer?.length || 0;
  if (kind === "file" && (!Buffer.isBuffer(buffer) || !bytes || bytes > MAX_FILE))
    throw new AppError(400, "files.file_too_large");
  const quota = await usage(owner);
  if (quota.count >= MAX_ITEMS || quota.bytes + bytes > MAX_TOTAL) throw new AppError(409, "files.quota");
  try {
    const item = await File.create({
      owner,
      name: cleanName,
      folder: parent,
      kind,
      bytes,
      ...(buffer ? { data: buffer } : {})
    });
    const safe = item.toObject();
    delete safe.data;
    return safe;
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "files.duplicate");
    throw error;
  }
}
async function owned(owner, id, binary = false) {
  validation.objectId(id);
  const item = await File.findOne({ _id: id, owner }).select(binary ? "+data" : "-data");
  if (!item) throw new AppError(404, "files.not_found");
  return item;
}
async function update(owner, id, input = {}) {
  const item = await owned(owner, id);
  // Nonempty directories stay fixed: no partially completed multi-document path rewrites.
  if (
    item.kind === "folder" &&
    (await File.exists({ owner, folder: item.folder ? item.folder + "/" + item.name : item.name }))
  )
    throw new AppError(409, "files.folder_not_empty");
  const target = await existingFolder(owner, input.folder ?? item.folder);
  const ownPath = item.folder ? item.folder + "/" + item.name : item.name;
  if (
    item.kind === "folder" &&
    (target === ownPath || target.startsWith(ownPath + "/") || target.split("/").length >= 8)
  )
    throw new AppError(400, "files.invalid_folder");
  item.name = name(input.name ?? item.name);
  item.folder = target;
  try {
    await item.save();
  } catch (error) {
    if (error.code === 11000) throw new AppError(409, "files.duplicate");
    throw error;
  }
  return item;
}
async function remove(owner, id) {
  const item = await owned(owner, id);
  if (
    item.kind === "folder" &&
    (await File.exists({ owner, folder: item.folder ? item.folder + "/" + item.name : item.name }))
  )
    throw new AppError(409, "files.folder_not_empty");
  await File.deleteOne({ _id: item._id, owner });
  return { deleted: true };
}
module.exports = { name, folder, list, create, update, remove, owned, MAX_FILE, MAX_TOTAL };
