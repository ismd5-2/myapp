const router = require("express").Router();
const center = require("../services/configCenter");
const recent = require("../middleware/recentAuth");
router.get("/catalog", (req, res) => res.apiSuccess(center.catalog(req)));
router.get("/items", async (req, res) => res.apiSuccess(await center.list(req, req.query)));
router.get("/history", async (req, res) => res.apiSuccess(await center.history(req, req.query)));
router.get("/export", async (req, res) => res.apiSuccess(await center.exportBundle(req)));
router.post("/preview", recent, async (req, res) => res.apiSuccess(await center.preview(req, req.body)));
router.post("/plans/:id/apply", recent, async (req, res) =>
  res.apiSuccess(await center.apply(req, req.params.id, req.body))
);
router.get("/history/:id", async (req, res) => res.apiSuccess(await center.inspectHistory(req, req.params.id)));
router.post("/history/:id/preview", recent, async (req, res) =>
  res.apiSuccess(await center.restorePreview(req, req.params.id))
);
module.exports = router;
