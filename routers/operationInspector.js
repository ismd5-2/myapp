const router = require("express").Router(),
  service = require("../services/operationInspector");
router.use(
  require("../middleware/auth"),
  require("../middleware/admin"),
  require("../middleware/rateLimit")({ windowMs: 60000, max: 120, scope: "operation-inspector" }),
  (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  }
);
router.get("/changes", async (req, res) =>
  res.apiSuccess(await require("../services/changeTimeline").snapshot(req, req.query))
);
router.get("/search", async (req, res) => res.apiSuccess(await service.search(req, req.query)));
router.get("/:type/:id/related", async (req, res) =>
  res.apiSuccess(await service.related(req, req.params.type, req.params.id, req.query))
);
router.get("/:type/:id", async (req, res) => res.apiSuccess(await service.detail(req, req.params.type, req.params.id)));
module.exports = router;
