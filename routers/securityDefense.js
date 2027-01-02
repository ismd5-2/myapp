const express = require("express");
const net = require("node:net");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const services = require("../services");
const requestRateLimits = require("../services/requestRateLimits");
const validation = require("../services/validation");
const AppError = require("../services/appError");

const router = express.Router();
router.use(auth, admin);
router.use("/url-blocklist", require("./urlBlocklist"));

router.use((req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (!require("../services/adminPermissions").can(req.user, "security.write"))
    throw new AppError(403, "errors.forbidden");
  return require("../middleware/adminAction").requireAction(req, res, next);
});

router.get("/", async (req, res) => {
  const dashboard = await services.securityDefense.dashboard({
    limit: req.query.limit,
    summary: req.query.summary === "1"
  });
  const nodes = await require("../models/ManagementNode")
    .find({ role: { $in: ["web", "combined"] } })
    .select("host lastSeenAt draining defenseRevision defenseObserved")
    .sort({ lastSeenAt: -1 })
    .limit(100)
    .lean();
  const emergency = require("../services/defenseEmergency");
  const limits = requestRateLimits.settings();
  const release = require("../services/adminOperations").snapshot(req.user).sections.release?.data;
  const deployments = release?.deployments;
  const markers = (deployments?.items || [])
    .filter(row => row.completedAt && row.status === "success")
    .map(row => ({ kind: "deploy", at: row.completedAt, label: String(row.target || row.id) }));
  for (const row of limits.history) markers.push({ kind: "policy", at: row.at, label: String(row.revision + 1) });
  return res.apiSuccess({
    ...dashboard,
    requestLimits: limits,
    defenseNodes: nodes,
    emergency: emergency.features.map(emergency.state),
    deploymentData: deployments?.state === "available",
    markers: emergency.comparison(dashboard.history || [], markers)
  });
});

router.put("/emergency/:feature", async (req, res) => {
  if (!require("../services/adminPermissions").can(req.user, "settings.write"))
    throw new AppError(403, "errors.forbidden");
  return res.apiSuccess(await require("../services/defenseEmergency").change(req));
});

router.put("/request-limits", async (req, res) => {
  const before = requestRateLimits.settings();
  await services.audit.transaction(
    req,
    after => ({
      action: "security.request_limits_updated",
      resource: "security",
      before,
      after
    }),
    tx => requestRateLimits.update(req.body || {}, tx)
  );
  return res.apiSuccess(requestRateLimits.settings());
});

for (const kind of ["quarantines", "events"]) {
  router.get("/" + kind, async (req, res) => {
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
    if (limit === null) throw new AppError(400, "errors.validation");
    const cursor = req.query.cursor;
    if (cursor !== undefined && (typeof cursor !== "string" || !/^[a-f0-9]{24}$/i.test(cursor)))
      throw new AppError(400, "errors.validation");
    return res.apiSuccess(
      await services.securityDefense.page(kind, {
        limit,
        cursor,
        page: req.query.page,
        q: req.query.q,
        ip: req.query.ip,
        level: req.query.level,
        source: req.query.source
      })
    );
  });
}

router.get("/events/:id/action", async (req, res) =>
  res.apiSuccess(await require("../services/defenseIncidents").action(req, false))
);
router.post("/events/:id/action", async (req, res) =>
  res.apiSuccess(await require("../services/defenseIncidents").action(req, true))
);

router.put("/settings", async (req, res) => {
  const before = services.securityDefense.settings();
  const settings = await services.audit.transaction(
    req,
    after => ({
      action: "security.defense_settings",
      resource: "security",
      before,
      after
    }),
    tx => services.securityDefense.updateSettings(req.body || {}, tx)
  );
  return res.apiSuccess(settings);
});

router.put("/cloudflare", async (req, res) => {
  return res.apiSuccess(await services.cloudflareDefense.update(req.body || {}, req));
});

router.post("/cloudflare/test", async (req, res) => {
  return res.apiSuccess(
    await services.audit.operation(req, { action: "security.cloudflare_test", resource: "security" }, () =>
      services.cloudflareDefense.test()
    )
  );
});

router.post("/cloudflare/under-attack", async (req, res) => {
  if (typeof req.body?.enabled !== "boolean") throw new AppError(400, "errors.validation");
  const enabled = req.body.enabled;
  return res.apiSuccess(
    await services.audit.operation(
      req,
      {
        action: enabled ? "security.under_attack_enable" : "security.under_attack_disable",
        resource: "security"
      },
      () => services.cloudflareDefense.setUnderAttack(enabled)
    )
  );
});

router.post("/quarantine", async (req, res) => {
  const ip = String(req.body?.ip || "").trim();
  if (!net.isIP(ip)) throw new AppError(400, "errors.validation");
  const minutes = Number(req.body?.minutes || 30);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) throw new AppError(400, "errors.validation");
  const mode = ["local", "managed_challenge", "block"].includes(req.body?.mode) ? req.body.mode : "local";
  const item = await services.audit.operation(
    req,
    {
      action: "security.ip_quarantine",
      resource: "security",
      target: ip,
      metadata: { minutes, mode }
    },
    () =>
      services.securityDefense.quarantine(ip, {
        minutes,
        mode,
        reason: String(req.body?.reason || "Manual administrator quarantine").slice(0, 500),
        source: "manual",
        actor: req.user._id
      })
  );
  return res.apiSuccess(item, 201);
});

router.post("/quarantine/release", async (req, res) => {
  const ip = String(req.body?.ip || "").trim();
  if (!net.isIP(ip)) throw new AppError(400, "errors.validation");
  await services.audit.operation(
    req,
    {
      action: "security.ip_release",
      resource: "security",
      target: ip
    },
    async () => {
      const item = await services.securityDefense.release(ip, {
        actor: req.user._id,
        expectedId: req.body?.expectedId,
        expectedRevision: req.body?.expectedRevision
      });
      if (!item) throw new AppError(404, "errors.not_found");
    }
  );
  return res.apiSuccess({ ip });
});

router.post("/baseline/reset", async (req, res) => {
  return res.apiSuccess(
    await services.audit.operation(req, { action: "security.baseline_reset", resource: "security" }, () =>
      services.securityDefense.resetBaseline()
    )
  );
});

module.exports = router;
