const router = require("express").Router(),
  s = require("../services/repairDispatch");
router.use(require("../middleware/auth"), require("../middleware/admin"), (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
router.get("/targets", async (req, res) => res.apiSuccess(await s.targets(req)));
router.get("/:id", async (req, res) => res.apiSuccess(await s.detail(req, req.params.id)));
router.post(
  "/",
  (req, res, next) => (req.body?.action === "catalog" ? next() : require("../middleware/recentAuth")(req, res, next)),
  async (req, res) => res.apiSuccess(await s.enqueue(req, req.body || {}), 202)
);
module.exports = router;
