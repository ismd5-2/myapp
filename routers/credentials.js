const express = require("express");
const { credentials } = require("../services");
const rateLimit = require("../middleware/rateLimit");
const router = express.Router();
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
const rotation = require("../services/keyRotation");
const recent = require("../middleware/recentAuth");
router.get("/keyring", async (req, res) => res.apiSuccess(await rotation.overview(req)));
router.get("/keyring/runs", async (req, res) => res.apiSuccess(await rotation.list(req, req.query)));
router.post("/keyring/preview", recent, async (req, res) => res.apiSuccess(await rotation.preview(req)));
router.post("/keyring/:id/execute", recent, async (req, res) =>
  res.apiSuccess(await rotation.execute(req, req.params.id, req.body))
);
router.post("/keyring/:id/cancel", recent, async (req, res) =>
  res.apiSuccess(await rotation.cancel(req, req.params.id))
);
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
