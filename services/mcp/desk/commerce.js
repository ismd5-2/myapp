"use strict";
const { z } = require("zod");
const { empty, flag, num, time, iso } = require("../metrics");
const { windowStart, installation } = require("../deviceOrders");
const day = 86400000;
const count = z.number().int().nonnegative();
function reconcile(rows) {
  const summary = {
    sample: Math.min(rows.length, 100),
    limited: rows.length > 100,
    missing: 0,
    duplicate: 0,
    mismatch: 0,
    matched: 0,
    bankVerified: false
  };
  for (const r of rows.slice(0, 100)) {
    const [t] = r.entries;
    if (!t) summary.missing++;
    else if (r.entries.length > 1) summary.duplicate++;
    else if (
      t.type !== "credit" ||
      t.currency !== "VND" ||
      !r.user ||
      !r.transaction ||
      String(r.user) !== String(t.user) ||
      !Number.isSafeInteger(t.balanceBefore) ||
      t.balanceBefore < 0 ||
      !Number.isSafeInteger(t.balanceAfter) ||
      r.amount <= 0 ||
      !Number.isSafeInteger(r.amount) ||
      r.amount !== t.amount ||
      String(r.transaction) !== String(t._id) ||
      t.balanceBefore + t.amount !== t.balanceAfter
    )
      summary.mismatch++;
    else summary.matched++;
  }
  return summary;
}
async function wallet() {
  const Deposit = require("../../../models/WalletDeposit"),
    Transaction = require("../../../models/WalletTransaction");
  const rows = await Deposit.aggregate([
    { $match: { status: "approved" } },
    { $sort: { _id: -1 } },
    { $limit: 101 },
    { $project: { transaction: 1, user: 1, amount: 1 } },
    {
      $lookup: {
        from: Transaction.collection.name,
        localField: "_id",
        foreignField: "sourceId",
        as: "entries",
        pipeline: [
          { $match: { source: "deposit" } },
          { $limit: 2 },
          { $project: { amount: 1, user: 1, type: 1, currency: 1, balanceBefore: 1, balanceAfter: 1 } }
        ]
      }
    }
  ]).option({ maxTimeMS: 1400, allowDiskUse: false });
  return reconcile(rows);
}
function menuPipeline(start, end) {
  const done = ["completed", "delivered"];
  const previous = new Date(start - 7 * day);
  const until = new Date(end);
  const current = new Date(start);
  const served = [
    { $match: { status: { $in: done } } },
    {
      $set: {
        served: {
          $ifNull: [
            "$fulfilledAt",
            {
              $arrayElemAt: [
                {
                  $map: {
                    input: {
                      $filter: { input: { $ifNull: ["$history", []] }, as: "e", cond: { $in: ["$$e.status", done] } }
                    },
                    as: "e",
                    in: "$$e.at"
                  }
                },
                0
              ]
            },
            "$updatedAt"
          ]
        }
      }
    }
  ];
  return [
    {
      $match: {
        _trash: null,
        $or: [
          { createdAt: { $gte: current, $lte: until } },
          { fulfilledAt: { $gte: previous, $lte: until } },
          { fulfilledAt: null, updatedAt: { $gte: previous }, status: { $in: done } }
        ]
      }
    },
    {
      $facet: {
        counts: [
          { $match: { createdAt: { $gte: current, $lte: until } } },
          {
            $group: {
              _id: null,
              placed: { $sum: 1 },
              cancelled: { $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] } }
            }
          }
        ],
        peaks: [
          { $match: { createdAt: { $gte: current, $lte: until }, status: { $ne: "cancelled" } } },
          { $group: { _id: { $hour: { date: "$createdAt", timezone: "Asia/Ho_Chi_Minh" } }, orders: { $sum: 1 } } },
          { $sort: { orders: -1, _id: 1 } },
          { $limit: 1 }
        ],
        totals: [
          ...served,
          { $match: { served: { $gte: previous, $lte: until } } },
          {
            $group: {
              _id: { $gte: ["$served", current] },
              amount: { $sum: "$total" },
              missing: { $sum: { $cond: [{ $and: [{ $isNumber: "$total" }, { $gte: ["$total", 0] }] }, 0, 1] } }
            }
          }
        ],
        top: [
          ...served,
          { $match: { served: { $gte: current, $lte: until } } },
          { $unwind: "$items" },
          { $match: { "items.productId": { $ne: null }, "items.quantity": { $gt: 0 } } },
          { $group: { _id: "$items.productId", quantity: { $sum: "$items.quantity" } } },
          { $sort: { quantity: -1, _id: 1 } },
          { $limit: 3 }
        ]
      }
    }
  ];
}
async function menu(digest, now) {
  const stamp = await installation();
  const start = windowStart(7, now);
  const output = {
    available: false,
    from: iso(start),
    until: iso(now),
    placed: null,
    cancelled: null,
    peakHour: null,
    revenueVnd: null,
    previousVnd: null,
    top: []
  };
  if (!stamp) return output;
  const [r] = await require("mongoose")
    .connection.collection("addon_food-order_order")
    .aggregate(menuPipeline(start, now), { maxTimeMS: 1500, allowDiskUse: false })
    .toArray();
  if (!r || (await installation()) !== stamp) return null;
  const value = period => {
    const row = r.totals.find(v => v._id === period);
    return !row ? 0 : row.missing || !Number.isSafeInteger(row.amount) ? null : row.amount;
  };
  return {
    ...output,
    available: true,
    placed: r.counts[0]?.placed || 0,
    cancelled: r.counts[0]?.cancelled || 0,
    peakHour: r.peaks[0]?._id ?? null,
    revenueVnd: value(true),
    previousVnd: value(false),
    top: r.top.map(i => ({ productRef: digest("dish", i._id), quantity: i.quantity }))
  };
}
function install(add, tools, digest) {
  add(
    "deposit_reconciliation",
    ["deposits.read", "wallets.read"],
    "Review up to 100 approved deposits against internal wallet credits only. No balances, customer data or bank confirmation.",
    empty,
    z.strictObject({
      sample: count,
      limited: flag,
      missing: count,
      duplicate: count,
      mismatch: count,
      matched: count,
      bankVerified: z.literal(false)
    }),
    wallet
  );
  add(
    "menu_trends",
    ["addons.manage"],
    "Trusted food addon only. Top product references and quantity, non-cancelled order peak hour in Vietnam, served value across two seven-day periods. Current week includes today.",
    empty,
    z.strictObject({
      available: flag,
      from: time,
      until: time,
      placed: num,
      cancelled: num,
      peakHour: num,
      revenueVnd: num,
      previousVnd: num,
      top: z.array(z.strictObject({ productRef: z.string().regex(/^[a-f0-9]{16}$/), quantity: count })).max(3)
    }),
    async (u, a, now) => menu(digest, now)
  );
  tools.deposit_reconciliation.adminOnly = true;
  tools.menu_trends.adminOnly = true;
}
module.exports = { install, reconcile, menuPipeline };
