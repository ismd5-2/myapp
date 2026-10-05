const express = require("express");
const { credentials } = require("../services");
const rateLimit = require("../middleware/rateLimit");
const router = express.Router();
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/", async (req, res) => res.apiSuccess(await credentials.list(req, req.query)));
router.patch("/:id", async (req, res) => res.apiSuccess(await credentials.update(req, req.params.id, req.body)));
router.post("/:id/protect", async (req, res) =>
  res.apiSuccess(await credentials.protect(req, req.params.id, req.body))
);
router.post(
  "/:id/validate",
  rateLimit({
    windowMs: 60000,
    max: 3,
    scope: "credential-validation",
    keyBy: req => String(req.user._id) + ":" + req.params.id
  }),
  async (req, res) => res.apiSuccess(await credentials.validate(req, req.params.id, req.body))
);
module.exports = router;
