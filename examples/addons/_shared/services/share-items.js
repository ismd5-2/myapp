module.exports = host => {
  const { ShareItem } = host.models;
  const { AppError, publicShares, validation } = host.services;
  const addon = host.id;
  const limitMaxItems = () => host.limits?.upper("shareItems", 100) ?? 100;
  const limitMaxClipboardFile = () => host.limits?.upper("clipboardFileBytes", 2097152) ?? 2097152;
  const limitMaxTempFile = () => host.limits?.upper("temporaryFileBytes", 10485760) ?? 10485760;
  const maxText = () =>
    host.limits?.upper(
      addon === "pastebin" ? "pasteTextChars" : "clipboardTextChars",
      addon === "pastebin" ? 200000 : 50000
    ) ?? (addon === "pastebin" ? 200000 : 50000);

  function cleanTitle(value, fallback = "") {
    const result = String(value || fallback).trim();
    if (result.length > 160) throw new AppError(400, "errors.validation");
    return result;
  }

  function cleanFilename(value) {
    const result = String(value || "")
      .trim()
      .normalize("NFC");
    if (!result || result.length > 180 || /[\\/\x00-\x1f\x7f]/.test(result))
      throw new AppError(400, "errors.validation");
    return result;
  }

  function cleanLanguage(value) {
    const result = String(value || "text")
      .trim()
      .toLowerCase();
    return /^[a-z0-9_+#.-]{1,40}$/.test(result) ? result : "text";
  }

  function expiry(minutes, fallback) {
    if (minutes === undefined && fallback === 0) return null;
    if (minutes === null || minutes === 0 || minutes === "0") return null;
    const value = Number(minutes ?? fallback);
    if (!Number.isInteger(value) || value < 5 || value > (host.limits?.upper("shareExpiryMinutes", 43200) ?? 43200))
      throw new AppError(400, "errors.validation");
    return new Date(Date.now() + value * 60000);
  }

  function downloadLimit(value, fallback = null) {
    if (value == null || value === "" || value === 0 || value === "0") return fallback;
    const number = Number(value);
    if (!Number.isInteger(number) || number < 1 || number > (host.limits?.upper("shareDownloadCount", 10000) ?? 10000))
      throw new AppError(400, "errors.validation");
    return number;
  }

  function shareError(error) {
    const map = {
      INVALID_SHARE_SLUG: [400, "addons.invalid_share_slug"],
      SHARE_SLUG_TAKEN: [409, "addons.share_slug_taken"],
      INVALID_SHARE_PASSWORD: [400, "addons.share_password_invalid"]
    };
    if (map[error?.message]) throw new AppError(map[error.message][0], map[error.message][1]);
    throw error;
  }

  async function quota(owner) {
    const count = await ShareItem.countDocuments({ owner });
    if (count >= limitMaxItems()) throw new AppError(409, "addons.quota_exceeded");
  }

  async function owned(owner, id, binary = false) {
    validation.objectId(id);
    const item = await ShareItem.findOne({ _id: id, owner }).select(binary ? "+data" : "-data");
    if (!item) throw new AppError(404, "addons.not_found");
    return item;
  }

  async function shareFor(item) {
    return publicShares.findByKey(addon, item.owner, String(item._id));
  }

  function summary(item, share = null) {
    return {
      id: String(item._id),
      kind: item.kind,
      title: item.title,
      text: item.kind === "file" ? "" : item.text,
      html: item.kind === "text" ? item.html || "" : "",
      language: item.language,
      filename: item.filename,
      mime: item.mime,
      bytes: item.bytes,
      expiresAt: item.expiresAt,
      maxDownloads: item.maxDownloads,
      downloads: item.downloads,
      isPublic: item.isPublic,
      slug: share?.slug || "",
      url: share ? "/share/" + routeName() + "/" + share.slug : "",
      protected: Boolean(share?.passwordHash),
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    };
  }

  function routeName() {
    if (addon === "share-clipboard") return "clipboard";
    if (addon === "temporary-file-share") return "temp-file";
    return "paste";
  }

  async function list(owner, input = {}) {
    const paged = input.limit !== undefined;
    const limit = paged ? validation.integer(input.limit, { min: 1, max: 100, fallback: 10 }) : 0;
    const page = paged
      ? validation.integer(input.page, { min: 1, max: Math.floor(Number.MAX_SAFE_INTEGER / 100), fallback: 1 })
      : 1;
    const query = ShareItem.find({ owner }).select("-data").sort({ createdAt: -1, _id: -1 });
    if (paged) query.skip((page - 1) * limit).limit(limit);
    const rows = await query.lean();
    const items = await Promise.all(
      rows.map(async item => summary(item, await publicShares.findByKey(addon, owner, String(item._id))))
    );
    return paged ? { items, total: await ShareItem.countDocuments({ owner }), page, limit } : items;
  }

  async function setShare(item, input = {}) {
    if (input.isPublic === false) {
      await publicShares.removeByKey(addon, item.owner, String(item._id));
      item.isPublic = false;
      await item.save();
      return null;
    }
    const slug = publicShares.normalizeSlug(input.slug || "");
    if (!publicShares.slug(slug)) throw new AppError(400, "addons.invalid_share_slug");
    const previous = await publicShares.findByKey(addon, item.owner, String(item._id));
    let share;
    try {
      share = await publicShares.set(
        addon,
        item.owner,
        slug,
        String(item._id),
        { kind: "file", itemId: String(item._id) },
        {
          passwordMode: input.passwordMode,
          password: input.password,
          allowEdit: false
        }
      );
    } catch (error) {
      shareError(error);
    }
    if (previous && previous.slug !== share.slug)
      await publicShares.remove(addon, item.owner, previous.slug, String(item._id));
    item.isPublic = true;
    await item.save();
    return share;
  }

  async function createText(owner, input = {}) {
    await quota(owner);
    const kind = addon === "pastebin" ? "paste" : "text";
    const invalid = () => new AppError(400, "errors.validation");
    const { text, html } =
      kind === "text" && input.html !== undefined
        ? host.libraries.editorContent(input.html, maxText(), invalid)
        : { text: String(input.text || ""), html: "" };
    if (!text || text.length > maxText()) throw invalid();
    const item = await ShareItem.create({
      owner,
      kind,
      title: cleanTitle(input.title, kind === "paste" ? "Paste" : "Clipboard"),
      text,
      html,
      language: kind === "paste" ? cleanLanguage(input.language) : "text",
      expiresAt: expiry(input.expiresMinutes, kind === "paste" ? 0 : 60),
      maxDownloads: null,
      isPublic: input.isPublic !== false
    });
    try {
      const share = item.isPublic ? await setShare(item, input) : null;
      return summary(item, share);
    } catch (error) {
      await ShareItem.deleteOne({ _id: item._id });
      throw error;
    }
  }

  async function createFile(owner, meta = {}, buffer) {
    await quota(owner);
    const max = addon === "temporary-file-share" ? limitMaxTempFile() : limitMaxClipboardFile();
    if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > max) throw new AppError(400, "errors.validation");
    const filename = cleanFilename(meta.filename);
    const item = await ShareItem.create({
      owner,
      kind: "file",
      title: cleanTitle(meta.title, filename),
      filename,
      mime: String(meta.mime || "application/octet-stream").slice(0, 120),
      bytes: buffer.length,
      data: buffer,
      expiresAt: expiry(meta.expiresMinutes, addon === "temporary-file-share" ? 1440 : 60),
      maxDownloads: downloadLimit(meta.maxDownloads, addon === "temporary-file-share" ? 10 : null),
      isPublic: false
    });
    return summary(item, null);
  }

  async function update(owner, id, input = {}) {
    const item = await owned(owner, id);
    if (input.title !== undefined) item.title = cleanTitle(input.title, item.title);
    if (item.kind === "paste" && input.text !== undefined) {
      const value = String(input.text || "");
      if (!value || value.length > maxText()) throw new AppError(400, "errors.validation");
      item.text = value;
    }
    if (item.kind === "paste" && input.language !== undefined) item.language = cleanLanguage(input.language);
    if (input.expiresMinutes !== undefined) item.expiresAt = expiry(input.expiresMinutes, 0);
    if (item.kind === "file" && input.maxDownloads !== undefined)
      item.maxDownloads = downloadLimit(input.maxDownloads, null);
    await item.save();
    const share = await setShare(item, input);
    return summary(item, share);
  }

  async function remove(owner, id) {
    const item = await owned(owner, id);
    await Promise.all([
      ShareItem.deleteOne({ _id: item._id, owner }),
      publicShares.removeByKey(addon, owner, String(item._id))
    ]);
    return { deleted: true, id: String(item._id) };
  }

  function availableFilter(id) {
    const now = new Date();
    return {
      _id: id,
      isPublic: true,
      $and: [
        { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
        { $or: [{ maxDownloads: null }, { $expr: { $lt: ["$downloads", "$maxDownloads"] } }] }
      ]
    };
  }

  async function publicItem(share, { binary = false, consume = false } = {}) {
    const id = share?.data?.itemId;
    if (!id || !/^[a-f0-9]{24}$/.test(id)) throw new AppError(404, "addons.share_not_found");
    let item;
    if (consume) {
      item = await ShareItem.findOneAndUpdate(
        availableFilter(id),
        { $inc: { downloads: 1 } },
        { returnDocument: "after" }
      ).select(binary ? "+data" : "-data");
    } else {
      item = await ShareItem.findOne(availableFilter(id)).select(binary ? "+data" : "-data");
    }
    if (!item) throw new AppError(410, "addons.share_not_found");
    return item;
  }

  async function snapshot(share) {
    const item = await publicItem(share);
    return summary(item, share);
  }

  async function download(share) {
    const item = await publicItem(share, { binary: true, consume: true });
    if (item.kind !== "file" || !item.data) throw new AppError(404, "addons.share_not_found");
    return item;
  }

  async function removeData() {
    await Promise.all([ShareItem.deleteMany({}), publicShares.removeAddon(addon)]);
    return true;
  }

  return {
    addon,
    list,
    createText,
    createFile,
    update,
    remove,
    owned,
    shareFor,
    snapshot,
    download,
    removeData,
    get MAX_CLIPBOARD_FILE() {
      return limitMaxClipboardFile();
    },
    get MAX_TEMP_FILE() {
      return limitMaxTempFile();
    }
  };
};
