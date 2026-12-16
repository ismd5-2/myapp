"use strict";
const { createHash } = require("node:crypto");
const { serialize, deserialize } = require("bson");
const { DAY, need, check } = require("./databaseJobs");
const { format, hash, MAX_PLAIN } = require("./databaseStreamCodecs");
const Part = require("../models/DatabaseTransferPart");
const documents = require("./databaseDocuments");

const PART = 512 * 1024,
  MAX_FILE = 128 * 1024 * 1024;
const future = () => new Date(Date.now() + 2 * DAY);
function ref(owner, bucket, group, seq) {
  return { owner, bucket, group, ...(seq === undefined ? {} : { seq }) };
}
function valid() {
  return { expiresAt: { $gt: new Date() } };
}
function identifier(key) {
  check(typeof key === "string" && /^[a-f0-9-]{24,64}$/i.test(key));
  return key;
}
async function open(user, body) {
  need(user, "database.read", "database.import");
  const { database, collection, bytes } = body;
  check(Number.isSafeInteger(bytes) && bytes > 0 && bytes <= MAX_FILE, 413);
  const kind = format(body);
  await documents.target({ database, collection }, undefined, true);
  const owner = user._id;
  const bucket = hash(JSON.stringify([String(owner), identifier(body.requestId)]));
  await Part.init();
  const id = ref(owner, bucket, "manifest", 0);
  const meta = { database, collection, bytes, parts: Math.ceil(bytes / PART), ...kind };
  const digest = hash(JSON.stringify(meta));
  const existing = await Part.collection.findOne(id);
  if (!existing) {
    const active = await Part.collection.countDocuments({ owner, group: "manifest", ...valid() }, { limit: 12 });
    check(active < 12, 429);
    try {
      await Part.collection.updateOne(
        id,
        { $setOnInsert: { ...id, meta, expiresAt: future(), digest } },
        { upsert: true }
      );
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
  }
  const saved = await Part.collection.findOne({ ...id, ...valid() });
  check(saved && saved.digest === digest, 409);
  const received = await Part.collection
    .find({ ...ref(owner, bucket, "input"), ...valid() }, { projection: { seq: 1, digest: 1, _id: 0 } })
    .toArray();
  return { upload: bucket, partBytes: PART, parts: meta.parts, received };
}
async function manifest(user, upload) {
  need(user, "database.read", "database.import");
  const file = await Part.collection.findOne({ ...ref(user._id, identifier(upload), "manifest", 0), ...valid() });
  check(file, 404);
  return file;
}
async function upload(user, body) {
  const file = await manifest(user, body.upload);
  const { seq, base64 } = body;
  const { parts, bytes } = file.meta;
  check(
    Number.isSafeInteger(seq) &&
      seq >= 0 &&
      seq < parts &&
      typeof base64 === "string" &&
      base64.length <= Math.ceil(PART / 3) * 4
  );
  const data = Buffer.from(base64, "base64");
  check(data.length === Math.min(PART, bytes - seq * PART) && data.toString("base64") === base64);
  const id = ref(user._id, file.bucket, "input", seq);
  const digest = hash(data);
  try {
    await Part.collection.updateOne(
      id,
      { $setOnInsert: { ...id, digest, data, expiresAt: file.expiresAt } },
      { upsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  check(await Part.collection.findOne({ ...id, ...valid(), digest }, { projection: { _id: 1 } }), 409);
  return { digest, seq };
}
async function input(user, body) {
  const file = await manifest(user, body.upload);
  check(file.meta.database === body.database && file.meta.collection === body.collection, 403);
  check(file.expiresAt.getTime() > Date.now() + DAY, 409);
  const rows = await Part.collection
    .find(
      { ...ref(user._id, file.bucket, "input"), ...valid() },
      { projection: { seq: 1, digest: 1 }, sort: { seq: 1 } }
    )
    .toArray();
  check(rows.length === file.meta.parts && rows.every((item, i) => item.seq === i), 409);
  return {
    upload: file.bucket,
    digests: rows.map(row => row.digest),
    bytes: file.meta.bytes,
    format: file.meta.format,
    gzip: file.meta.gzip
  };
}
async function* bytes(owner, bucket, group, digests, signal) {
  let i = 0;
  const cursor = Part.collection.find(
    { ...ref(owner, bucket, group), ...valid() },
    { sort: { seq: 1 }, batchSize: 4, promoteBuffers: true, signal }
  );
  try {
    for await (const part of cursor) {
      check(part.seq === i && hash(part.data) === digests[i], 409);
      i++;
      yield part.data;
    }
    check(i === digests.length, 409);
  } finally {
    await cursor.close();
  }
}
async function* read(job, stats, signal) {
  const { upload, digests } = job.payload;
  const checksum = createHash("sha256");
  let size = 0;
  for await (const data of bytes(job.owner, upload, "input", digests, signal)) {
    size += data.length;
    checksum.update(data);
    yield data;
  }
  check(size === job.payload.bytes, 409);
  stats.sha256 = checksum.digest("hex");
}
async function saveRows(job, rows, keys, session) {
  const data = serialize({ rows });
  check(data.length <= 4 * 1024 * 1024, 413);
  const digest = hash(data);
  const seq = job.checkpoint?.parts || 0;
  const id = ref(job.owner, String(job._id), job.payload.phase === "scan" ? "rows" : "result", seq);
  await Part.collection.insertOne({ ...id, digest, data, keys, expiresAt: job.expiresAt }, { session });
  return { parts: seq + 1, chain: hash((job.checkpoint?.chain || "") + digest) };
}
function unpack(part) {
  check(part && hash(part.data) === part.digest, 409);
  return deserialize(part.data, { promoteValues: false, bsonRegExp: true }).rows.map(row => ({
    ...row,
    line: Number(row.line)
  }));
}
async function chunk(job, session) {
  const seq = job.checkpoint?.parts || 0;
  const part = await Part.collection.findOne(
    { ...ref(job.owner, job.payload.scanId, "rows", seq), ...valid() },
    { session, promoteBuffers: true }
  );
  const rows = unpack(part);
  const chain = hash((job.checkpoint?.readChain || "") + part.digest);
  check(seq < job.payload.parts);
  if (seq + 1 === job.payload.parts)
    check(chain === job.payload.chain && job.processed + rows.length === job.total, 409);
  return { rows, readChain: chain };
}
async function* chunks(job, signal) {
  let seq = 0,
    chain = "";
  const query = ref(job.owner, String(job._id), job.payload.phase === "scan" ? "rows" : "result");
  const cursor = Part.collection.find(
    { ...query, ...valid(), seq: { $lt: job.checkpoint.parts || 0 } },
    { sort: { seq: 1 }, batchSize: 2, promoteBuffers: true, signal }
  );
  try {
    for await (const part of cursor) {
      check(part.seq === seq++, 409);
      chain = hash(chain + part.digest);
      yield unpack(part);
    }
    check(seq === (job.checkpoint.parts || 0) && chain === (job.checkpoint.chain || ""), 409);
  } finally {
    await cursor.close();
  }
}
async function saveFile(job, source, context) {
  const digests = [];
  const checksum = createHash("sha256");
  const bucket = hash(String(job._id) + ":" + context.runToken);
  let size = 0,
    buffer = Buffer.allocUnsafe(PART),
    used = 0;
  async function flush() {
    context.assertLease();
    const data = buffer.subarray(0, used);
    const digest = hash(data);
    const id = ref(job.owner, bucket, "output", digests.length);
    await Part.collection.insertOne({ ...id, data, digest, expiresAt: job.expiresAt });
    digests.push(digest);
    buffer = Buffer.allocUnsafe(PART);
    used = 0;
  }
  for await (const data of source) {
    context.assertLease();
    size += data.length;
    check(size <= MAX_PLAIN, 413);
    checksum.update(data);
    for (let offset = 0; offset < data.length;) {
      const count = Math.min(data.length - offset, PART - used);
      data.copy(buffer, used, offset, offset + count);
      used += count;
      offset += count;
      if (used === PART) await flush();
    }
  }
  if (used) await flush();
  return { bucket, digests, bytes: size, sha256: checksum.digest("hex") };
}
async function priorKeys(job, keys, session) {
  if (!keys.length) return new Set();
  const pipeline = [
    { $match: { ...ref(job.owner, String(job._id), "rows"), keys: { $in: keys }, ...valid() } },
    { $project: { _id: 0, items: { $setIntersection: ["$keys", { $literal: keys }] } } }
  ];
  const seen = new Set();
  for await (const row of Part.collection.aggregate(pipeline, { session, maxTimeMS: 3000 }))
    for (const key of row.items) seen.add(key);
  return seen;
}
module.exports = {
  open,
  upload,
  input,
  read,
  saveRows,
  chunk,
  chunks,
  saveFile,
  bytes,
  priorKeys,
  identifier,
  MAX_FILE,
  PART
};
