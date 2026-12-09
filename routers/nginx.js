const express = require("express");
const manager = require("../services/nginxManager");
const recentAuth = require("../middleware/recentAuth");
const router = express.Router();
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  manager.allowed(req.user, "nginx.read");
  next();
});
router.get("/hosts", async (req, res) => res.apiSuccess({ items: await manager.hosts(req.user) }));
router.get("/hosts/:host/snapshot", async (req, res) => res.apiSuccess(await manager.snapshot(req, req.params.host)));
router.get("/hosts/:host/config", async (req, res) =>
  res.apiSuccess(await manager.config(req, req.params.host, req.query.instance))
);
router.get("/hosts/:host/https", async (req, res) =>
  res.apiSuccess(await manager.httpsStatus(req, req.params.host, req.query.instance))
);
router.get("/hosts/:host/packages", async (req, res) =>
  res.apiSuccess(await manager.packageInfo(req, req.params.host, req.query.instance))
);
router.post("/hosts/:host/validate", recentAuth, async (req, res) =>
  res.apiSuccess(await manager.validate(req, req.params.host, req.body || {}))
);
router.get("/hosts/:host/sources", async (req, res) =>
  res.apiSuccess(await manager.sources(req, req.params.host, req.query.instance))
);
router.post("/hosts/:host/logs", async (req, res) =>
  res.apiSuccess(await manager.logs(req, req.params.host, req.body || {}))
);
router.post("/hosts/:host/export", async (req, res) => {
  const result = await manager.exported(req, req.params.host, req.body || {});
  res.apiSuccess(result);
});
router.get("/hosts/:host/drafts", async (req, res) =>
  res.apiSuccess(await manager.drafts(req, req.params.host, req.query.instance))
);
router.put("/hosts/:host/draft", recentAuth, async (req, res) =>
  res.apiSuccess(await manager.saveDraft(req, req.params.host, req.body || {}))
);
router.post("/hosts/:host/preview", recentAuth, async (req, res) =>
  res.apiSuccess(await manager.preview(req, req.params.host, req.body || {}), 201)
);
router.post("/operations/:id/execute", recentAuth, async (req, res) =>
  res.apiSuccess(await manager.execute(req, req.params.id, req.body || {}), 202)
);
router.get("/operations/:id", async (req, res) => res.apiSuccess(await manager.detail(req, req.params.id)));
router.get("/history", async (req, res) => res.apiSuccess(await manager.history(req, req.query)));
module.exports = router;
