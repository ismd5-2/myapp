const express = require("express");
const service = require("../services/adminAssistant");
const recentAuth = require("../middleware/recentAuth");
const rateLimit = require("../middleware/rateLimit");
const actions = require("../services/adminAssistantActions");
const development = require("../services/adminAssistantDevelopment");
const repair = require("../services/adminAssistantRepair");
const profiles = require("../services/adminAssistantProfiles");
const probe = require("../services/adminAssistantProbe");
const builtin = require("../services/adminAssistantBuiltin");
const usage = require("../services/adminAssistantUsage");
const realtime = require("../services/realtime");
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
  async (req, res) => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once("close", abort);
    try {
      const result = await service.chat(req, req.body, {
        signal: controller.signal,
        stream: req.body.stream === true,
        onText: text => {
          if (req.body.requestId && !controller.signal.aborted)
            realtime.emitLocalUser(String(req.user._id), "admin:assistant:stream", {
              requestId: req.body.requestId,
              text
            });
        }
      });
      if (!res.destroyed) res.apiSuccess(result);
    } finally {
      res.off("close", abort);
    }
  }
);
const configureLimit = rateLimit({
  windowMs: 60000,
  max: 10,
  scope: "admin-ai-profiles",
  keyBy: req => String(req.user._id)
});
router.get("/profiles", async (req, res) => res.apiSuccess(await profiles.list(req)));
router.post("/profiles", recentAuth, configureLimit, async (req, res) =>
  res.apiSuccess(await profiles.save(req, null, req.body))
);
router.put("/profiles/:id", recentAuth, configureLimit, async (req, res) =>
  res.apiSuccess(await profiles.save(req, req.params.id, req.body))
);
router.delete("/profiles/:id", recentAuth, configureLimit, async (req, res) =>
  res.apiSuccess(await profiles.remove(req, req.params.id, req.body.revision))
);
router.post("/profiles/:id/default", recentAuth, configureLimit, async (req, res) =>
  res.apiSuccess(await profiles.select(req, req.params.id))
);
router.post(
  "/profiles/:id/probe",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 2, scope: "admin-ai-probe", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await probe.probe(req, req.params.id))
);
router.get("/usage", async (req, res) => res.apiSuccess(await usage.history(req)));
router.post(
  "/knowledge/search",
  rateLimit({ windowMs: 60000, max: 30, scope: "admin-ai-knowledge", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess({ matches: await builtin.search(req.body.query) })
);
router.get("/workflows", (_req, res) => res.apiSuccess(builtin.workflows()));
router.post(
  "/builtin/query",
  rateLimit({ windowMs: 60000, max: 10, scope: "admin-ai-builtin", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await builtin.query(req, req.body.query, await service.snapshot(req)))
);
router.get("/inspections", async (req, res) => res.apiSuccess(await builtin.history(req)));
router.post(
  "/inspections",
  rateLimit({ windowMs: 60000, max: 10, scope: "admin-ai-inspections", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await builtin.capture(req, await service.snapshot(req)))
);
router.get("/inspections/:id", async (req, res) => res.apiSuccess(await builtin.find(req, req.params.id)));
router.post("/inspections/compare", async (req, res) => {
  const before = await builtin.find(req, req.body.before),
    after = await builtin.find(req, req.body.after);
  res.apiSuccess({
    beforeAt: before.createdAt,
    afterAt: after.createdAt,
    changes: builtin.compare(before.evidence, after.evidence)
  });
});
router.post("/inspections/:id/brief", async (req, res) => {
  const snapshot = await builtin.find(req, req.params.id);
  const evidence = {
    findings: snapshot.findings,
    groups: builtin.groupErrors(snapshot.evidence.logs),
    collectedAt: snapshot.evidence.collectedAt,
    release: snapshot.evidence.live?.release
  };
  const row = await development.create(
    req,
    {
      kind: "bug",
      title: req.body.title || req.t("admin_ai.incident_title"),
      description: JSON.stringify(evidence).slice(0, 8000),
      actual: req.t("admin_ai.incident_actual"),
      expected: req.t("admin_ai.incident_expected")
    },
    [
      {
        kind: "inspection",
        id: String(snapshot._id),
        capturedAt: snapshot.evidence.collectedAt,
        release: snapshot.evidence.live?.release,
        verification: "system_snapshot"
      }
    ]
  );
  res.apiSuccess(row);
});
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
