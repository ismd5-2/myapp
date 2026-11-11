const express = require("express");
const center = require("../services/incidentCenter");
const recentAuth = require("../middleware/recentAuth");
const router = express.Router();
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/policies", async (req, res) => res.apiSuccess(await center.policies()));
router.patch("/policies", recentAuth, async (req, res) =>
  res.apiSuccess(await center.updatePolicies(req, req.body || {}))
);
router.get("/statistics", async (req, res) => res.apiSuccess(await center.stats(req)));
router.get("/:id", async (req, res) => res.apiSuccess(await center.detail(req, req.params.id, req.query)));
router.post("/:id/diagnose", async (req, res) => res.apiSuccess(await center.diagnose(req, req.params.id)));
router.post("/:id/preview", recentAuth, async (req, res) =>
  res.apiSuccess(await center.preview(req, req.params.id, req.body?.runbook))
);
router.post("/:id/execute", recentAuth, async (req, res) =>
  res.apiSuccess(await center.execute(req, req.params.id, req.body?.attempt), 202)
);
module.exports = router;
