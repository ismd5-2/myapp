"use strict";
module.exports = require("./unavailable").createAdapter("vps-fleet", [
  "vps.connection.check",
  "vps.provision",
  "vps.source.sync",
  "fleet.node.update",
  "fleet.node.drain",
  "fleet.node.join",
  "fleet.node.health",
  "nginx.config.sync",
  "nginx.reload"
]);
