"use strict";
const router = require("express").Router();
const AppError = require("../services/appError");
const store = require("../services/egress/store");
const policy = require("../services/egress/policy");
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
  const state = await store.load();
  const [health, events] = await Promise.all([store.statuses(state.profiles), store.recent()]);
  return res.apiSuccess({ ...policy.view(state), health, events, scopes: policy.scopes });
});
router.use(recentAuth);
router.post("/", async (req, res) => {
  const { revision, action, row } = req.body || {};
  const next = await store.write({ revision, action, row });
  await audit.record(req, {
    action: "egress." + action,
    resource: "egress",
    target: String(row.id || row.scope || next.revision).slice(0, 80),
    metadata: { revision: next.revision }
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
  const health = await monitor.probe(p, action);
  await audit.record(req, { action: "egress." + action, resource: "egress", target: id, metadata: { ok: health.ok } });
  return res.apiSuccess(health);
});
module.exports = router;
