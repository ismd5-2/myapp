"use strict";
const { z } = require("zod");
const { empty, flag, time } = require("./metrics");
const count = z.number().int().nonnegative();
const day = 86400000;
async function mika(user, args, now) {
  const policy = require("../mika/policy");
  const { enabled, mcpInbound } = policy.flags();
  const none = {
    state: "disabled",
    devices: 0,
    confirmed: 0,
    verified: 0,
    active: 0,
    waiting: 0,
    stale: 0,
    limited: false
  };
  if (!enabled || !mcpInbound) return none;
  const list = () =>
    require("../../models/AndroidDevice")
      .find({ createdBy: user._id, revokedAt: null })
      .select("_id lastSeen")
      .sort({ _id: 1 })
      .limit(65)
      .maxTimeMS(800)
      .lean();
  const devices = await list();
  const selected = devices.slice(0, 64);
  if (!selected.length) return { ...none, state: "unpaired" };
  const { Connection, Proposal } = require("../../models/Mika");
  const filter = { owner: user._id, device: { $in: selected.map(row => row._id) } };
  const connections = await Connection.find({ ...filter, disabled: { $ne: true } })
    .select("device revision confirmed verifiedAt active")
    .limit(64)
    .maxTimeMS(800)
    .lean();
  const confirmed = connections.filter(r => r.confirmed);
  const verified = confirmed.filter(r => r.verifiedAt && r.verifiedAt.getTime() <= now);
  const waiting = verified.length
    ? await Proposal.countDocuments({
        owner: user._id,
        state: "pending",
        until: { $gt: new Date(now) },
        $or: verified.map(c => ({ device: c.device, revision: c.revision }))
      }).maxTimeMS(800)
    : 0;
  const current = await list();
  if (
    current.map(d => d._id).join() !== devices.map(d => d._id).join() ||
    !policy.flags().enabled ||
    !policy.flags().mcpInbound
  )
    return null;
  return {
    state: verified.length ? "verified" : "unpaired",
    devices: selected.length,
    confirmed: confirmed.length,
    verified: verified.length,
    active: verified.filter(c => c.active).length,
    waiting,
    stale: selected.filter(r => !r.lastSeen || now < r.lastSeen.getTime() || now - r.lastSeen.getTime() >= 90000)
      .length,
    limited: devices.length > 64
  };
}
function windowStart(days, now) {
  const zone = 7 * 3600000;
  return Math.floor((now + zone) / day) * day - zone - (days - 1) * day;
}
async function installation() {
  const row = await require("../../models/Addon")
    .findOne({
      _id: "food-order",
      enabled: true,
      "health.quarantinedAt": null,
      "health.status": { $ne: "quarantined" }
    })
    .select("manifest digest trust.contentDigest")
    .lean();
  if (
    row?.manifest?.id !== "food-order" ||
    !row.manifest.native ||
    !/^\w[\w.+-]*$/.test(row.manifest.version || "") ||
    !/^[a-f0-9]{64}$/.test(row.trust?.contentDigest) ||
    !/^[a-f0-9]{64}$/.test(row.digest)
  )
    return null;
  const trust = await require("../addons/governance").trustStatus({
    manifest: row.manifest,
    contentDigest: row.trust.contentDigest
  });
  if (!trust.trusted || !trust.allowNative) return null;
  return [row.digest, row.trust.contentDigest, row.manifest.version, trust.approvedAt].join("/");
}
function pipeline(start, now) {
  const range = { $gte: new Date(start), $lte: new Date(now) };
  const done = ["delivered", "completed"];
  const valid = {
    $and: [{ $isNumber: "$total" }, { $gte: ["$total", 0] }, { $lte: ["$total", Number.MAX_SAFE_INTEGER] }]
  };
  return [
    {
      $match: {
        _trash: null,
        $or: [
          { createdAt: range },
          { fulfilledAt: range },
          { status: { $in: done }, fulfilledAt: null, updatedAt: { $gte: range.$gte } }
        ]
      }
    },
    {
      $facet: {
        created: [{ $match: { createdAt: range } }, { $group: { _id: "$status", n: { $sum: 1 } } }],
        served: [
          { $match: { status: { $in: done } } },
          {
            $set: {
              at: {
                $ifNull: [
                  "$fulfilledAt",
                  {
                    $let: {
                      vars: {
                        events: {
                          $filter: {
                            input: { $ifNull: ["$history", []] },
                            as: "event",
                            cond: { $in: ["$$event.status", done] }
                          }
                        }
                      },
                      in: { $ifNull: [{ $arrayElemAt: ["$$events.at", 0] }, "$updatedAt"] }
                    }
                  }
                ]
              }
            }
          },
          { $match: { at: range } },
          {
            $group: {
              _id: null,
              fulfilled: { $sum: 1 },
              gross: { $sum: { $cond: [valid, "$total", 0] } },
              missingTotals: { $sum: { $cond: [valid, 0, 1] } }
            }
          }
        ]
      }
    }
  ];
}
function totals(row) {
  const byStatus = new Map(row.created.map(x => [x._id, x.n]));
  const { fulfilled = 0, gross = 0, missingTotals = 0 } = row.served[0] || {};
  const pending = ["new", "confirmed", "preparing", "ready", "shipping"].reduce(
    (n, key) => n + (byStatus.get(key) || 0),
    0
  );
  return {
    created: row.created.reduce((n, r) => n + r.n, 0),
    pending,
    cancelled: byStatus.get("cancelled") || 0,
    fulfilled,
    missingTotals,
    revenueVnd: missingTotals || !Number.isSafeInteger(gross) ? null : gross
  };
}
async function orders(user, { days = 7 }, now) {
  const start = windowStart(days, now);
  const window = { days, from: new Date(start).toISOString(), until: new Date(now).toISOString() };
  const stamp = await installation();
  if (!stamp)
    return {
      ...window,
      state: "unavailable",
      created: null,
      pending: null,
      cancelled: null,
      fulfilled: null,
      revenueVnd: null,
      missingTotals: null
    };
  const collection = require("mongoose").connection.collection("addon_food-order_order");
  const [row] = await collection.aggregate(pipeline(start, now), { maxTimeMS: 1200, allowDiskUse: false }).toArray();
  if (!row || stamp !== (await installation())) return null;
  const data = totals(row);
  return { ...window, ...data, state: data.revenueVnd === null ? "partial" : "measured" };
}
function install(add, tools) {
  add(
    "mika_readiness",
    ["android.read", "mika.read"],
    "Owner-only device and Mika pairing counts. No device IDs, screen, instructions or job content.",
    empty,
    z.strictObject({
      state: z.enum(["verified", "unpaired", "disabled"]),
      devices: count,
      confirmed: count,
      verified: count,
      active: count,
      waiting: count,
      stale: count,
      limited: flag
    }),
    mika
  );
  const value = count.nullable();
  add(
    "food_order_summary",
    ["addons.manage"],
    "Admin-only trusted Food Order aggregate. Days include today in Vietnam. Created and pending use creation time, fulfilled value uses fulfillment time. No customer data.",
    z.strictObject({ days: z.number().int().min(1).max(31).optional() }),
    z.strictObject({
      state: z.enum(["unavailable", "partial", "measured"]),
      days: count,
      from: time,
      until: time,
      created: value,
      pending: value,
      cancelled: value,
      fulfilled: value,
      revenueVnd: value,
      missingTotals: value
    }),
    orders
  );
  tools.food_order_summary.adminOnly = true;
}
module.exports = { install, pipeline, totals, windowStart, installation };
