"use strict";
const { ProfileError, maxTracks, slug } = require("./validation");
const maxBytes = 8 * 1024 * 1024;
const ids = content => (content?.audio?.tracks || []).map(track => track.id);

function mp3Frame(data, offset) {
  if (offset + 4 > data.length || data[offset] !== 255 || (data[offset + 1] & 0xe6) !== 0xe2) return 0;
  const version = (data[offset + 1] >> 3) & 3;
  const rate = [44100, 48000, 32000][(data[offset + 2] >> 2) & 3] / [4, 0, 2, 1][version];
  const kbps = (
    version === 3
      ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
      : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
  )[data[offset + 2] >> 4];
  const length = Math.floor(((version === 3 ? 144000 : 72000) * kbps) / rate) + ((data[offset + 2] >> 1) & 1);
  return version !== 1 && kbps && length > 4 && offset + length <= data.length ? length : 0;
}
function isAudioMp4(bytes) {
  // Inspect only the container, track and media boxes. Reject video tracks.
  let sound = false,
    video = false,
    media = false;
  function scan(offset, end, depth) {
    while (offset < end) {
      if (end - offset < 8) return false;
      const size = bytes.readUInt32BE(offset) || end - offset;
      if (size < 8 || size > end - offset) return false;
      const type = bytes.toString("latin1", offset + 4, offset + 8);
      if (depth === 0 && type === "mdat" && size > 8) media = true;
      if (depth === 3 && type === "hdlr" && size >= 20) {
        const kind = bytes.toString("latin1", offset + 16, offset + 20);
        if (kind === "soun") sound = true;
        if (kind === "vide") video = true;
      }
      if (type === ["moov", "trak", "mdia"][depth] && !scan(offset + 8, offset + size, depth + 1)) return false;
      offset += size;
    }
    return true;
  }
  return scan(0, bytes.length, 0) && sound && !video && media;
}

function isWave(bytes) {
  const end = bytes.readUInt32LE(4) + 8;
  if (end > bytes.length) return false;
  let format = false;
  for (let i = 12; i + 8 <= end;) {
    const length = bytes.readUInt32LE(i + 4);
    if (length > end - i - 8) return false;
    const type = bytes.toString("latin1", i, i + 4);
    if (type === "fmt " && length >= 16 && bytes.readUInt16LE(i + 10) && bytes.readUInt32LE(i + 12)) format = true;
    if (type === "data" && length && format) return true;
    i += 8 + length + (length % 2);
  }
  return false;
}

function audioType(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 32) throw new ProfileError("badAudio");
  if (bytes.length > maxBytes) throw new ProfileError("audioSize", 413);
  const has = (offset, word) => bytes.toString("latin1", offset, offset + word.length) === word;
  if (has(0, "RIFF") && has(8, "WAVE") && isWave(bytes)) return "audio/wav";
  if (has(0, "OggS") && bytes[4] === 0 && (has(27 + bytes[26], "OpusHead") || has(28 + bytes[26], "vorbis")))
    return "audio/ogg";
  if (has(4, "ftyp") && isAudioMp4(bytes)) return "audio/mp4";
  let offset = 0;
  if (has(0, "ID3")) {
    if (bytes.subarray(6, 10).some(n => n > 127)) throw new ProfileError("badAudio");
    offset = 10 + bytes.subarray(6, 10).reduce((total, n) => total * 128 + n, 0);
  }
  const first = mp3Frame(bytes, offset);
  if (first && mp3Frame(bytes, offset + first)) return "audio/mpeg";
  throw new ProfileError("badAudio");
}

function store({ Audio, Profile }) {
  async function stage(owner, revision, bytes) {
    const mime = audioType(bytes);
    const current = await Profile.findById(owner).select("version").lean();
    if ((current?.version || 0) !== revision) throw new ProfileError("conflict", 409);
    // At most one published set, one draft and one replacement set per owner.
    const used = new Set(await Audio.distinct("slot", { owner }));
    for (let slot = 0; slot < 3 * maxTracks; slot++) {
      if (used.has(slot)) continue;
      try {
        const row = await Audio.create({
          owner,
          revision,
          slot,
          mime,
          bytes,
          expiresAt: new Date(Date.now() + 86400000)
        });
        return { id: String(row._id) };
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
    }
    throw new ProfileError("audioStorage", 409);
  }

  async function claim(owner, revision, draft) {
    const requested = ids(draft);
    if (!requested.length) return;
    const current = await Profile.findById(owner).select("version draft.audio").lean();
    if ((current?.version || 0) !== revision) throw new ProfileError("conflict", 409);
    const incoming = requested.filter(id => !ids(current?.draft).includes(id));
    if (!incoming.length) return;
    const filter = { owner, revision, _id: { $in: incoming } };
    if ((await Audio.countDocuments(filter)) !== incoming.length) throw new ProfileError("badAudio");
    const result = await Audio.updateMany(filter, { $unset: { expiresAt: 1 } });
    if (result.matchedCount !== incoming.length) throw new ProfileError("badAudio");
  }
  async function collect(doc) {
    // Never remove uploads begun after this compare-and-swap, including another tab's work.
    await Audio.deleteMany({
      owner: doc._id,
      revision: { $lt: doc.version },
      _id: { $nin: [...ids(doc.draft), ...ids(doc.published)] }
    });
  }
  async function read(id, owner, publicSlug) {
    if (!/^[0-9a-f]{24}$/.test(id)) return null;
    const filter = owner
      ? { _id: owner, "draft.audio.tracks.id": id }
      : { "published.slug": slug(publicSlug), "published.audio.tracks": { $elemMatch: { id, visible: true } } };
    const doc = await Profile.findOne(filter).select("_id").lean();
    if (!doc) return null;
    return Audio.findOne({ _id: id, owner: doc._id }).select("+bytes");
  }
  return { stage, claim, collect, read };
}

function send(req, res, row) {
  res.set({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
    "Cross-Origin-Resource-Policy": "same-origin"
  });
  if (!row) return res.status(404).end();
  const { bytes, mime } = row;
  const size = bytes.length;
  res.set({ "Content-Type": mime, "Accept-Ranges": "bytes" });
  const ranges = req.range(size);
  if (ranges === undefined) return res.send(bytes);
  if (ranges.type !== "bytes" || ranges.length !== 1)
    return res
      .status(416)
      .set("Content-Range", "bytes */" + size)
      .end();
  const { start, end } = ranges[0];
  return res
    .status(206)
    .set("Content-Range", `bytes ${start}-${end}/${size}`)
    .send(bytes.subarray(start, end + 1));
}
module.exports = { store, send, audioType, maxBytes };
