"use strict";

const express = require("express");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const recentAuth = require("../middleware/recentAuth");
const rateLimit = require("../middleware/rateLimit");
const scripts = require("../services/androidAutomationScripts");
const triggers = require("../services/androidAutomationTriggerManager");
const library = require("../services/androidAutomationPackageLibrary");
const batches = require("../services/androidAutomationBatchManager");
const AppError = require("../services/appError");

const router = express.Router();
router.use(auth, admin, (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/batches", async (req, res) => res.apiSuccess(await batches.list(req)));
router.post("/batches/preview", recentAuth, async (req, res) => res.apiSuccess(await batches.preview(req, req.body)));
router.post("/batches", recentAuth, async (req, res) => res.apiSuccess(await batches.create(req, req.body), 201));
router.get("/batches/:batchId", async (req, res) => res.apiSuccess(await batches.get(req, req.params.batchId)));
router.post("/batches/:batchId/cancel", recentAuth, async (req, res) =>
  res.apiSuccess(await batches.cancel(req, req.params.batchId, req.body?.expectedRevision))
);
router.get("/triggers", async (req, res) => res.apiSuccess(await triggers.list(req)));
router.post(
  "/triggers",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 12, scope: "android-trigger-create", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await triggers.create(req, req.body), 201)
);
router.patch("/triggers/:id", recentAuth, async (req, res) =>
  res.apiSuccess(await triggers.update(req, req.params.id, req.body))
);
router.delete("/triggers/:id", recentAuth, async (req, res) =>
  res.apiSuccess(await triggers.remove(req, req.params.id, req.body?.expectedRevision))
);
router.get("/packages/library", async (req, res) => res.apiSuccess(await library.list(req)));
router.post("/packages/library", recentAuth, async (req, res) =>
  res.apiSuccess(await library.publish(req, req.body), 201)
);
router.get("/packages/library/:packageId", async (req, res) =>
  res.apiSuccess(await library.get(req, req.params.packageId, req.query.revision))
);
router.put("/packages/library/:packageId", recentAuth, async (req, res) =>
  res.apiSuccess(await library.publish(req, req.body, req.params.packageId))
);
router.patch("/packages/library/:packageId/shares", recentAuth, async (req, res) =>
  res.apiSuccess(await library.share(req, req.params.packageId, req.body))
);
router.post("/packages/library/:packageId/use", recentAuth, async (req, res) =>
  res.apiSuccess(await library.use(req, req.params.packageId, req.body), 201)
);
router.delete("/packages/library/:packageId", recentAuth, async (req, res) =>
  res.apiSuccess(await library.remove(req, req.params.packageId, req.body?.expectedAccessRevision))
);
router.get("/:id/package", async (req, res) =>
  res.apiSuccess(await scripts.exportPackage(req, req.params.id, req.query.revision))
);
router.post(
  "/packages/import",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 12, scope: "android-package-import", keyBy: req => String(req.user._id) }),
  async (req, res) =>
    res.apiSuccess(
      await scripts.importPackage(req, req.body?.package, req.body?.expectedRevision, req.body?.targetId),
      201
    )
);
router.get("/capabilities", (req, res) => res.apiSuccess(scripts.capabilities(req)));
router.post(
  "/validate",
  rateLimit({ windowMs: 60000, max: 30, scope: "android-script-validate", keyBy: req => String(req.user._id) }),
  (req, res) => res.apiSuccess(scripts.validate(req, req.body))
);
router.get("/runs", async (req, res) => res.apiSuccess(await scripts.runHistory(req)));
router.get("/runs/:runId", async (req, res) => res.apiSuccess(await scripts.runInfo(req, req.params.runId)));
router.get("/", async (req, res) => res.apiSuccess(await scripts.list(req)));
router.get("/:id/export", async (req, res) => {
  const artifact = await scripts.exportSource(req, req.params.id, req.query.revision, req.query.format || "json");
  return res.apiSuccess(artifact);
});
router.get("/:id", async (req, res) => res.apiSuccess(await scripts.get(req, req.params.id, req.query.revision)));
router.post(
  "/import",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 12, scope: "android-script-import", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await scripts.save(req, req.body), 201)
);
router.put(
  "/:id",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 12, scope: "android-script-edit", keyBy: req => String(req.user._id) }),
  async (req, res) => {
    const body = req.body || {};
    const { expectedRevision, ...source } = body;
    const preview = scripts.validate(req, source);
    if (req.params.id !== preview.id) throw new AppError(400, "android_agent.invalid");
    return res.apiSuccess(await scripts.save(req, req.body));
  }
);
router.post("/:id/enabled", recentAuth, async (req, res) =>
  res.apiSuccess(await scripts.setEnabled(req, req.params.id, req.body?.expectedRevision, req.body?.enabled))
);
router.post(
  "/:id/run",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 4, scope: "android-script-run", keyBy: req => String(req.user._id) }),
  async (req, res) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once("close", abort);
    try {
      res.apiSuccess(await scripts.run(req, req.params.id, req.body, { signal: controller.signal }));
    } finally {
      res.removeListener("close", abort);
    }
  }
);
module.exports = router;
