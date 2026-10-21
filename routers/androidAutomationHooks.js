"use strict";
const router = require("express").Router();
const rateLimit = require("../middleware/rateLimit");
const triggers = require("../services/androidAutomationTriggerManager");
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.post("/:id", rateLimit({ windowMs: 60000, max: 30, scope: "android-trigger-webhook" }), async (req, res) =>
  res.apiSuccess(await triggers.webhook(req, req.params.id))
);
module.exports = router;
