"use strict";
const router = require("express").Router();
const rateLimit = require("../middleware/rateLimit");
const webhooks = require("../services/webhooks");
router.post(
  "/:id",
  rateLimit({ scope: "webhook-incoming", windowMs: 60000, max: 30, exemptAdmin: false }),
  async (req, res) => {
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await webhooks.receive(req), 202);
  }
);
module.exports = router;
