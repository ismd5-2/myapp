const express = require("express");
const center = require("../services/incidentCenter");
const workspace = require("../services/incidentWorkspace");
const assignment = require("../services/incidentAssignment");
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
router.post("/grouping/preview", async (req, res) => res.apiSuccess(await workspace.propose(req, req.body)));
router.post("/grouping/approve", recentAuth, async (req, res) =>
  res.apiSuccess(await workspace.approve(req, req.body))
);
router.put("/grouping/:key/mute", recentAuth, async (req, res) =>
  res.apiSuccess(await workspace.muteGroup(req, req.params.key, req.body))
);
router.delete("/grouping/:key", recentAuth, async (req, res) =>
  res.apiSuccess(await workspace.split(req, req.params.key))
);
router.post("/bulk/preview", async (req, res) => res.apiSuccess(await workspace.previewBatch(req, req.body)));
router.post("/bulk/:id/apply", recentAuth, async (req, res) =>
  res.apiSuccess(await workspace.applyBatch(req, req.params.id, req.body || {}))
);
router.get("/assignees", async (req, res) => res.apiSuccess(await assignment.candidates(req, req.query.q)));
router.put("/:id/assignment", recentAuth, async (req, res) =>
  res.apiSuccess(await assignment.save(req, req.params.id, req.body))
);
router.get("/:id/evidence", async (req, res) =>
  res.apiSuccess(await require("../services/incidentEvidence").list(req.user, req.params.id, req.query))
);
router.put("/:id/evidence", recentAuth, async (req, res) =>
  res.apiSuccess(await require("../services/incidentEvidence").save(req, req.params.id, req.body))
);
router.get("/:id", async (req, res) => res.apiSuccess(await center.detail(req, req.params.id, req.query)));
router.post("/:id/diagnose", async (req, res) => res.apiSuccess(await center.diagnose(req, req.params.id)));
router.post("/:id/preview", recentAuth, async (req, res) =>
  res.apiSuccess(await center.preview(req, req.params.id, req.body?.runbook))
);
router.post("/:id/execute", recentAuth, async (req, res) =>
  res.apiSuccess(await center.execute(req, req.params.id, req.body?.attempt), 202)
);
module.exports = router;
