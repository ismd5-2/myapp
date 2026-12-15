const sharp = require("sharp");
const Attachment = require("../../models/SupportAttachment");
const tickets = require("./tickets");

const sizeLimit = 10 * 1024 * 1024;
const chunkLimit = 768 * 1024;
const mimeFormats = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" };

function filename(originalName, format) {
  const base = String(originalName || "image")
    .replace(/[^\p{L}\p{N} _.-]/gu, "")
    .replace(/\.[a-z0-9]+$/i, "")
    .slice(0, 100);
  return (base || "image") + "." + format;
}

async function normalize(bytes, mime) {
  if (!Object.hasOwn(mimeFormats, mime) || !Buffer.isBuffer(bytes) || !bytes.length || bytes.length > sizeLimit)
    tickets.attachmentError();
  const format = mimeFormats[mime];
  try {
    const image = sharp(bytes, { failOn: "warning", limitInputPixels: 16000000, sequentialRead: true });
    const info = await image.metadata();
    if (info.format !== format || info.width > 8000 || info.height > 8000 || (info.pages || 1) !== 1)
      tickets.attachmentError();
    const result = await image.rotate().toFormat(format).toBuffer();
    if (result.length > sizeLimit) tickets.attachmentError();
    return result;
  } catch {
    tickets.attachmentError();
  }
}
const expiresAt = () => new Date(Date.now() + 60 * 60000);
const describe = item => ({ id: String(item._id), name: item.name });

async function upload(actor, bytes, mime, originalName) {
  const result = await normalize(bytes, mime);
  const item = await Attachment.create({
    uploader: tickets.uploader(actor),
    bytes: result,
    mime,
    name: filename(originalName, mimeFormats[mime]),
    expiresAt: expiresAt()
  });
  return describe(item);
}

async function begin(actor, { mime, size, name }) {
  if (
    !Object.hasOwn(mimeFormats, mime) ||
    !Number.isInteger(size) ||
    size <= chunkLimit ||
    size > sizeLimit ||
    typeof name !== "string" ||
    name.length > 160
  )
    tickets.attachmentError();
  const item = await Attachment.create({
    uploader: tickets.uploader(actor),
    mime,
    name: filename(name, mimeFormats[mime]),
    expiresAt: expiresAt(),
    uploadSize: size,
    uploadedSize: 0
  });
  return describe(item);
}

async function chunk(actor, id, offset, bytes) {
  if (
    !/^[a-f0-9]{24}$/i.test(id) ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    !Buffer.isBuffer(bytes) ||
    !bytes.length ||
    bytes.length > chunkLimit
  )
    tickets.attachmentError();
  const filter = {
    _id: id,
    uploader: tickets.uploader(actor),
    expiresAt: { $gt: new Date() },
    uploadedSize: offset,
    uploadSize: { $gte: offset + bytes.length }
  };
  const item = await Attachment.findOneAndUpdate(
    filter,
    { $push: { chunks: bytes }, $inc: { uploadedSize: bytes.length } },
    { returnDocument: "after", projection: { chunks: 0, bytes: 0 } }
  );
  if (!item) tickets.attachmentError();
  if (item.uploadedSize < item.uploadSize) return { offset: item.uploadedSize, complete: false };

  const completed = await Attachment.findById(item._id).select("+chunks");
  if (!completed) tickets.attachmentError();
  let validated;
  try {
    validated = await normalize(Buffer.concat(completed.chunks), item.mime);
  } catch (error) {
    await Attachment.deleteOne({ _id: item._id, uploadSize: item.uploadSize });
    throw error;
  }
  await Attachment.updateOne(
    { _id: item._id, uploadSize: item.uploadSize },
    { $set: { bytes: validated }, $unset: { chunks: 1, uploadSize: 1, uploadedSize: 1 } }
  );
  return { ...describe(item), complete: true };
}

module.exports = { upload, begin, chunk, sizeLimit, chunkLimit };
