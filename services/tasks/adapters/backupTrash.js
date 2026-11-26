"use strict";
module.exports = require("./unavailable").createAdapter("backup-trash", [
  "backup.local.trash",
  "backup.local.recover",
  "backup.local.purge",
  "backup.r2.trash",
  "backup.r2.recover",
  "backup.r2.purge"
]);
