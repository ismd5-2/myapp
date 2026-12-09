const express = require("express");
const Z = require("../services/cloudflareManagerZones");
const O = require("../services/cloudflareManagerOperations");
const diagnostics = require("../services/cloudflareManagerDiagnostics");
const Nginx = require("../services/nginxManager");
const recentAuth = require("../middleware/recentAuth");

const router = express.Router();
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  Z.allowed(req.user);
  next();
});
router.get("/zones", async (req, res) => res.apiSuccess({ items: await Z.list(req.user) }));
router.put("/zones", recentAuth, async (req, res) => res.apiSuccess(await Z.save(req, req.body || {})));
router.get("/zones/:id", async (req, res) => res.apiSuccess(await Z.summary(req.params.id)));
router.get("/zones/:id/records", async (req, res) => res.apiSuccess(await Z.records(req.params.id, req.query)));
router.get("/zones/:id/records/:record/observe", async (req, res) =>
  res.apiSuccess(await O.observeDns(req.params.id, req.params.record))
);
router.get("/zones/:id/connection", async (req, res) => res.apiSuccess(await Z.connection(req.params.id)));
router.get("/zones/:id/export", async (req, res) => {
  Z.superAdmin(req.user);
  return res.apiSuccess(await O.exportDns(req.params.id));
});
router.get("/zones/:id/records/:record/diagnostics", async (req, res) =>
  res.apiSuccess(await diagnostics.inspect(req.params.id, req.params.record))
);
router.get("/zones/:id/operations/:operation/verify-dns", async (req, res) =>
  res.apiSuccess(await diagnostics.verifyImport(req.params.id, req.params.operation))
);
router.post("/zones/:id/operations/:operation/verify-cache", async (req, res) => {
  Z.allowed(req.user, "cloudflare.cache.purge");
  return res.apiSuccess(await diagnostics.verifyPurge(req.params.id, req.params.operation, req.body || {}));
});
router.get("/zones/:id/history", async (req, res) => res.apiSuccess(await O.history(req.params.id, req.query)));
router.post("/zones/:id/preview", recentAuth, async (req, res) =>
  res.apiSuccess(await O.preview(req, req.params.id, req.body || {}), 201)
);
router.post("/zones/:id/operations/:operation", recentAuth, async (req, res) =>
  res.apiSuccess(await O.confirm(req, req.params.id, req.params.operation, req.body || {}))
);
router.post("/zones/:id/operations/:operation/reconcile", recentAuth, async (req, res) =>
  res.apiSuccess(await O.reconcile(req, req.params.id, req.params.operation))
);
router.get("/nginx/hosts", async (req, res) => res.apiSuccess({ items: await Nginx.hosts(req.user) }));
router.get("/nginx/hosts/:host", async (req, res) => res.apiSuccess(await Nginx.snapshot(req, req.params.host)));
router.get("/nginx/hosts/:host/instances/:instance", async (req, res) => {
  const config = await Nginx.config(req, req.params.host, req.params.instance);
  return res.apiSuccess({
    upstreams: config.upstreams || [],
    tlsProfiles: config.tlsProfiles || [],
    ports: config.ports || []
  });
});
module.exports = router;
