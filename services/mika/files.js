"use strict";
const { check, enabled, allowed, reveal } = require("./policy");
const { hash, api } = require("./transport");
const { Connection, Run } = require("../../models/Mika");
const { scope, validDevice } = require("./jobs");
const Device = require("../../models/AndroidDevice");
const max = 10 * 1024 * 1024;
// Restrict the pilot to decoded and re-encoded still images. No active documents.
async function clean(data) {
  check(data.length > 0 && data.length <= max);
  const sharp = require("sharp"),
    image = sharp(data, { limitInputPixels: 12000000, failOn: "warning" });
  const meta = await image.metadata();
  check(["png", "jpeg"].includes(meta.format) && !(meta.pages > 1));
  const bytes = await image.rotate().jpeg({ quality: 88 }).toBuffer();
  check(bytes.length <= max);
  return bytes;
}
async function prepare(ctx, files) {
  if (!files?.length) return [];
  enabled("files");
  allowed(ctx.user, "files");
  check(files.length <= 3);
  const result = [];
  let size = 0;
  for (const f of files) {
    const bytes = await clean(f.buffer);
    size += bytes.length;
    check(size <= max);
    result.push({ name: "sample-" + (result.length + 1) + ".jpg", bytes, digest: hash(bytes) });
  }
  return result;
}
async function download(ctx, id, index) {
  enabled("files");
  allowed(ctx.user, "files");
  const run = await Run.findOne({
    _id: id,
    owner: ctx.user._id,
    closed: { $gt: new Date(Date.now() - 86400000) },
    archived: { $ne: true }
  })
    .select("+files")
    .lean();
  check(run?.files);
  const file = JSON.parse(reveal(run.files))[index];
  check(file && file.size <= max);
  const c = await Connection.findOne({ ...scope(run), confirmed: true, disabled: { $ne: true } })
    .select("+secret")
    .lean();
  check(c);
  const chunks = [];
  let offset = 0;
  while (offset < file.size) {
    enabled("files");
    check(await Device.exists(validDevice(ctx.user._id, run.device)));
    check(chunks.length < 100 && (await Connection.exists({ ...scope(run), confirmed: true })));
    const v = await api(c).download(run.uuid, file.id, offset);
    const data = Buffer.from(v.data, "base64");
    check(v.size === file.size && offset === v.offset && data.length && data.length <= 131072);
    offset += data.length;
    check(offset <= file.size && v.next_offset === (offset === file.size ? null : offset));
    chunks.push(data);
  }
  const bytes = Buffer.concat(chunks);
  check(hash(bytes) === file.sha256);
  return clean(bytes);
}
module.exports = { prepare, download, clean };
