const Notification = require("../models/AndroidNotification");
const secrets = require("./secretCrypto");
const AppError = require("./appError");
const permissions = require("./adminPermissions");
const protocol = require("./androidProtocol");
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
function batch(input) {
  const invalid = () => {
    throw new AppError(400, "android_agent.invalid");
  };
  if (
    !input ||
    !Array.isArray(input.packages) ||
    !input.packages.length ||
    input.packages.length > 50 ||
    input.packages.some(p => typeof p !== "string" || p.length > 255 || !/^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(p)) ||
    !Array.isArray(input.events) ||
    input.events.length > 20 ||
    JSON.stringify(input).length > 110000
  )
    invalid();
  return input.events.map(e => {
    if (
      !e ||
      !uuid.test(e.eventId || "") ||
      !input.packages.includes(e.packageName) ||
      !Number.isSafeInteger(e.postedAt) ||
      e.postedAt < 0 ||
      e.postedAt > 1e15 ||
      typeof e.appName !== "string" ||
      e.appName.length > 160 ||
      typeof e.title !== "string" ||
      e.title.length > 300 ||
      typeof e.text !== "string" ||
      e.text.length > 4000
    )
      invalid();
    return {
      eventId: e.eventId,
      packageName: e.packageName,
      appName: e.appName,
      postedAt: e.postedAt,
      title: e.title,
      text: e.text
    };
  });
}
async function ingest(id, input) {
  const rows = batch(input),
    now = new Date();
  const delivered = [];
  for (const row of rows) {
    const { title, text, ...metadata } = row;
    try {
      const result = await Notification.updateOne(
        { device: id, eventId: row.eventId },
        {
          $setOnInsert: {
            ...metadata,
            device: id,
            ciphertext: secrets.encrypt(JSON.stringify({ title, text })),
            receivedAt: now,
            expiresAt: new Date(Date.now() + 7 * 86400000)
          }
        },
        { upsert: true }
      );
      if (result.upsertedCount) delivered.push({ ...row, receivedAt: now });
    } catch (e) {
      if (e.code !== 11000) throw e;
    }
  }
  const cutoff = await Notification.find({ device: id }).sort({ _id: -1 }).skip(4999).limit(1).select("_id").lean();
  if (cutoff[0]) await Notification.deleteMany({ device: id, _id: { $lt: cutoff[0]._id } });
  return { accepted: rows.map(e => e.eventId), items: delivered };
}
async function history(req, id) {
  if (!permissions.can(req.user, "android.read")) throw new AppError(403, "errors.forbidden");
  protocol.deviceId(id);
  const query = { device: id, cleared: { $ne: true }, expiresAt: { $gt: new Date() } };
  if (req.query.cursor) query._id = { $lt: protocol.deviceId(req.query.cursor) };
  const q = String(req.query.q || "").trim();
  if (q.length > 255) throw new AppError(400, "android_agent.invalid");
  if (q) {
    const regex = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };
    query.$or = [{ packageName: regex }, { appName: regex }];
  }
  const rows = await Notification.find(query).sort({ _id: -1 }).limit(21).select("+ciphertext").lean();
  return {
    items: rows.slice(0, 20).map(row => {
      const { ciphertext, expiresAt, device, ...metadata } = row;
      return { ...metadata, ...JSON.parse(secrets.decrypt(ciphertext)) };
    }),
    hasMore: rows.length > 20,
    cursor: rows.length > 20 ? String(rows[19]._id) : null
  };
}
module.exports = { batch, ingest, history };
