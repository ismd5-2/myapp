/** Host-owned public share storage. Addons can publish JSON snapshots but cannot choose the owner. */
const AddonPublicShare = require("../../models/AddonPublicShare");

const MAX_SHARE_BYTES = 2 * 1024 * 1024;

function slug(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9-]{2,63}$/.test(value);
}

function cleanData(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("INVALID_SHARE_DATA");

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
    title,
    text,
    images,
    noteUpdatedAt: typeof value.noteUpdatedAt === "string" ? value.noteUpdatedAt : ""
  };
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json) > MAX_SHARE_BYTES) throw new Error("SHARE_TOO_LARGE");
  return data;
}

async function set(addon, owner, shareSlug, key, value) {
  if (!slug(shareSlug) || typeof key !== "string" || !key || key.length > 100)
    throw new Error("INVALID_SHARE_SLUG");
  const id = `${addon}:${shareSlug}`;
  const current = await AddonPublicShare.findById(id).lean();
  if (current && (current.owner !== String(owner) || current.key !== key)) throw new Error("SHARE_SLUG_TAKEN");

  const data = cleanData(value);
  if (current) {
    return AddonPublicShare.findOneAndUpdate(
      { _id: id, owner: String(owner), key },
      { $set: { data } },
      { new: true }
    ).lean();
  }

  try {
    return (
      await AddonPublicShare.create({ _id: id, addon, slug: shareSlug, owner: String(owner), key, data })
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
  return AddonPublicShare.findById(`${addon}:${shareSlug}`).lean();
}

async function removeAddon(addon) {
  return AddonPublicShare.deleteMany({ addon });
}

module.exports = { MAX_SHARE_BYTES, slug, set, remove, find, removeAddon };
