const router = require("express").Router();
const nodes = require("../services/managementNodes");
const rules = require("../services/automationRules");
router.use(require("../middleware/auth"), require("../middleware/admin"), (req, res, next) => {
  if (!require("../services/adminPermissions").can(req.user, "modules.read"))
    throw new (require("../services/appError"))(403, "errors.forbidden");
  res.set("Cache-Control", "private, no-store");
  next();
});
router.get("/nodes", async (req, res) => res.apiSuccess(await nodes.list(req.query)));
router.get("/nodes/:id", async (req, res) => res.apiSuccess(await nodes.detail(req.params.id)));
router.get("/rules", async (req, res) => res.apiSuccess(await rules.list(req, req.query)));
router.post("/rules/dry-run", async (req, res) => res.apiSuccess(await rules.dryRun(req, req.body || {})));
router.post("/rules/scope", async (req, res) => res.apiSuccess(await rules.previewScope(req, req.body || {})));
router.put("/rules", require("../middleware/recentAuth"), async (req, res) =>
  res.apiSuccess(await rules.save(req, req.body || {}))
);
router.get("/runs", async (req, res) => res.apiSuccess(await rules.history(req, req.query)));
module.exports = router;
