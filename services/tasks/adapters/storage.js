"use strict";
module.exports = require("./unavailable").createAdapter("storage", [
  "storage.copy",
  "storage.migrate",
  "storage.verify",
  "storage.rollback",
  "studio.asset.trash",
  "studio.asset.recover",
  "studio.asset.purge",
  "studio.asset.retention",
  "trash.retention",
  "trash.batch.recover",
  "trash.batch.purge"
]);
