"use strict";
const { wrap, unwrap, id, hash } = require("../zaloBot/common");
const MiB = 1024 * 1024;
module.exports = function mediaSegments(Segment, check) {
  // Keep individual encrypted documents well below MongoDB's 16 MiB limit.
  async function persist(owner, expires, media, inlineLimit = 4 * MiB) {
    if (media.base64.length < inlineLimit) return media;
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

  return { persist, read };
};
