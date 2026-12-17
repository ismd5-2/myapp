const express = require("express");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const inventory = require("../services/dockerInventory");
const observe = require("../services/dockerObserve");
const operations = require("../services/dockerOperations");
const builds = require("../services/dockerBuild");
const recentAuth = require("../middleware/recentAuth");
const rateLimit = require("../middleware/rateLimit");

const router = express.Router();
router.use(auth, admin);
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get(
  "/resources",
  rateLimit({ windowMs: 60000, max: 4, scope: "docker-resources", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await require("../services/dockerResources").read(req))
);
router.get("/fleet", async (req, res) => res.apiSuccess(await require("../services/dockerFleetView").list(req)));
router.get("/inventory", async (req, res) => res.apiSuccess(await inventory.list(req)));
router.get("/containers/:id/detail", async (req, res) => res.apiSuccess(await observe.detail(req, req.params.id)));
router.get("/containers/:id/metrics", async (req, res) =>
  res.apiSuccess(await observe.history(req, req.params.id, req.query.period ?? "1h"))
);
router.get(
  "/containers/:id/diagnostics",
  rateLimit({ windowMs: 60000, max: 6, scope: "docker-diagnostics", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await require("../services/dockerDiagnostics").inspect(req, req.params.id))
);
router.get("/containers/:id/logs", async (req, res) =>
  res.apiSuccess(await observe.logs(req, req.params.id, req.query.tail ?? 100))
);
router.get("/containers/:id/download", async (req, res) =>
  observe.download(req, res, req.params.id, req.query.tail ?? 100)
);
router.get("/operations", async (req, res) => res.apiSuccess(await operations.history(req)));
router.post(
  "/operations/approval",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 4, scope: "docker-operation-approval", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await operations.approval(req, req.body || {}))
);
router.get("/operations/:id", async (req, res) => res.apiSuccess(await operations.status(req, req.params.id)));
router.post(
  "/operations/preview",
  rateLimit({ windowMs: 60000, max: 5, scope: "docker-operation-preview", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await operations.prepare(req, req.body || {}), 201)
);
router.post(
  "/operations/:id/execute",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 3, scope: "docker-operation-execute", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await operations.execute(req, req.params.id, req.body || {}))
);
router.post(
  "/build/approval",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 4, scope: "docker-build-approval", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await builds.approval(req, req.body || {}))
);
router.get("/build/jobs", async (req, res) => res.apiSuccess(await builds.history(req)));
router.get("/build/jobs/:id", async (req, res) => res.apiSuccess(await builds.status(req, req.params.id)));
router.post(
  "/build/prepare",
  rateLimit({ windowMs: 60000, max: 4, scope: "docker-build-preview", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await builds.prepare(req, req.body || {}), 201)
);
router.post(
  "/build/jobs/:id/start",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 2, scope: "docker-build-start", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await builds.start(req, req.params.id, req.body || {}))
);
module.exports = router;
