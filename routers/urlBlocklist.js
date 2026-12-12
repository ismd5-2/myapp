const express = require("express");
const { requireAction } = require("../middleware/adminAction");
const permissions = require("../services/adminPermissions");
const AppError = require("../services/appError");
const policy = require("../services/urlBlocklist");

const router = express.Router();

function grant(name) {
  return (req, _res, next) => {
    if (!permissions.can(req.user, name)) throw new AppError(403, "errors.forbidden");
    next();
  };
}

router.get("/", async (req, res) =>
  res.apiSuccess(await policy.dashboard({ includeItems: req.query.includeItems !== "0" }))
);
router.get("/stats", grant("security.read"), async (req, res) => res.apiSuccess(await policy.stats(req.query)));
router.get("/history/retention-preview", grant("security.read"), async (_req, res) =>
  res.apiSuccess(await policy.retentionPreview())
);
router.post("/history/retention", grant("security.write"), requireAction, async (req, res) =>
  res.apiSuccess(await policy.applyRetention(req))
);
router.get("/history/:revision/diff", grant("security.read"), async (req, res) =>
  res.apiSuccess(await policy.revisionDiff(req.params.revision))
);
router.put("/history/:revision/pin", grant("security.write"), requireAction, async (req, res) =>
  res.apiSuccess(await policy.pinSnapshot(req, req.params.revision))
);
router.get("/suggestions", grant("security.read"), async (req, res) =>
  res.apiSuccess(await policy.suggestions(req.query))
);
router.post("/suggestions/preview", grant("security.read"), async (req, res) =>
  res.apiSuccess(await policy.previewSuggestion(req.body || {}))
);
router.post("/suggestions/apply", grant("security.write"), requireAction, async (req, res) =>
  res.apiSuccess(await policy.applySuggestion(req))
);
router.get("/rules", grant("security.read"), async (req, res) => res.apiSuccess(await policy.listRules(req.query)));
router.get("/rules/:id/evidence", grant("security.read"), async (req, res) =>
  res.apiSuccess(await policy.ruleEdgeEvidence(req.params.id, req.query.revision))
);
router.get("/signals/review", grant("security.read"), async (_req, res) =>
  res.apiSuccess(await policy.listSignalReviews())
);
router.post("/signals/:id/review", grant("security.write"), requireAction, async (req, res) =>
  res.apiSuccess(await policy.reviewSignal(req, req.params.id))
);
// Read-only simulation uses the same CSRF-protected request flow as other Admin forms.
router.post("/preview", grant("security.read"), async (req, res) =>
  res.apiSuccess(await policy.preview(req.body || {}))
);
router.get("/edge/nginx-targets", async (req, res) => res.apiSuccess(await policy.nginxTargets(req)));
router.get("/edge", async (req, res) => res.apiSuccess(await policy.edgePreview(req.query)));
router.post("/edge/inspect", grant("security.read"), async (req, res) =>
  res.apiSuccess(await policy.inspectEdge(req.body?.host))
);
router.post("/edge/check", requireAction, async (req, res) => res.apiSuccess(await policy.syncDelivery(req, false)));
router.post("/edge/apply", requireAction, async (req, res) => res.apiSuccess(await policy.syncDelivery(req, true)));
router.put("/automation", requireAction, async (req, res) => res.apiSuccess(await policy.configureAutomation(req)));
router.post("/bulk/preview", grant("security.write"), async (req, res) =>
  res.apiSuccess(await policy.batch(req, false))
);
router.post("/bulk", grant("security.write"), requireAction, async (req, res) =>
  res.apiSuccess(await policy.batch(req, true))
);
router.get("/export", grant("security.read"), async (req, res) => res.apiSuccess(await policy.exportRules(req.query)));
router.post("/import/preview", grant("security.write"), async (req, res) =>
  res.apiSuccess(await policy.importRules(req, false))
);
router.post("/import", grant("security.write"), requireAction, async (req, res) =>
  res.apiSuccess(await policy.importRules(req, true))
);
router.put("/capacity", requireAction, async (req, res) => res.apiSuccess(await policy.updateCapacity(req)));
router.post("/whitelist/preview", grant("security.read"), async (req, res) =>
  res.apiSuccess(await policy.previewWhitelist(req.body || {}))
);
router.post("/whitelist", requireAction, async (req, res) => res.apiSuccess(await policy.updateWhitelist(req)));
router.put("/whitelist/:id", requireAction, async (req, res) =>
  res.apiSuccess(await policy.updateWhitelist(req, req.params.id))
);
router.delete("/whitelist/:id", requireAction, async (req, res) =>
  res.apiSuccess(await policy.updateWhitelist(req, req.params.id, true))
);
router.post("/rules", requireAction, async (req, res) => res.apiSuccess(await policy.publish(req, "create")));
router.put("/rules/:id", requireAction, async (req, res) =>
  res.apiSuccess(await policy.publish(req, "edit", req.params.id))
);
router.delete("/rules/:id", requireAction, async (req, res) =>
  res.apiSuccess(await policy.publish(req, "remove", req.params.id))
);
router.post("/restore", requireAction, async (req, res) => res.apiSuccess(await policy.publish(req, "restore")));
router.post("/retry", requireAction, async (req, res) => res.apiSuccess(await policy.retry(req)));

module.exports = router;
