"use strict";
const express = require("express"),
  router = express.Router();
const middleware = require("../middleware"),
  permissions = require("../services/adminPermissions"),
  fleet = require("../services/vpsFleet"),
  ssh = require("../services/vpsSsh"),
  policy = require("../services/vpsPlan"),
  AppError = require("../services/appError");
const Node = require("../models/VpsNode"),
  Operation = require("../models/VpsOperation");
const grant = name => (req, res, next) => {
  if (!permissions.can(req.user, name)) return next(new AppError(403, "errors.forbidden"));
  res.set("Cache-Control", "no-store");
  next();
};
router.use(middleware.auth, middleware.admin);
router.get("/", grant("loadbalancer.read"), async (req, res) => res.apiSuccess(await fleet.snapshot()));
router.get("/nodes", grant("loadbalancer.read"), async (req, res) => {
  const cursor = req.query.cursor;
  if (cursor && !policy.id(cursor)) throw new AppError(400, "errors.validation");
  const rows = await Node.find({ activeRegistration: true, ...(cursor ? { _id: { $gt: cursor } } : {}) })
    .sort({ _id: 1 })
    .limit(11)
    .lean();
  res.apiSuccess({
    items: rows.slice(0, 10).map(fleet.nodeView),
    nextCursor: rows.length > 10 ? String(rows[9]._id) : null
  });
});
router.get("/nodes/:id", grant("loadbalancer.read"), async (req, res) => {
  if (!policy.id(req.params.id)) throw new AppError(400, "errors.validation");
  const row = await Node.findById(req.params.id).lean();
  if (!row) throw new AppError(404, "errors.not_found");
  res.apiSuccess(fleet.nodeView(row));
});
router.get("/operations", grant("loadbalancer.read"), async (req, res) => {
  const cursor = req.query.cursor;
  if (cursor && !policy.id(cursor)) throw new AppError(400, "errors.validation");
  const rows = await Operation.find(cursor ? { _id: { $lt: cursor } } : {})
    .sort({ _id: -1 })
    .limit(11)
    .lean();
  res.apiSuccess({
    items: rows.slice(0, 10).map(row => fleet.operationView(row)),
    nextCursor: rows.length > 10 ? String(rows[9]._id) : null
  });
});
router.get("/operations/:id/events", grant("loadbalancer.read"), async (req, res) =>
  res.apiSuccess(await fleet.events(req.params.id, Number(req.query.cursor || 0), Number(req.query.limit || 10)))
);
router.post(
  "/fingerprint",
  grant("vps.provision"),
  require("../middleware/rateLimit")({ windowMs: 60000, max: 10, scope: "vps-fingerprint" }),
  async (req, res) => res.apiSuccess(await ssh.observe(req.body.address, Number(req.body.port ?? 22)))
);
router.post("/nodes", grant("vps.provision"), async (req, res) =>
  res.apiSuccess(await fleet.create(req, req.body, req.get("idempotency-key")), 202)
);
router.patch("/nodes/:id", grant("vps.configure"), async (req, res) => {
  if (req.body.rebuild === true && !permissions.can(req.user, "vps.provision"))
    throw new AppError(403, "errors.forbidden");
  res.apiSuccess(await fleet.edit(req, req.params.id, req.body, req.get("idempotency-key")), 202);
});
for (const action of ["inspect", "rebuild", "drain", "resume", "remove"])
  router.post(
    "/nodes/:id/" + action,
    grant(action === "inspect" ? "vps.inspect" : action === "remove" ? "vps.remove" : "vps.provision"),
    async (req, res) =>
      res.apiSuccess(await fleet.act(req, req.params.id, action, req.body, req.get("idempotency-key")), 202)
  );
for (const action of ["retry", "cancel"])
  router.post("/operations/:id/" + action, grant("loadbalancer.read"), async (req, res) =>
    res.apiSuccess(await fleet.operation(req, req.params.id, action), 202)
  );
router.post("/settings", grant("vps.release"), async (req, res) => res.apiSuccess(await fleet.settings(req, req.body)));
router.post("/rollout", grant("vps.release"), async (req, res) =>
  res.apiSuccess(
    await fleet.enqueue(
      req,
      "rollout",
      null,
      { release: (await fleet.cluster()).desiredRelease },
      req.get("idempotency-key")
    ),
    202
  )
);
module.exports = router;
