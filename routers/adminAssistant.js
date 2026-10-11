const express = require("express");
const service = require("../services/adminAssistant");
const recentAuth = require("../middleware/recentAuth");
const rateLimit = require("../middleware/rateLimit");
const actions = require("../services/adminAssistantActions");
const development = require("../services/adminAssistantDevelopment");
const repair = require("../services/adminAssistantRepair");
const router = express.Router();
// Parent coreAdmin supplies auth and permission engine; retain a strict admin role gate.
router.use((req, res, next) => {
  service.assertAdmin(req);
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/settings", async (req, res) => res.apiSuccess(await service.settings(req)));
router.put("/settings", recentAuth, async (req, res) => res.apiSuccess(await service.saveSettings(req, req.body)));
router.get("/snapshot", async (req, res) => res.apiSuccess(await service.snapshot(req)));
router.get("/conversations", async (req, res) => res.apiSuccess(await service.history(req)));
router.get("/conversations/:id", async (req, res) => res.apiSuccess(await service.conversation(req, req.params.id)));
router.post(
  "/chat",
  rateLimit({ windowMs: 60000, max: 5, scope: "admin-ai-chat", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await service.chat(req, req.body))
);
router.get("/actions", async (req, res) => res.apiSuccess(await actions.history(req)));
router.post(
  "/actions/preview",
  rateLimit({ windowMs: 60000, max: 10, scope: "admin-ai-preview", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await actions.prepare(req, req.body))
);
router.post(
  "/actions/:id/execute",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 5, scope: "admin-ai-execute", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await actions.execute(req, req.params.id, req.body))
);
router.get("/briefs", async (req, res) => res.apiSuccess(await development.history(req)));
router.get("/briefs/:id", async (req, res) => res.apiSuccess(await development.find(req, req.params.id)));
router.post(
  "/briefs",
  rateLimit({ windowMs: 60000, max: 10, scope: "admin-ai-brief", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await development.create(req, req.body))
);

router.post(
  "/briefs/:id/progress",
  rateLimit({ windowMs: 60000, max: 20, scope: "admin-ai-progress", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await development.recordProgress(req, req.params.id, req.body))
);
router.get("/briefs/:id/patches", async (req, res) => res.apiSuccess(await repair.history(req, req.params.id)));
router.post(
  "/briefs/:id/patches",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 2, scope: "admin-ai-patch", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await repair.generate(req, req.params.id, req.body))
);
router.get("/patches/:id", async (req, res) => res.apiSuccess(await repair.status(req, req.params.id)));
router.post(
  "/patches/:id/apply",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 2, scope: "admin-ai-patch-apply", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await repair.apply(req, req.params.id, req.body))
);
module.exports = router;
