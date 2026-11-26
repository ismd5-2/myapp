"use strict";
module.exports = require("./unavailable").createAdapter("updates", [
  "update.deploy.manual",
  "update.deploy.auto",
  "update.rollback",
  "update.deploy.rollback",
  "update.stage",
  "update.check",
  "update.release.verify",
  "update.migration.check"
]);
