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

router.put("/emergency/:feature", require("../middleware/recentAuth"), async (req, res) => {
  if (!require("../services/adminPermissions").can(req.user, "settings.write"))
    throw new AppError(403, "errors.forbidden");
  return res.apiSuccess(await require("../services/defenseEmergency").change(req));
});

router.put("/request-limits", require("../middleware/recentAuth"), async (req, res) => {
  const before = requestRateLimits.settings();
  const settings = await requestRateLimits.update(req.body || {});
  await services.audit.record(req, {
    action: "security.request_limits_updated",
    resource: "security",
    before,
    after: settings
  });
  return res.apiSuccess(settings);
});

for (const kind of ["quarantines", "events"]) {
  router.get("/" + kind, async (req, res) => {
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
    if (limit === null) throw new AppError(400, "errors.validation");
    const cursor = req.query.cursor;
    if (cursor !== undefined && (typeof cursor !== "string" || !/^[a-f0-9]{24}$/i.test(cursor)))
      throw new AppError(400, "errors.validation");
    return res.apiSuccess(
      await services.securityDefense.page(kind, { limit, cursor, page: req.query.page, q: req.query.q })
    );
  });
}

router.get("/events/:id/action", async (req, res) =>
  res.apiSuccess(await require("../services/defenseIncidents").action(req, false))
);
router.post("/events/:id/action", require("../middleware/recentAuth"), async (req, res) =>
  res.apiSuccess(await require("../services/defenseIncidents").action(req, true))
);

router.put("/settings", async (req, res) => {
  const before = services.securityDefense.settings();
  const settings = await services.securityDefense.updateSettings(req.body || {});
  await services.audit.record(req, {
    action: "security.defense_settings",
    resource: "security",
    before,
    after: settings
  });
  return res.apiSuccess(settings);
});

router.put("/cloudflare", async (req, res) => {
  const before = services.cloudflareDefense.settings();
  const settings = await services.cloudflareDefense.update(req.body || {});
  await services.audit.record(req, {
    action: "security.cloudflare_settings",
    resource: "security",
    before,
    after: settings,
    metadata: { tokenUpdated: Boolean(req.body?.apiToken), tokenCleared: req.body?.clearToken === true }
  });
  return res.apiSuccess(settings);
});

router.post("/cloudflare/test", async (req, res) => {
  const result = await services.cloudflareDefense.test();
  await services.audit.record(req, {
    action: "security.cloudflare_test",
    resource: "security",
    metadata: result
  });
  return res.apiSuccess(result);
});

router.post("/cloudflare/under-attack", async (req, res) => {
  if (typeof req.body?.enabled !== "boolean") throw new AppError(400, "errors.validation");
  const result = await services.cloudflareDefense.setUnderAttack(req.body.enabled);
  await services.audit.record(req, {
    action: req.body.enabled ? "security.under_attack_enable" : "security.under_attack_disable",
    resource: "security",
    metadata: result
  });
  return res.apiSuccess(result);
});

router.post("/quarantine", async (req, res) => {
  const ip = String(req.body?.ip || "").trim();
  if (!net.isIP(ip)) throw new AppError(400, "errors.validation");
  const minutes = Number(req.body?.minutes || 30);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) throw new AppError(400, "errors.validation");
  const mode = ["local", "managed_challenge", "block"].includes(req.body?.mode) ? req.body.mode : "local";
  const item = await services.securityDefense.quarantine(ip, {
    minutes,
    mode,
    reason: String(req.body?.reason || "Manual administrator quarantine").slice(0, 500),
    source: "manual",
    actor: req.user._id
  });
  await services.audit.record(req, {
    action: "security.ip_quarantine",
    resource: "security",
    target: ip,
    metadata: { minutes, mode: item.mode }
  });
  return res.apiSuccess(item, 201);
});

router.post("/quarantine/release", require("../middleware/recentAuth"), async (req, res) => {
  const ip = String(req.body?.ip || "").trim();
  if (!net.isIP(ip)) throw new AppError(400, "errors.validation");
  const item = await services.securityDefense.release(ip, {
    actor: req.user._id,
    expectedId: req.body?.expectedId,
    expectedRevision: req.body?.expectedRevision
  });
  if (!item) throw new AppError(404, "errors.not_found");
  await services.audit.record(req, {
    action: "security.ip_release",
    resource: "security",
    target: ip
  });
  return res.apiSuccess({ ip });
});

router.post("/baseline/reset", async (req, res) => {
  const result = await services.securityDefense.resetBaseline();
  await services.audit.record(req, {
    action: "security.baseline_reset",
    resource: "security"
  });
  return res.apiSuccess(result);
});

module.exports = router;
