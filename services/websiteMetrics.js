"use strict";
const mongoose = require("mongoose");
const Visit = require("../models/Visit");
const enabled = () => require("./analyticsToggle").enabled();
const Install =
  mongoose.models.WebsiteInstall ||
  mongoose.model(
    "WebsiteInstall",
    new mongoose.Schema({
      _id: String,
      at: { type: Date, default: Date.now, expires: 35 * 86400 }
    })
  );
async function installed(req) {
  if (!enabled() || !require("./cookieConsent").analyticsAllowed(req)) return;
  const id = req.body?.eventId;
  if (typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))
    return;
  await Install.updateOne({ _id: id }, { $setOnInsert: { at: new Date() } }, { upsert: true });
}
async function installs() {
  if (!enabled()) return { enabled: false };
  const total = await Install.countDocuments({ at: { $gte: new Date(Date.now() - 30 * 86400000) } });
  return { enabled: true, total };
}
const windowMs = 300000;
const spike = (recent, previous) => recent >= 10 && recent >= (3 * previous) / 6;
async function errors(now = Date.now()) {
  if (!enabled()) return { enabled: false, items: [] };
  const recent = new Date(now - windowMs);
  const items = await Visit.aggregate([
    {
      $match: {
        createdAt: { $gte: new Date(now - 86400000), $lte: new Date(now) },
        statusCode: { $gte: 400, $lt: 600 }
      }
    },
    {
      $group: {
        _id: "$statusCode",
        total: { $sum: 1 },
        recent: { $sum: { $cond: [{ $gte: ["$createdAt", recent] }, 1, 0] } },
        previous: {
          $sum: {
            $cond: [
              { $and: [{ $gte: ["$createdAt", new Date(now - 7 * windowMs)] }, { $lt: ["$createdAt", recent] }] },
              1,
              0
            ]
          }
        }
      }
    },
    { $sort: { recent: -1, total: -1 } }
  ]).option({ maxTimeMS: 5000 });
  return { enabled: true, items: items.map(row => ({ ...row, spike: spike(row.recent, row.previous) })) };
}
// Coalesce alerts per status and process. The report always aggregates all recorded visits.
const windows = new Map();
function observed(code, now = Date.now()) {
  if (!Number.isInteger(code) || code < 400 || code >= 600 || !enabled()) return;
  const slot = Math.floor(now / windowMs);
  const counts = windows.get(code) || new Map();
  windows.set(code, counts);
  for (const key of counts.keys()) if (key < slot - 6) counts.delete(key);
  const recent = (counts.get(slot) || 0) + 1;
  counts.set(slot, recent);
  let previous = 0;
  for (const [key, count] of counts) if (key !== slot) previous += count;
  if (spike(recent, previous) && !spike(recent - 1, previous))
    require("./realtime").emitLocalPermission("analytics.read", "website:error-spike", { code });
}
module.exports = { installed, installs, errors, observed, spike };
