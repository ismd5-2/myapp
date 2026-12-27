"use strict";
const fs = require("node:fs/promises");
const AddonData = require("../../models/AddonData");
const AppError = require("../appError");

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_RECORDS = 1000;

// Preserve the v2 JSON format. Reserve space for the closing fields before
// reading any owner data, and never materialize the whole snapshot in memory.
async function writeSnapshot(file, doc, archive, assertLease) {
  const header = JSON.stringify({ format: 2, createdAt: new Date(), addon: doc.toObject() }).slice(0, -1) + ',"data":[';
  const footer = '],"archive":' + JSON.stringify(archive) + "}";
  let bytes = Buffer.byteLength(header) + Buffer.byteLength(footer);
  if (bytes > MAX_BYTES) throw new AppError(409, "addons.backup_too_large");
  const output = await fs.open(file, "wx", 0o600);
  try {
    await output.writeFile(header);
    const cursor = AddonData.find({ addon: doc._id })
      .limit(MAX_RECORDS + 1)
      .lean()
      .cursor({ batchSize: 2 });
    let count = 0;
    try {
      for await (const row of cursor) {
        assertLease();
        if (count >= MAX_RECORDS) throw new AppError(409, "addons.backup_too_large");
        const part = (count ? "," : "") + JSON.stringify(row);
        bytes += Buffer.byteLength(part);
        if (bytes > MAX_BYTES) throw new AppError(409, "addons.backup_too_large");
        await output.writeFile(part);
        count++;
      }
    } finally {
      await cursor.close();
    }
    await output.writeFile(footer);
  } finally {
    await output.close();
  }
}
module.exports = writeSnapshot;
