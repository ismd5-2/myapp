const { randomBytes } = require("node:crypto");

const MAX_ALBUMS = 50;
const MAX_PHOTOS = 50;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_ALBUM_BYTES = 100 * 1024 * 1024;
const formats = {
  jpeg: ["image/jpeg", "jpg"],
  png: ["image/png", "png"],
  webp: ["image/webp", "webp"],
  gif: ["image/gif", "gif"],
  heif: ["image/avif", "avif"]
};

class AlbumError extends Error {
  constructor(status, key) {
    super(key);
    this.status = status;
    this.key = key;
  }
}

const id = value => typeof value === "string" && /^[a-f\d]{24}$/.test(value);
const cleanName = value =>
  String(value)
    .replace(/[\p{Cc}\p{Cf}<>:"/\\|?*]/gu, "_")
    .trim();

module.exports = host => {
  const { mongoose, libraries } = host;
  const { Schema } = mongoose;
  const objectId = Schema.Types.ObjectId;
  const photoEntry = new Schema(
    { _id: { type: String, required: true }, name: String, mime: String, bytes: Number },
    { id: false }
  );
  const albumSchema = new Schema(
    {
      owner: { type: objectId, required: true },
      slot: { type: Number, required: true },
      title: { type: String, required: true },
      photos: [photoEntry],
      bytes: { type: Number, default: 0 },
      slug: String,
      passwordHash: { type: String, select: false },
      shareKey: { type: String, select: false }
    },
    { timestamps: true, versionKey: false }
  );
  albumSchema.index({ owner: 1, slot: 1 }, { unique: true });
  albumSchema.index({ slug: 1 }, { unique: true, sparse: true });
  const Album = host.model("PhotoAlbum", albumSchema);
  const photoSchema = new Schema(
    {
      _id: { type: String, required: true },
      album: { type: objectId, required: true, index: true },
      data: { type: Buffer, required: true, select: false },
      thumbnail: { type: Buffer, required: true, select: false }
    },
    { versionKey: false }
  );
  const Photo = host.model("Photo", photoSchema);

  const format = (album, includePhotos = true) => ({
    title: album.title,
    count: album.photos.length,
    ...(includePhotos && { photos: album.photos.map(({ _id, name, bytes }) => ({ id: _id, name, bytes })) })
  });
  const ownedFormat = (album, includePhotos) => ({
    ...format(album, includePhotos),
    id: String(album._id),
    bytes: album.bytes,
    slug: album.slug || "",
    protected: Boolean(album.passwordHash)
  });

  const missing = () => new AlbumError(404, "error.missing");
  function title(value) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > 120)
      throw new AlbumError(400, "error.title");
    return value.trim();
  }

  async function owned(owner, albumId, session) {
    if (!id(albumId)) throw missing();
    const album = await Album.findOne({ _id: albumId, owner })
      .select("+passwordHash")
      .session(session || null)
      .lean();
    if (!album) throw missing();
    return album;
  }

  async function create(owner, value) {
    const name = title(value);
    const occupied = new Set(await Album.distinct("slot", { owner }));
    for (let slot = 0; slot < MAX_ALBUMS; slot++) {
      if (occupied.has(slot)) continue;
      try {
        return ownedFormat(await Album.create({ owner, slot, title: name }));
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
    }
    throw new AlbumError(409, "error.albumLimit");
  }

  async function update(owner, albumId, fields) {
    if (!id(albumId)) throw missing();
    const result = await Album.findOneAndUpdate({ _id: albumId, owner }, fields, { returnDocument: "after" })
      .select("+passwordHash")
      .lean();
    if (!result) throw missing();
    return ownedFormat(result);
  }

  async function share(owner, albumId, slug, passwordHash) {
    try {
      const fields = { $set: { slug, shareKey: randomBytes(32).toString("hex") } };
      if (passwordHash !== undefined) fields.$set.passwordHash = passwordHash;
      return await update(owner, albumId, fields);
    } catch (error) {
      if (error.code === 11000) throw new AlbumError(409, "error.slugTaken");
      throw error;
    }
  }

  async function upload(owner, albumId, photoId, uploadName, data) {
    const current = await owned(owner, albumId);
    if (!id(photoId)) throw new AlbumError(400, "error.image");
    if (current.photos.some(photo => photo._id === photoId)) return ownedFormat(current);
    if (!Buffer.isBuffer(data) || !data.length) throw new AlbumError(415, "error.image");
    if (data.length > MAX_PHOTO_BYTES) throw new AlbumError(413, "error.photoLimit");

    const image = libraries.sharp(data, { limitInputPixels: 52_000_000, failOn: "error" });
    let type, thumbnail;
    try {
      const info = await image.metadata();
      type = Object.hasOwn(formats, info.format) && formats[info.format];
      if (!type || (info.format === "heif" && info.compression !== "av1")) throw new Error("Unsupported image");
      thumbnail = await image
        .autoOrient()
        .resize(480, 480, { fit: "inside", withoutEnlargement: true })
        .webp()
        .toBuffer();
    } catch {
      throw new AlbumError(415, "error.image");
    }
    const [mime, extension] = type;
    const base = cleanName(uploadName)
      .replace(/\.[a-z\d]{2,6}$/i, "")
      .replace(/^[. ]+|[. ]+$/g, "");
    const name = (Array.from(base).slice(0, 140).join("") || "photo") + "." + extension;

    return mongoose.connection.transaction(async session => {
      const album = await owned(owner, albumId, session);
      if (album.photos.some(photo => photo._id === photoId)) return ownedFormat(album);
      if (album.photos.length >= MAX_PHOTOS || album.bytes + data.length > MAX_ALBUM_BYTES)
        throw new AlbumError(409, "error.albumFull");
      const meta = { _id: photoId, name, mime, bytes: data.length };
      await Album.updateOne({ _id: album._id }, { $push: { photos: meta }, $inc: { bytes: data.length } }, { session });
      await new Photo({ _id: photoId, album: album._id, data, thumbnail }).save({ session });
      return ownedFormat({ ...album, bytes: album.bytes + data.length, photos: [...album.photos, meta] });
    });
  }

  async function removePhoto(owner, albumId, photoId) {
    return mongoose.connection.transaction(async session => {
      const album = await owned(owner, albumId, session);
      const meta = album.photos.find(photo => photo._id === photoId);
      if (!meta) return ownedFormat(album);
      await Album.updateOne(
        { _id: album._id },
        { $pull: { photos: { _id: photoId } }, $inc: { bytes: -meta.bytes } },
        { session }
      );
      await Photo.deleteOne({ _id: photoId, album: album._id }, { session });
      return ownedFormat({
        ...album,
        bytes: album.bytes - meta.bytes,
        photos: album.photos.filter(photo => photo._id !== photoId)
      });
    });
  }

  return {
    format,
    owned,
    ownedFormat,
    create,
    share,
    upload,
    removePhoto,
    async init() {
      await Promise.all([Album.createIndexes(), Photo.createIndexes()]);
    },
    async list(owner) {
      return (await Album.find({ owner }).select("+passwordHash").sort({ updatedAt: -1 }).lean()).map(album =>
        ownedFormat(album, false)
      );
    },
    rename: (owner, albumId, value) => update(owner, albumId, { $set: { title: title(value) } }),
    unshare: (owner, albumId) => update(owner, albumId, { $unset: { slug: "", passwordHash: "", shareKey: "" } }),
    shared: slug => Album.findOne({ slug }).select("+passwordHash +shareKey").lean(),
    async bytes(album, photoId, field) {
      const meta = album.photos.find(photo => photo._id === photoId);
      if (!meta) throw missing();
      const photo = await Photo.findOne({ _id: meta._id, album: album._id }).select("+" + field);
      if (!photo) throw missing();
      return { meta, data: photo[field] };
    },
    async remove(owner, albumId) {
      await mongoose.connection.transaction(async session => {
        const album = await owned(owner, albumId, session);
        await Album.deleteOne({ _id: album._id }, { session });
        await Photo.deleteMany({ album: album._id }, { session });
      });
    },
    async removeData() {
      await Promise.all([Album.deleteMany({}), Photo.deleteMany({})]);
    }
  };
};

module.exports.AlbumError = AlbumError;
module.exports.MAX_PHOTO_BYTES = MAX_PHOTO_BYTES;
module.exports.cleanName = cleanName;
