const express = require("express");
const live = require("../services/systemCiLive");
const rateLimit = require("../middleware/rateLimit");
const router = express.Router();
// No cookie/session trust: every packet requires a signed, release-bound GitHub OIDC token.
router.post("/", rateLimit({ windowMs: 60000, max: 40, scope: "ci-progress" }), async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await live.receive(req));
});
const limitNotices = rateLimit({ windowMs: 60000, max: 20, scope: "deploy-notice" });
router.post("/deployment/:action", limitNotices, async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await live.deployment(req));
});
module.exports = router;
