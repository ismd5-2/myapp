"use strict";
module.exports = require("./unavailable").createAdapter("email", [
  "email.batch.send",
  "email.outbox.process",
  "email.outbox.retry",
  "smtp.health.check",
  "push.batch.send",
  "webhook.delivery",
  "webhook.retry",
  "event.delivery.process"
]);
