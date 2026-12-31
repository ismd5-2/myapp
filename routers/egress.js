"use strict";
const router = require("express").Router();
const AppError = require("../services/appError");
const store = require("../services/egress/store");
const admin = require("../services/egress/admin");
const logger = require("../services/logger");
const monitor = require("../services/egress/monitor");
const audit = require("../services/audit");
const realtime = require("../services/realtime");
const recentAuth = require("../middleware/recentAuth");
router.use((req, res, next) => {
  if (req.user?.role !== "admin") return res.apiError(403, "errors.forbidden");
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/", async (req, res) => {
  return res.apiSuccess(await admin.overview());
});
router.get("/groups/:id", async (req, res) => res.apiSuccess(await admin.group(req.params.id)));
router.get("/:kind", async (req, res) => res.apiSuccess(await admin.page(req.params.kind, req.query)));
router.use(recentAuth);
router.post("/checks", async (req, res) => {
  const result = await store.queue(req.body?.revision);
  await audit.record(req, { action: "egress.checkBatch", resource: "egress", metadata: result });
  monitor.schedule(logger);
  return res.apiSuccess(result);
});
router.post("/", async (req, res) => {
  const { revision, action, row } = req.body || {};
  const next = await store.write({ revision, action, row });
  await audit.record(req, {
    action: "egress." + action,
    resource: "egress",
    target: String(row.id || row.scope || next.revision).slice(0, 80),
    metadata: { revision: next.revision, ...(action === "settings" ? { maxActiveVpn: next.maxActiveVpn } : {}) }
  });
  realtime.emitLocalPermission("egress.admin", "egress:changed", {});
  return res.apiSuccess({ revision: next.revision });
});
router.post("/:id/:action", async (req, res) => {
  const { id, action } = req.params;
  const state = await store.load();
  const p = state.profiles.find(r => r.id === id);
  if (!p || !p.enabled || !["test", "rotate"].includes(action) || (action === "rotate" && p.type !== "tmproxy"))
    throw new AppError(400, "egress.invalid");
  if (req.body?.revision !== state.revision) throw new AppError(409, "egress.conflict");
  const [profile] = await store.hydrate([p]);
  const health = await monitor.probe(profile, action);
  await audit.record(req, { action: "egress." + action, resource: "egress", target: id, metadata: { ok: health.ok } });
  return res.apiSuccess(health);
});
module.exports = router;
