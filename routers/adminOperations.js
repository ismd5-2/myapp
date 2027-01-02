"use strict";
const express = require("express");
const router = express.Router();
const permission = require("../services/adminPermissions");
const AppError = require("../services/appError");
const capacity = require("../services/adminCapacity");
const bridge = require("../services/adminHostBridge");
const check = grant => (req, res, next) => {
  if (!permission.can(req.user, grant)) return next(new AppError(403, "errors.forbidden"));
  res.set("Cache-Control", "no-store");
  next();
};
router.get(
  "/workspace",
  (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  },
  async (req, res) => res.apiSuccess(await require("../services/adminWorkspace").get(req))
);
router.put("/workspace", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.apiSuccess(await require("../services/adminWorkspace").save(req, req.body));
});
router.get("/release-dossier", check("updates.read"), async (req, res) =>
  res.apiSuccess(await require("../services/adminWorkspace").release(req))
);
router.get("/history", check("system.read"), async (req, res) =>
  res.apiSuccess(await require("../services/adminOperationHistory").page(req.query))
);
router.get("/workers", check("jobs.read"), (req, res) =>
  res.apiSuccess(require("../services/adminOperations").workersSnapshot(req.user))
);
router.get("/capacity", check("capacity.read"), async (req, res) => res.apiSuccess(await capacity.snapshot()));
router.get("/hosts", check("capacity.read"), async (req, res) => res.apiSuccess({ items: await bridge.list() }));
router.post("/hosts", check("capacity.write"), async (req, res) => {
  const result = await bridge.create(req.body || {});
  await require("../services/audit").record(req, {
    action: "operations.host.create",
    resource: "host",
    target: result.id
  });
  res.apiSuccess(result, 201);
});
router.patch("/hosts/:id", check("capacity.write"), async (req, res) => {
  const result = await bridge.update(req.params.id, req.body || {});
  await require("../services/audit").record(req, {
    action: "operations.host.update",
    resource: "host",
    target: req.params.id,
    metadata: { revision: result.revision }
  });
  res.apiSuccess(result);
});
for (const action of ["capacity-reserve", "capacity-release", "cleanup-preview", "cleanup-execute"]) {
  router.post("/hosts/:id/" + action, check("capacity.write"), async (req, res) =>
    res.apiSuccess(await capacity.act(req, req.params.id, action, req.body || {}))
  );
}
const manager = require("../services/redisManager");
const recentAuth = require("../middleware/recentAuth");
const managerLimit = require("../middleware/rateLimit")({
  scope: "admin-redis-manager",
  store: "memory",
  max: 180,
  exemptAdmin: false,
  keyBy: req => String(req.user._id)
});
router.get("/redis-manager", check("redis.read"), (req, res) => res.apiSuccess(manager.profiles(req)));
for (const operation of manager.operations) {
  const sensitive = ["apply", "backup", "export", "console", "scheduleSave"].includes(operation);
  router.post(
    "/redis-manager/" + operation,
    check("redis.read"),
    managerLimit,
    ...(sensitive ? [recentAuth] : []),
    async (req, res) => res.apiSuccess(await manager.dispatch(req, operation))
  );
}
router.get("/redis/server", check("cache.read"), async (req, res) =>
  res.apiSuccess(require("../services/adminOperations").snapshot(req.user).sections.redis)
);
router.get("/redis/trends", check("cache.read"), async (req, res) => {
  const metrics = ["redisMemoryBytes", "redisEvictionsInSample", "redisErrorsInSample", "redisLatencyMs"];
  const rows = await require("../services/adminOperationHistory").series(8);
  return res.apiSuccess({
    items: rows.map(({ at, identity, values }) => ({
      at,
      identity,
      values: Object.fromEntries(metrics.map(metric => [metric, values?.[metric] ?? null]))
    }))
  });
});
router.get("/redis/history", check("cache.read"), async (req, res) => {
  const result = await require("../services/adminOperationHistory").page({ ...req.query, stream: 8 });
  res.apiSuccess({
    ...result,
    items: result.items.map(item => ({
      ...item,
      values: Object.fromEntries(
        Object.entries(item.values).filter(([key]) => key.startsWith("redis") || key === "l1HitRate")
      )
    }))
  });
});
// The earlier Cache panel must not reveal managed or protected keys.
const keyPolicy = require("../services/redisManager/policy");
function ordinaryKey(req, res, next) {
  keyPolicy.ordinary(req.body?.key);
  next();
}
router.get("/redis/keys", check("cache.read"), async (req, res) => {
  const page = await require("../services/redisInspector").scan(req.query, req.user._id);
  for (const row of page.items) {
    if (keyPolicy.classify(row.key).kind === "data" && !row.sensitive) continue;
    row.key = "••• " + keyPolicy.hash(row.key).slice(0, 10);
    row.restricted = true;
  }
  res.apiSuccess(page);
});
router.post("/redis/detail", check("cache.inspect"), ordinaryKey, async (req, res) =>
  res.apiSuccess(await require("../services/redisInspector").detail(req, req.body || {}))
);
router.post("/redis/preview", check("cache.write"), ordinaryKey, recentAuth, async (req, res) =>
  res.apiSuccess(await require("../services/redisInspector").preview(req, req.body || {}))
);
router.post("/redis/apply/:id", check("cache.write"), ordinaryKey, recentAuth, async (req, res) =>
  res.apiSuccess(await require("../services/redisInspector").apply(req, req.params.id, req.body || {}))
);
router.get("/database/performance", check("database.performance.read"), async (req, res) =>
  res.apiSuccess(await require("../services/databasePerformance").snapshot())
);
router.get("/database/history", check("database.performance.read"), async (req, res) =>
  res.apiSuccess(await require("../services/databasePerformance").history(req.query))
);
router.get("/source", check("layout.code"), async (req, res) =>
  res.apiSuccess(await require("../services/adminSourceOperations").snapshot())
);
router.use(["/source/compare", "/source/resolve"], check("layout.code"), async (req, _res, next) => {
  const branch = req.get("X-Editor-Branch");
  if (!branch) return next();
  return require("../services/codeEditor").withBranch(String(req.user._id), branch, next);
});
router.post("/source/compare", check("layout.code"), async (req, res) =>
  res.apiSuccess(await require("../services/adminSourceOperations").comparison(req, req.body || {}))
);
router.post("/source/resolve", check("layout.code"), require("../middleware/recentAuth"), async (req, res) => {
  const result = await require("../services/adminSourceOperations").resolve(req, req.body || {});
  require("../services/codeEditorPreview").changed(req.user, req.authSessionId);
  res.apiSuccess(result);
});
router.post("/source/dependencies", check("layout.code"), async (req, res) =>
  res.apiSuccess(await bridge.run("primary", "dependency-scan"))
);
for (const action of ["staging-start", "staging-state", "staging-stop", "staging-list"]) {
  router.post("/hosts/:id/" + action, check("layout.code"), check("capacity.write"), async (req, res) =>
    res.apiSuccess(
      await require("../services/adminSourceOperations").staging(req, req.params.id, action, req.body || {})
    )
  );
}
router.get("/browser/diagnostics", check("storage.read"), async (req, res) =>
  res.apiSuccess(await require("../services/browserStorageDiagnostics").list(req))
);
router.post("/browser/diagnostics", check("storage.read"), async (req, res) =>
  res.apiSuccess(await require("../services/browserStorageDiagnostics").share(req, req.body || {}), 201)
);
router.delete("/browser/diagnostics/:id", check("storage.read"), async (req, res) =>
  res.apiSuccess(await require("../services/browserStorageDiagnostics").revoke(req, req.params.id))
);
module.exports = router;
module.exports.check = check;
