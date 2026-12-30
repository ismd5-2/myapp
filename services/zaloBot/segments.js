"use strict";
const { forChannels } = require("./channels");
const { validation, wrap, unwrap, id, hash, z, ref } = require("./common");
const { MiB, limit, formats, telegramFormats, fileName, pictures } = require("./media");

module.exports = forChannels(({ channel, models }) => {
  const { check } = validation(channel);
  const { Segment } = models;
  // Keep individual encrypted documents well below MongoDB's 16 MiB limit.
  async function persist(owner, expires, media) {
    if (media.base64.length < 4 * MiB) return media;
    const collectionRef = id();
    let position = 0;
    for (let i = 0; i < media.base64.length; i += 4 * MiB)
      await Segment.create({
        _id: id(),
        owner,
        collectionRef,
        position: position++,
        body: wrap(media.base64.slice(i, i + 4 * MiB)),
        expires
      });
    const { base64, ...meta } = media;
    return { ...meta, collectionRef, count: position, checksum: hash(base64) };
  }
  async function read(owner, media) {
    if (!media.collectionRef) return media;
    const { collectionRef, count, checksum, ...meta } = media;
    const rows = await Segment.find({ owner, collectionRef, expires: { $gt: new Date() } })
      .select("+body")
      .sort({ position: 1 })
      .limit(18)
      .lean();
    check(rows.length === count && rows.every((r, i) => r.position === i));
    const base64 = rows.map(r => unwrap(r.body)).join("");
    check(hash(base64) === checksum);
    return { ...meta, base64 };
  }
  const part = z.strictObject({
    upload: ref,
    position: z.number().int().min(0).max(33),
    base64: z
      .string()
      .max(2 * MiB)
      .regex(/^[a-zA-Z0-9+/]+={0,2}$/)
  });
  const staged = z.strictObject({
    upload: ref,
    format: z.enum(channel === "telegram" ? telegramFormats : formats),
    fileName: fileName.optional(),
    count: z.number().int().min(1).max(34)
  });
  const address = (req, key) => hash("admin", String(req.user._id), String(req.authSessionId), key);
  async function stage(req, chunk) {
    const owner = req.user._id;
    check(
      (await Segment.countDocuments({ owner, temporary: true, expires: { $gt: new Date() } })) < 70,
      "rateLimited",
      429
    );
    const collectionRef = address(req, chunk.upload);
    await Segment.create({
      _id: id(),
      temporary: true,
      collectionRef,
      owner,
      position: chunk.position,
      body: wrap(chunk.base64),
      expires: new Date(Date.now() + 900000)
    });
    return {};
  }
  async function take(req, input) {
    const { upload, count, format, fileName } = input;
    const filter = {
      owner: req.user._id,
      collectionRef: address(req, upload),
      temporary: true,
      expires: { $gt: new Date() }
    };
    const rows = await Segment.find(filter).select("+body").sort({ position: 1 }).limit(35).lean();
    check(rows.length === count && rows.every((r, i) => r.position === i), "uploadInvalid", 400);
    const base64 = rows.map(r => unwrap(r.body)).join("");
    check(
      base64.length <= Math.ceil(limit(format) / 3) * 4,
      pictures.includes(format) ? "photoLarge" : "fileLarge",
      400
    );
    await Segment.deleteMany(filter);
    return { format, fileName, base64 };
  }
  return { read, persist, part, staged, stage, take };
});
