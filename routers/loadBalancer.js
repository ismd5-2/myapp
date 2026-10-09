const express = require("express");
const service = require("../services").loadBalancer;
const recentAuth = require("../middleware/recentAuth");
const rateLimit = require("../middleware/rateLimit");
const router = express.Router();
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/", async (req, res) => res.apiSuccess(await service.list(req)));
router.put("/configuration", recentAuth, async (req, res) => res.apiSuccess(await service.save(req, req.body)));
router.post(
  "/actions",
  recentAuth,
  rateLimit({
    windowMs: 60000,
    max: 10,
    scope: "loadbalancer-actions",
    keyBy: req => String(req.user._id)
  }),
  async (req, res) => res.apiSuccess(await service.act(req, req.body), 202)
);
module.exports = router;
