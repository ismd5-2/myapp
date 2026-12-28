"use strict";
// Called only after the existing inbound webhook verifies the timestamp, signature and owner.
const { Bot } = require("../../models/TelegramBot");
const Product = require("../../models/CommerceProduct");
const { z, ref, hash, validation } = require("../zaloBot/common");
const { check, parse } = validation("telegram");
const update = z.strictObject({
  type: z.literal("telegram.stock.v1"),
  bot: ref,
  sku: z.string().min(1).max(60),
  units: z.number().int().min(0).max(1000000),
  revision: z.number().int().nonnegative(),
  asOf: z.number().int().positive()
});
async function receive(item, body) {
  const data = parse(update, body.data);
  const owner = item.inboundOwner;
  const endpoint = String(item._id);
  const now = Date.now();
  check(!item.pausedUntil && data.asOf <= now + 15000 && data.asOf >= now - 300000, "stale");
  check(
    await Bot.exists({
      _id: data.bot,
      purpose: "storefront",
      owner,
      active: true,
      verified: true,
      "store.paused": false,
      "store.live.stock": true,
      "store.live.source": endpoint,
      "store.live.offers.sku": data.sku
    }),
    "unavailable",
    403
  );
  const p = await Product.findOne({ active: true, sku: data.sku, _trash: { $exists: false } }).lean();
  check(p && p.stockSource === endpoint && p.stockBot === data.bot, "unavailable", 403);
  const receipt = hash(endpoint, body.id, data);
  if (receipt === p.stockReceipt) return { accepted: true, replayed: true };
  check(data.revision === (p.stockRevision || 0) && (!p.stockAt || data.asOf > p.stockAt.getTime()), "stale");
  check(data.units >= (p.holds || []).filter(h => h.until > now).length, "invalid", 400);
  const result = await Product.updateOne(
    { _id: p._id, stockSource: endpoint, stockRevision: data.revision, revision: p.revision },
    {
      $set: {
        availableUnits: data.units,
        stockAt: new Date(data.asOf),
        stockUntil: new Date(data.asOf + 15 * 60000),
        stockReceipt: receipt
      },
      $inc: { revision: 1, stockRevision: 1 }
    }
  );
  check(result.modifiedCount, "stale");
  return { accepted: true, revision: data.revision + 1 };
}
module.exports = { receive, update };
