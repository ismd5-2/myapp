"use strict";
module.exports = require("./unavailable").createAdapter("github-actions", [
  "github.workflow.run",
  "github.app.check",
  "github.webhook.delivery"
]);
