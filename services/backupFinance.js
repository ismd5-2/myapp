"use strict";

// These collections share the same ledger and must be restored at one boundary.
function coupled(name) {
  return /^(wallets|wallettransactions|walletdeposits|commerceorders|commerceentitlements|commerceproducts|commercecarts|affiliatecommissions|affiliateaccounts|affiliatereferrals|useraddons)$/i.test(
    name
  );
}

async function verify(db, check = () => {}) {
  const equal = (left, right) => ({ $eq: [left, right] });
  const join = (from, localField, foreignField, as) => ({ $lookup: { from, localField, foreignField, as } });
  async function rejectMismatch(collection, pipeline) {
    check();
    const rows = await db
      .collection(collection)
      .aggregate([...pipeline, { $limit: 1 }, { $project: { _id: 1 } }], { allowDiskUse: true })
      .toArray();
    if (rows.length) throw new Error("backup_finance_mismatch:" + collection);
  }
  // Count and compare both sides so that missing wallets, gaps and stale
  // balances fail even when each individual file has a valid checksum.
  await rejectMismatch("wallettransactions", [
    { $sort: { user: 1, sequence: -1 } },
    {
      $group: {
        _id: "$user",
        last: { $first: "$sequence" },
        balance: { $first: "$balanceAfter" },
        entries: { $sum: 1 }
      }
    },
    join("wallets", "_id", "user", "wallet"),
    {
      $match: {
        $expr: {
          $not: [
            {
              $and: [
                equal({ $size: "$wallet" }, 1),
                equal("$entries", "$last"),
                equal("$last", { $first: "$wallet.revision" }),
                equal("$balance", { $first: "$wallet.balance" })
              ]
            }
          ]
        }
      }
    }
  ]);
  await rejectMismatch("wallets", [
    {
      $lookup: {
        from: "wallettransactions",
        localField: "user",
        foreignField: "user",
        pipeline: [{ $limit: 1 }, { $project: { _id: 1 } }],
        as: "entry"
      }
    },
    { $match: { "entry.0": { $exists: false }, $or: [{ revision: { $ne: 0 } }, { balance: { $ne: 0 } }] } }
  ]);
  const posting = (field, source, type, user = "$user", amount = "$total") => ({
    $and: [
      equal({ $size: "$" + field }, 1),
      ...Object.entries({ source, type, user, sourceId: "$_id", amount }).map(([key, value]) =>
        equal({ $first: "$" + field + "." + key }, value)
      )
    ]
  });
  await rejectMismatch("walletdeposits", [
    { $match: { status: "approved" } },
    join("wallettransactions", "transaction", "_id", "credit"),
    { $match: { $expr: { $not: [posting("credit", "deposit", "credit", "$user", "$amount")] } } }
  ]);
  for (const [field, amount, source, type] of [
    ["payment", "paidAmount", "affiliate_payment", "credit"],
    ["reversal", "recovered", "affiliate_reversal", "debit"]
  ]) {
    await rejectMismatch("affiliatecommissions", [
      { $match: { [amount]: { $gt: 0 } } },
      join("wallettransactions", field, "_id", "entry"),
      { $match: { $expr: { $not: [posting("entry", source, type, "$referrer", "$" + amount)] } } }
    ]);
  }
  await rejectMismatch("commerceorders", [
    join("wallettransactions", "payment", "_id", "paid"),
    join("wallettransactions", "refund", "_id", "refunded"),
    join("commerceentitlements", "_id", "order", "rights"),
    {
      $match: {
        $expr: {
          $not: [
            {
              $and: [
                posting("paid", "order_payment", "debit"),
                {
                  $cond: [
                    equal("$status", "refunded"),
                    posting("refunded", "order_refund", "credit"),
                    equal({ $size: "$refunded" }, 0)
                  ]
                },
                equal({ $size: "$rights" }, { $size: "$items" }),
                {
                  $allElementsTrue: [
                    {
                      $map: {
                        input: "$rights",
                        as: "right",
                        in: {
                          $and: [
                            equal("$$right.user", "$user"),
                            equal("$$right.status", { $cond: [equal("$status", "refunded"), "revoked", "active"] }),
                            { $in: [{ $toString: "$$right.product" }, "$items.productId"] }
                          ]
                        }
                      }
                    }
                  ]
                }
              ]
            }
          ]
        }
      }
    }
  ]);
  await rejectMismatch("commerceentitlements", [
    join("commerceorders", "order", "_id", "orders"),
    { $match: { "orders.0": { $exists: false } } }
  ]);
  await rejectMismatch("wallettransactions", [
    { $match: { source: { $in: ["order_payment", "order_refund"] } } },
    join("commerceorders", "sourceId", "_id", "orders"),
    {
      $match: {
        $expr: {
          $not: [{ $in: ["$_id", { $cond: [equal("$source", "order_payment"), "$orders.payment", "$orders.refund"] }] }]
        }
      }
    }
  ]);
  check();
}
module.exports = { coupled, verify };
