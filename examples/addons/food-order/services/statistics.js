/** Private restaurant reports use Vietnam calendar days and immutable order snapshots. */
const DAY = 86400000,
  OFFSET = 7 * 3600000;
function range(days, now = new Date()) {
  const today = Math.floor((now.getTime() + OFFSET) / DAY) * DAY - OFFSET;
  return { start: new Date(today - (days - 1) * DAY), end: now, today: new Date(today) };
}
const calendar = date => new Date(date.getTime() + OFFSET).toISOString().slice(0, 10);
const legacyCustomer = {
  $let: {
    vars: {
      digits: {
        $reduce: {
          input: { $regexFindAll: { input: { $ifNull: ["$customer.phone", ""] }, regex: /[0-9]/ } },
          initialValue: "",
          in: { $concat: ["$$value", "$$this.match"] }
        }
      }
    },
    in: {
      $cond: [
        { $eq: ["$$digits", ""] },
        { $concat: ["o:", "$_id"] },
        {
          $concat: [
            "p:",
            {
              $switch: {
                branches: [
                  {
                    case: { $eq: [{ $substrCP: ["$$digits", 0, 4] }, "0084"] },
                    then: {
                      $concat: ["0", { $substrCP: ["$$digits", 4, { $subtract: [{ $strLenCP: "$$digits" }, 4] }] }]
                    }
                  },
                  {
                    case: {
                      $and: [
                        { $eq: [{ $substrCP: ["$$digits", 0, 2] }, "84"] },
                        { $gte: [{ $strLenCP: "$$digits" }, 10] }
                      ]
                    },
                    then: {
                      $concat: ["0", { $substrCP: ["$$digits", 2, { $subtract: [{ $strLenCP: "$$digits" }, 2] }] }]
                    }
                  }
                ],
                default: "$$digits"
              }
            }
          ]
        }
      ]
    }
  }
};
const fulfilledDate = {
  $ifNull: [
    "$fulfilledAt",
    {
      $let: {
        vars: {
          events: {
            $filter: {
              input: { $ifNull: ["$history", []] },
              as: "event",
              cond: { $in: ["$$event.status", ["delivered", "completed"]] }
            }
          }
        },
        in: { $ifNull: [{ $arrayElemAt: ["$$events.at", 0] }, "$updatedAt"] }
      }
    }
  ]
};
module.exports =
  ({ Order, AppError }) =>
  async (query = {}) => {
    const period = query.period ?? "1";
    if (typeof period !== "string" || !["1", "7", "30"].includes(period))
      throw new AppError(400, "Chọn hôm nay, 7 ngày hoặc 30 ngày.");
    const days = Number(period),
      { start, end } = range(days),
      dates = { $gte: start, $lte: end };
    const [placed, sold] = await Promise.all([
      Order.aggregate([
        { $match: { createdAt: dates } },
        {
          $facet: {
            counts: [
              {
                $group: {
                  _id: null,
                  orders: { $sum: 1 },
                  cancelled: { $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] } },
                  orderValue: { $sum: { $cond: [{ $ne: ["$status", "cancelled"] }, "$total", 0] } }
                }
              }
            ],
            customers: [{ $group: { _id: { $ifNull: ["$customerKey", legacyCustomer] } } }, { $count: "count" }]
          }
        }
      ]).option({ maxTimeMS: 10000 }),
      Order.aggregate([
        { $match: { status: { $in: ["delivered", "completed"] } } },
        { $set: { fulfilledDate } },
        { $match: { fulfilledDate: dates } },
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  fulfilledOrders: { $sum: 1 },
                  revenue: { $sum: "$total" },
                  dishRevenue: { $sum: "$subtotal" },
                  deliveryFees: { $sum: "$deliveryFee" },
                  discounts: { $sum: { $ifNull: ["$discount", 0] } }
                }
              }
            ],
            daily: [
              {
                $group: {
                  _id: { $dateToString: { date: "$fulfilledDate", format: "%Y-%m-%d", timezone: "Asia/Ho_Chi_Minh" } },
                  revenue: { $sum: "$total" },
                  orders: { $sum: 1 }
                }
              },
              { $sort: { _id: 1 } }
            ],
            topProducts: [
              { $sort: { fulfilledDate: -1, _id: -1 } },
              { $unwind: "$items" },
              {
                $group: {
                  _id: "$items.productId",
                  name: { $first: "$items.name" },
                  quantity: { $sum: "$items.quantity" },
                  revenue: { $sum: "$items.total" },
                  orders: { $addToSet: "$_id" }
                }
              },
              { $sort: { quantity: -1, revenue: -1, _id: 1 } },
              { $limit: 10 },
              {
                $project: { _id: 0, productId: "$_id", name: 1, quantity: 1, revenue: 1, orders: { $size: "$orders" } }
              }
            ]
          }
        }
      ]).option({ maxTimeMS: 10000 })
    ]);
    const counts = placed[0]?.counts[0] || {},
      totals = sold[0]?.totals[0] || {};
    const daily = Array.from({ length: days }, (_, index) => {
      const date = calendar(new Date(start.getTime() + index * DAY)),
        value = sold[0]?.daily.find(row => row._id === date);
      return { date, revenue: value?.revenue || 0, orders: value?.orders || 0 };
    });
    return {
      period: days,
      timezone: "Asia/Ho_Chi_Minh",
      from: calendar(start),
      to: calendar(end),
      customers: placed[0]?.customers[0]?.count || 0,
      orders: counts.orders || 0,
      cancelled: counts.cancelled || 0,
      orderValue: counts.orderValue || 0,
      fulfilledOrders: totals.fulfilledOrders || 0,
      revenue: totals.revenue || 0,
      dishRevenue: totals.dishRevenue || 0,
      deliveryFees: totals.deliveryFees || 0,
      discounts: totals.discounts || 0,
      topProducts: sold[0]?.topProducts || [],
      daily
    };
  };
module.exports.range = range;
