"use strict";
module.exports = require("./unavailable").createAdapter("backup-offsite", [
  "backup.offsite.import",
  "backup.offsite.verify",
  "backup.provider.check"
]);
