module.exports = host => {
  /** Host-owned file operations. Every lookup binds the resource to the authenticated owner. */
  const { ManagedFile: File } = host.models;
  const { AppError, publicShares, validation } = host.services;

  const SHARE_ADDON = "file-manager";
  const MAX_FILE = 10 * 1024 * 1024;
  const MAX_TOTAL = 100 * 1024 * 1024;
  const MAX_ITEMS = 200;
  const limit = (key, fallback, actor) => host.limits?.get(key, fallback, actor) ?? fallback;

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
    const depth = limit("folderDepth", 8);
    if (depth && parts.length > depth) throw new AppError(400, "files.invalid_folder");
    return parts.map(name).join("/");
  }

  function itemPath(item) {
    return item.folder ? item.folder + "/" + item.name : item.name;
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

  async function usage(owner, actor) {
    const [row] = await File.aggregate([
      { $match: { owner: new host.mongoose.Types.ObjectId(String(owner)) } },
      { $group: { _id: null, bytes: { $sum: "$bytes" }, count: { $sum: 1 } } }
    ]);
    const caps = [limit("fileMaxBytes", MAX_FILE, actor), limit("uploadBytes", 32 * 1024 * 1024, actor)].filter(
      Boolean
    );
    return {
      bytes: row?.bytes || 0,
      count: row?.count || 0,
      maxBytes: limit("storageMaxBytes", MAX_TOTAL, actor),
      maxFile: caps.length ? Math.min(...caps) : 0,
      maxItems: limit("fileMaxItems", MAX_ITEMS, actor)
    };
  }

  async function list(owner, input = {}, actor) {
    const current = await existingFolder(owner, input.folder || "");
    const search = typeof input.q === "string" ? input.q.trim().slice(0, 100) : "";
    const filter = { owner, folder: current };
    if (search) filter.name = new RegExp(validation.escapeRegex(search), "i");
    const page = validation.integer(input.page, {
      min: 1,
      max: Math.floor(Number.MAX_SAFE_INTEGER / 100),
      fallback: 1
    });
    const size = validation.integer(input.limit, { min: 1, max: 100, fallback: 30 });
    const [items, total, quota] = await Promise.all([
      File.find(filter)
        .select("-data")
        .sort({ kind: -1, name: 1 })
        .skip((page - 1) * size)
        .limit(size)
        .lean(),
      File.countDocuments(filter),
      usage(owner, actor)
    ]);
    return { items, total, page, limit: size, folder: current, quota };
  }

  async function create(owner, input, buffer = null, actor) {
    const cleanName = name(input.name);
    const parent = await existingFolder(owner, input.folder || "");
    const kind = buffer === null ? "folder" : "file";
    const depth = limit("folderDepth", 8, actor);
    if (kind === "folder" && depth && (parent ? parent.split("/").length : 0) >= depth)
      throw new AppError(400, "files.invalid_folder");
    const bytes = buffer?.length || 0;
    const quota = await usage(owner, actor);
    if (kind === "file" && (!Buffer.isBuffer(buffer) || !bytes || (quota.maxFile && bytes > quota.maxFile)))
      throw new AppError(400, "files.file_too_large");
    if ((quota.maxItems && quota.count >= quota.maxItems) || (quota.maxBytes && quota.bytes + bytes > quota.maxBytes))
      throw new AppError(409, "files.quota");
    try {
      host.services.manager.assertLease();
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
    const item = await File.findOne({ _id: id, owner }).select(
      binary === "blob" ? "+blob" : binary ? "+data +blob" : "-data"
    );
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
    const ownPath = itemPath(item);
    if (
      item.kind === "folder" &&
      (target === ownPath ||
        target.startsWith(ownPath + "/") ||
        (limit("folderDepth", 8) && target.split("/").filter(Boolean).length >= limit("folderDepth", 8)))
    )
      throw new AppError(400, "files.invalid_folder");
    item.name = name(input.name ?? item.name);
    item.folder = target;
    try {
      host.services.manager.assertLease();
      await item.save();
    } catch (error) {
      if (error.code === 11000) throw new AppError(409, "files.duplicate");
      throw error;
    }
    return item;
  }

  async function remove(owner, id) {
    const item = await owned(owner, id, "blob");
    if (
      item.kind === "folder" &&
      (await File.exists({ owner, folder: item.folder ? item.folder + "/" + item.name : item.name }))
    )
      throw new AppError(409, "files.folder_not_empty");
    host.services.manager.assertLease();
    const cleanup = item.blob
      ? await host.models.ManagedUpload.create({
          owner,
          blob: item.blob,
          key: "delete-" + item._id,
          expiresAt: new Date()
        })
      : null;
    await File.deleteOne({ _id: item._id, owner });
    await publicShares.removeByKey(SHARE_ADDON, owner, String(item._id));
    if (cleanup) {
      await host.uploads.remove(item);
      await host.models.ManagedUpload.deleteOne({ _id: cleanup._id });
    }
    return { deleted: true };
  }

  function shareFailure(error) {
    const map = {
      INVALID_SHARE_SLUG: [400, "files.share_invalid_slug"],
      SHARE_SLUG_TAKEN: [409, "files.share_slug_taken"],
      INVALID_SHARE_PASSWORD: [400, "files.share_invalid_password"],
      INVALID_SHARE_EXPIRY: [400, "files.share_invalid_expiry"],
      INVALID_SHARE_DATA: [400, "errors.validation"]
    };
    const mapped = map[error?.message];
    if (mapped) throw new AppError(mapped[0], mapped[1]);
    throw error;
  }

  function shareSummary(item, share) {
    if (!share) return null;
    return {
      id: String(item._id),
      kind: item.kind,
      name: item.name,
      slug: share.slug,
      url: "/share/files/" + share.slug,
      protected: Boolean(share.passwordHash),
      expiresAt: share.expiresAt || null,
      updatedAt: share.updatedAt
    };
  }

  async function shareInfo(owner, id) {
    const item = await owned(owner, id);
    const share = await publicShares.findByKey(SHARE_ADDON, owner, String(item._id));
    return shareSummary(item, share);
  }

  async function setShare(owner, id, input = {}) {
    const item = await owned(owner, id);
    const key = String(item._id);
    const shareSlug = publicShares.normalizeSlug(input.slug || "");
    if (!publicShares.slug(shareSlug)) throw new AppError(400, "files.share_invalid_slug");
    const current = await publicShares.findByKey(SHARE_ADDON, owner, key);

    let share;
    try {
      share = await publicShares.set(
        SHARE_ADDON,
        owner,
        shareSlug,
        key,
        { kind: item.kind, itemId: key },
        {
          passwordMode: input.passwordMode,
          password: input.password,
          allowEdit: false,
          ...(Object.hasOwn(input, "expiresAt") ? { expiresAt: input.expiresAt } : {})
        }
      );
    } catch (error) {
      shareFailure(error);
    }

    if (current && current.slug !== share.slug) await publicShares.remove(SHARE_ADDON, owner, current.slug, key);
    return shareSummary(item, share);
  }

  async function removeShare(owner, id) {
    const item = await owned(owner, id);
    await publicShares.removeByKey(SHARE_ADDON, owner, String(item._id));
    return { deleted: true, id: String(item._id) };
  }

  function publicItem(item, rootPath = "") {
    const absolutePath = itemPath(item);
    const relativePath = rootPath ? absolutePath.slice(rootPath.length + 1) : item.name;
    return {
      id: String(item._id),
      kind: item.kind,
      name: item.name,
      path: relativePath,
      bytes: item.bytes,
      updatedAt: item.updatedAt
    };
  }

  async function publicSnapshot(owner, id) {
    const rootItem = await owned(owner, id);
    if (rootItem.kind === "file") {
      return {
        kind: "file",
        title: rootItem.name,
        rootId: String(rootItem._id),
        totalFiles: 1,
        totalBytes: rootItem.bytes,
        items: [publicItem(rootItem)]
      };
    }

    const rootPath = itemPath(rootItem);
    const descendants = await File.find({
      owner,
      folder: { $regex: new RegExp("^" + validation.escapeRegex(rootPath) + "(?:/|$)") }
    })
      .select("-data")
      .sort({ folder: 1, kind: -1, name: 1 })
      .lean();

    const items = descendants.map(item => publicItem(item, rootPath));
    const files = items.filter(item => item.kind === "file");
    return {
      kind: "folder",
      title: rootItem.name,
      rootId: String(rootItem._id),
      totalFiles: files.length,
      totalBytes: files.reduce((sum, item) => sum + item.bytes, 0),
      items
    };
  }

  async function sharedFile(owner, rootId, fileId) {
    const [rootItem, item] = await Promise.all([owned(owner, rootId), owned(owner, fileId, true)]);
    if (item.kind !== "file") throw new AppError(404, "files.not_found");

    if (rootItem.kind === "file") {
      if (String(rootItem._id) !== String(item._id)) throw new AppError(404, "files.not_found");
      return item;
    }

    const rootPath = itemPath(rootItem);
    if (item.folder !== rootPath && !item.folder.startsWith(rootPath + "/")) throw new AppError(404, "files.not_found");
    return item;
  }

  return {
    SHARE_ADDON,
    name,
    folder,
    existingFolder,
    usage,
    list,
    create,
    update,
    remove,
    owned,
    shareInfo,
    setShare,
    removeShare,
    publicSnapshot,
    sharedFile,
    MAX_FILE,
    MAX_TOTAL
  };
};
