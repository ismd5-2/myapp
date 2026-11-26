"use strict";
module.exports = require("./unavailable").createAdapter("database", [
  "database.import",
  "database.export",
  "database.restore",
  "database.collection.clear",
  "database.collection.backup",
  "database.migration",
  "database.migration.rollback",
  "database.health.check",
  "database.performance",
  "database.documents.batch"
]);
