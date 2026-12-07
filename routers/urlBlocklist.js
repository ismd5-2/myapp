const express = require("express");
const recentAuth = require("../middleware/recentAuth");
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

router.get("/", async (_req, res) => res.apiSuccess(await policy.dashboard()));
// Read-only simulation uses the same CSRF-protected request flow as other Admin forms.
router.post("/preview", grant("security.read"), async (req, res) =>
  res.apiSuccess(await policy.preview(req.body || {}))
);
router.get("/edge/nginx-targets", async (req, res) => res.apiSuccess(await policy.nginxTargets(req)));
router.get("/edge", async (req, res) => res.apiSuccess(await policy.edgePreview(req.query)));
router.post("/edge/inspect", grant("security.read"), async (req, res) =>
  res.apiSuccess(await policy.inspectEdge(req.body?.host))
);
router.post("/edge/check", async (req, res) => res.apiSuccess(await policy.syncDelivery(req, false)));
router.post("/edge/apply", recentAuth, async (req, res) => res.apiSuccess(await policy.syncDelivery(req, true)));
router.put("/automation", recentAuth, async (req, res) => res.apiSuccess(await policy.configureAutomation(req)));
router.post("/rules", recentAuth, async (req, res) => res.apiSuccess(await policy.publish(req, "create")));
router.put("/rules/:id", recentAuth, async (req, res) =>
  res.apiSuccess(await policy.publish(req, "edit", req.params.id))
);
router.delete("/rules/:id", recentAuth, async (req, res) =>
  res.apiSuccess(await policy.publish(req, "remove", req.params.id))
);
router.post("/restore", recentAuth, async (req, res) => res.apiSuccess(await policy.publish(req, "restore")));
router.post("/retry", recentAuth, async (req, res) => res.apiSuccess(await policy.retry(req)));

module.exports = router;
