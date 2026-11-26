"use strict";
module.exports = require("./unavailable").createAdapter("repair", [
  "incident.diagnose",
  "incident.repair.auto",
  "repair.run",
  "repair.remote",
  "module.recovery",
  "automation.rule.run",
  "security.key.rotation",
  "credential.check",
  "security.cloudflare.sync",
  "incident.batch",
  "repair.verify"
]);
