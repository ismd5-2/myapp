/** Host-owned public shares: password hashing, custom slugs and bounded public snapshots. */
const bcrypt = require("bcrypt");
const AddonPublicShare = require("../../models/AddonPublicShare");
const editorContent = require("./editorContent");

const MAX_SHARE_BYTES = 2 * 1024 * 1024;

function slug(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{2,63}$/.test(value);
}

function normalizeSlug(value) {
  if (typeof value !== "string") return "";
  return value
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/^-+|-+$/g, "");
}

function targetUrl(value) {
  if (typeof value !== "string" || value.length > 2000) return "";
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.toString() : "";
  } catch {
    return "";
  }
}

function cleanData(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_SHARE_DATA");

  if (value.kind === "url") {
    const target = targetUrl(value.targetUrl);
    if (!target) throw new Error("INVALID_SHARE_DATA");
    return {
      kind: "url",
      title: typeof value.title === "string" ? value.title.slice(0, 200) : "",
      targetUrl: target
    };
  }

  if (["file", "folder"].includes(value.kind)) {
    if (typeof value.itemId !== "string" || !/^[a-f0-9]{24}$/.test(value.itemId)) throw new Error("INVALID_SHARE_DATA");
    return { kind: value.kind, itemId: value.itemId };
  }

  const title = typeof value.title === "string" ? value.title.slice(0, 200) : "";
  const text = typeof value.text === "string" ? value.text.slice(0, 50000) : "";
  const images = Array.isArray(value.images) ? value.images : [];
  if (
    images.length > 10 ||
    images.some(
      image =>
        typeof image !== "string" ||
        image.length > 120 * 1024 ||
        !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image)
    )
  )
    throw new Error("INVALID_SHARE_DATA");

  const data = {
    kind: "note",
    title,
    text,
    images,
    noteUpdatedAt: typeof value.noteUpdatedAt === "string" ? value.noteUpdatedAt : ""
  };
  if (value.html) data.html = editorContent(value.html, Infinity, () => new Error("INVALID_SHARE_DATA")).html;
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json) > MAX_SHARE_BYTES) throw new Error("SHARE_TOO_LARGE");
  return data;
}

async function passwordHash(currentHash, options = {}) {
  const mode = ["keep", "set", "remove"].includes(options.passwordMode) ? options.passwordMode : "keep";
  if (mode === "remove") return "";
  if (mode === "keep") return currentHash || "";
  const value = options.password;
  if (typeof value !== "string" || value.length < 4 || value.length > 128 || Buffer.byteLength(value, "utf8") > 72)
    throw new Error("INVALID_SHARE_PASSWORD");
  return bcrypt.hash(value, 10);
}

async function set(addon, owner, shareSlug, key, value, options = {}) {
  if (!slug(shareSlug) || typeof key !== "string" || !key || key.length > 100) throw new Error("INVALID_SHARE_SLUG");
  const id = `${addon}:${shareSlug}`;
  const current = await AddonPublicShare.findById(id).lean();
  if (current && (current.owner !== String(owner) || current.key !== key)) throw new Error("SHARE_SLUG_TAKEN");

  const data = cleanData(value);
  const previousForKey =
    current ||
    (await AddonPublicShare.findOne({ addon, owner: String(owner), key })
      .sort({ updatedAt: -1 })
      .lean());
  const nextPasswordHash = await passwordHash(previousForKey?.passwordHash, options);
  const allowEdit = options.allowEdit === true;
  let expiresAt = previousForKey?.expiresAt || null;
  if (Object.hasOwn(options, "expiresAt")) {
    expiresAt = options.expiresAt ? new Date(options.expiresAt) : null;
    if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date()))
      throw new Error("INVALID_SHARE_EXPIRY");
  }

  if (current) {
    return AddonPublicShare.findOneAndUpdate(
      { _id: id, owner: String(owner), key },
      { $set: { data, passwordHash: nextPasswordHash, allowEdit, expiresAt } },
      { returnDocument: "after" }
    ).lean();
  }

  try {
    return (
      await AddonPublicShare.create({
        _id: id,
        addon,
        slug: shareSlug,
        owner: String(owner),
        key,
        passwordHash: nextPasswordHash,
        allowEdit,
        expiresAt,
        data
      })
    ).toObject();
  } catch (error) {
    if (error?.code === 11000) throw new Error("SHARE_SLUG_TAKEN");
    throw error;
  }
}

async function remove(addon, owner, shareSlug, key) {
  if (!slug(shareSlug) || typeof key !== "string" || !key) throw new Error("INVALID_SHARE_SLUG");
  await AddonPublicShare.deleteOne({ _id: `${addon}:${shareSlug}`, owner: String(owner), key });
  return true;
}

async function find(addon, shareSlug) {
  if (!slug(shareSlug)) return null;
  return AddonPublicShare.findOne({
    _id: `${addon}:${shareSlug}`,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }]
  }).lean();
}

async function findByKey(addon, owner, key) {
  if (typeof key !== "string" || !key) return null;
  return AddonPublicShare.findOne({ addon, owner: String(owner), key })
    .sort({ updatedAt: -1 })
    .lean();
}

async function removeByKey(addon, owner, key) {
  if (typeof key !== "string" || !key) return { deletedCount: 0 };
  return AddonPublicShare.deleteMany({ addon, owner: String(owner), key });
}

async function verifyPassword(share, password) {
  if (!share || (share.expiresAt && new Date(share.expiresAt) <= new Date())) return false;
  if (!share.passwordHash) return true;
  return typeof password === "string" && password.length <= 128 && bcrypt.compare(password, share.passwordHash);
}

async function removeAddon(addon) {
  return AddonPublicShare.deleteMany({ addon });
}

module.exports = {
  MAX_SHARE_BYTES,
  slug,
  normalizeSlug,
  targetUrl,
  cleanData,
  set,
  remove,
  find,
  findByKey,
  removeByKey,
  verifyPassword,
  removeAddon
};
