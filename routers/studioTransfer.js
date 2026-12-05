"use strict";
const router = require("express").Router();
const transfer = require("../services/studioTransfer");

router.use(require("../middleware/auth"), require("../middleware/admin"));
router.post(
  "/start",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 12, scope: "studio-transfer-start" }),
  async (req, res) => res.apiSuccess(await transfer.start(req), 201)
);
router.post(
  "/chunk",
  require("../middleware/rateLimit")({ windowMs: 60000, max: 200, scope: "studio-transfer-chunks" }),
  async (req, res) => {
    await transfer.append(req);
    return res.apiSuccess(null);
  }
);
router.post("/cancel", async (req, res) => {
  await transfer.cancel(req);
  return res.apiSuccess(null);
});

module.exports = router;
