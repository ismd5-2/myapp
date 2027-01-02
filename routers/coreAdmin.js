const lifecycle = require("../services/storageLifecycle");
const repairCenter = require("../services/repairCenter");
const express = require("express");
const requestRateLimits = require("../services/requestRateLimits");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const services = require("../services");
const validation = require("../services/validation");
const recentAuth = require("../middleware/recentAuth");
const AppError = require("../services/appError");
const idempotency = require("../services/apiIdempotency");
const cacheRebuild = require("../services/cacheRebuild");
const FeatureFlag = require("../models/FeatureFlag");

const router = express.Router();
router.use(auth, admin);
router.use("/packages", require("./packages"));
require("../services/apiMonitor").addMount("/api/admin/core/packages", [require("./packages")]);
router.use("/fcm", require("./fcmAdmin"));
require("../services/apiMonitor").addMount("/api/admin/core/fcm", [require("./fcmAdmin")]);
const zaloApi = require("../services/channelApi/router")(require("../services/channelApi/zalo"));
router.use("/zalo/api", zaloApi);
require("../services/apiMonitor").addMount("/api/admin/core/zalo/api", [zaloApi]);
const zaloAdmin = require("../services/zaloBot/admin").router(true);
router.use("/zalo", zaloAdmin);
require("../services/apiMonitor").addMount("/api/admin/core/zalo", [zaloAdmin]);
const telegramAdmin = require("../services/zaloBot/admin").telegram.router(true);
router.use("/telegram", telegramAdmin);
require("../services/apiMonitor").addMount("/api/admin/core/telegram", [telegramAdmin]);
router.use("/mcp", require("./mcpAdmin"));
require("../services/apiMonitor").addMount("/api/admin/core/mcp", [require("./mcpAdmin")]);
router.use("/operations", require("./adminOperations"));
require("../services/apiMonitor").addMount("/api/admin/core/operations", [require("./adminOperations")]);
router.use("/assistant", require("./adminAssistant"));
require("../services/apiMonitor").addMount("/api/admin/core/assistant", [require("./adminAssistant")]);
router.use("/docker", require("./dockerInventory"));
require("../services/apiMonitor").addMount("/api/admin/core/docker", [require("./dockerInventory")]);
router.use("/load-balancer", require("./loadBalancer"));
require("../services/apiMonitor").addMount("/api/admin/core/load-balancer", [require("./loadBalancer")]);
router.use("/tracing", require("./tracingAdmin"));
require("../services/apiMonitor").addMount("/api/admin/core/tracing", [require("./tracingAdmin")]);
router.use("/api-monitor", require("./apiMonitor"));
// Express 5 nested router layers omit their original mount strings.
// Register the exact API prefix explicitly; never infer a guessed URL.
require("../services/apiMonitor").addMount("/api/admin/core/api-monitor", [require("./apiMonitor")]);

router.get("/api-management", async (req, res) => res.apiSuccess(await services.apiManagement.list(req.query)));
router.get("/api-management/scopes", (_req, res) => {
  const policy = requestRateLimits.get("api-key");
  return res.apiSuccess({
    scopes: require("../services/apiScopes").SCOPES,
    realtimeConfigured: require("../services/realtimeApps/policy").configured,
    defaultRateLimit: policy.requests,
    rateLimitWindowMinutes: policy.windowMinutes
  });
});
router.post("/api-management", recentAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.apiManagement.create(req, req.body || {}), 201);
});
router.patch("/api-management/:id", async (req, res) =>
  res.apiSuccess(await services.apiManagement.update(req, req.params.id, req.body || {}))
);
router.post("/api-management/:id/rotate", recentAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.apiManagement.rotate(req, req.params.id), 201);
});
router.delete("/api-management/:id", async (req, res) => {
  await services.apiManagement.revoke(req, req.params.id);
  res.apiSuccess(null);
});
router.get("/api-management/:id/usage", async (req, res) =>
  res.apiSuccess(await services.apiManagement.history(req.params.id))
);

router.use("/credentials", require("./credentials"));
require("../services/apiMonitor").addMount("/api/admin/core/credentials", [require("./credentials")]);

router.get("/data-transfer", (req, res) => res.apiSuccess(services.dataTransfer.catalog(req)));
router.get("/data-transfer/history", async (req, res) =>
  res.apiSuccess(await services.dataTransfer.history(req, req.query))
);
router.post("/data-transfer/export", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.apiSuccess(await services.dataTransfer.exportBundle(req, req.body?.resources, req.body?.filter));
});
router.post("/data-transfer/preview", async (req, res) =>
  res.apiSuccess(await services.dataTransfer.preview(req, req.body))
);
router.post("/data-transfer/preview-csv", async (req, res) =>
  res.apiSuccess(await services.dataTransfer.previewCsv(req, req.body?.csv))
);
router.post("/data-transfer/:id/apply", async (req, res) =>
  res.apiSuccess(await services.dataTransfer.apply(req, req.params.id))
);

router.get("/trash", async (req, res) => res.apiSuccess(await services.trash.list(req, req.query)));
router.put("/trash/policy/:resource", async (req, res) =>
  res.apiSuccess(await services.trash.savePolicy(req, req.params.resource, req.body?.days))
);
router.post("/trash/batch", async (req, res) => res.apiSuccess(await services.trash.batch(req, req.body)));
router.post("/trash/:resource/:id/restore", async (req, res) => {
  await services.trash.act(req, req.params.resource, req.params.id, "restore");
  res.apiSuccess(null);
});
router.delete("/trash/:resource/:id", async (req, res) => {
  await services.trash.act(req, req.params.resource, req.params.id, "purge");
  res.apiSuccess(null);
});

router.get("/permissions", async (req, res) => {
  const grants = services.permissionEngine.grants();
  return res.apiSuccess({
    grants,
    delegableGrants: grants.filter(grant => services.permissionEngine.can(req.user, grant)),
    roles: await services.permissionEngine.listRoles(),
    effective: services.permissionEngine.effective(req.user)
  });
});

router.post("/permissions/roles", recentAuth, async (req, res) => {
  const role = await services.audit.transaction(
    req,
    item => ({ action: "permission.role_create", resource: "permission", target: item.key, after: item }),
    options => services.permissionEngine.createRole(req.body || {}, req.user._id, options)
  );
  return res.apiSuccess(role, 201);
});
router.patch("/permissions/roles/:key", recentAuth, async (req, res) => {
  const role = await services.audit.transaction(
    req,
    item => ({ action: "permission.role_update", resource: "permission", target: item.key, after: item }),
    options => services.permissionEngine.updateRole(req.params.key, req.body || {}, req.user._id, options)
  );
  return res.apiSuccess(role);
});
router.delete("/permissions/roles/:key", recentAuth, async (req, res) => {
  if (req.user.role !== "admin") throw new AppError(403, "errors.forbidden");
  await services.audit.transaction(
    req,
    { action: "permission.role_delete", resource: "permission", target: req.params.key },
    options => services.trash.discard("core.permission-roles", { key: req.params.key }, req, false, options)
  );
  return res.apiSuccess(null);
});
router.patch("/permissions/users/:id", recentAuth, async (req, res) => {
  validation.objectId(req.params.id);
  if (!Array.isArray(req.body?.roles)) throw new AppError(400, "errors.validation");
  const result = await services.audit.transaction(
    req,
    item => ({ action: "permission.user_roles", resource: "user", target: req.params.id, after: item }),
    options => services.permissionEngine.assignUser(req.params.id, req.body.roles, req.user._id, options)
  );
  return res.apiSuccess(result);
});

router.get("/jobs", async (req, res) => {
  const result = await services.jobQueue.list({
    page: req.query.page,
    limit: req.query.limit,
    status: String(req.query.status || ""),
    name: String(req.query.name || ""),
    q: req.query.q,
    includeTotal: req.query.includeTotal === "1",
    cursor: req.query.cursor,
    mode: req.query.mode,
    archived: req.query.archived === "true"
  });
  return res.apiSuccess({ ...result, handlers: services.jobQueue.registered() });
});

router.post("/jobs/test", async (req, res) => {
  const message = validation.text(req.body?.message, { max: 500 }) || "Background queue test";
  const key = idempotency.headerKey(req);
  const job = await services.jobQueue.enqueue(
    "core.echo",
    { message },
    {
      createdBy: req.user._id,
      maxAttempts: 3,
      ...(key ? { dedupeKey: idempotency.scopedKey("core.echo", req.user._id, key) } : {})
    }
  );
  await services.audit.record(req, {
    action: "job.test_enqueue",
    resource: "job",
    target: job._id
  });
  res.set("Location", "/api/admin/core/jobs/" + job._id);
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(job, 202);
});

router.get("/jobs/:id", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.jobQueue.detail(req.params.id));
});

router.post("/jobs/:id/retry", async (req, res) => {
  validation.objectId(req.params.id);
  const job = await services.jobQueue.retry(req.params.id);
  await services.audit.record(req, {
    action: "job.retry",
    resource: "job",
    target: req.params.id
  });
  return res.apiSuccess(job);
});

const jobArchive = remove => async (req, res) => {
  if (!require("../services/adminPermissions").can(req.user, "jobs.write")) throw new AppError(403, "errors.forbidden");
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.jobQueue.archive(req, req.params.id, remove));
};
router.delete("/jobs/:id", recentAuth, jobArchive(true));
router.post("/jobs/:id/restore", recentAuth, jobArchive(false));

router.post("/jobs/:id/cancel", async (req, res) => {
  validation.objectId(req.params.id);
  const job = await services.jobQueue.cancel(req.params.id);
  await services.audit.record(req, {
    action: "job.cancel",
    resource: "job",
    target: req.params.id
  });
  return res.apiSuccess(job);
});

router.get("/events", async (req, res) => {
  return res.apiSuccess(
    await services.eventBus.list({
      page: req.query.page,
      limit: req.query.limit,
      q: req.query.q,
      includeTotal: req.query.includeTotal === "1",
      name: req.query.name,
      source: req.query.source,
      requestId: req.query.requestId,
      correlationId: req.query.correlationId,
      actor: req.query.actor,
      resourceType: req.query.resourceType,
      resourceId: req.query.resourceId,
      from: req.query.from,
      to: req.query.to
    })
  );
});

router.get("/cache", async (req, res) => {
  return res.apiSuccess(await services.cache.snapshot());
});

// Read-only, bounded in-memory diagnostic history. No cache values or keys
// leave the process; permissionEngine routes GET /core/cache/* to cache.read.
router.get("/cache/monitor", (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(services.cacheMonitoring.snapshot());
});

router.post("/cache/rebuild/preview", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await cacheRebuild.preview(req.user, req.body?.namespace));
});

router.get("/cache/rebuild/receipts/:id", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await cacheRebuild.receipt(req.user, req.params.id));
});

router.post("/cache/rebuild", async (req, res) => {
  if (req.body?.planId !== undefined) {
    const result = await cacheRebuild.apply(req, req.body);
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(result, result.job ? 202 : 200);
  }
  const requestedGroup = req.body?.namespace;
  const namespace = typeof requestedGroup === "string" ? requestedGroup.trim() : "";
  if (requestedGroup !== undefined) {
    if (!namespace) throw new AppError(400, "errors.validation");
    const known = new Set(services.cache.stats().items.map(item => item.namespace));
    if (!known.has(namespace)) throw new AppError(400, "errors.validation");
  }
  const result = namespace ? await services.cache.rebuild(namespace) : await services.cache.rebuildAll();
  await services.audit.record(req, {
    action: "cache.rebuild",
    resource: "cache",
    target: namespace || "all",
    metadata: result
  });
  return res.apiSuccess({
    result,
    stats: services.cache.stats()
  });
});

router.get("/database-explorer/databases", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseExplorer.databases(req.query));
});
router.get("/database-explorer/collections", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseExplorer.collections(req.query));
});

const databaseTransfer = require("../services/databaseTransfer");
router.get("/database-explorer/transfer/catalog", recentAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.apiSuccess(await databaseTransfer.catalog(req));
});
for (const action of ["export", "preview", "apply"]) {
  router.post("/database-explorer/transfer/" + action, recentAuth, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (action === "preview") return res.apiSuccess(await databaseTransfer.preview(req));
    const exporting = action === "export";
    const result = await require("../services/systemTasks").observe(
      {
        kind: exporting ? "database.export" : "database.import",
        title: exporting ? "Database export" : "Database import",
        actor: req.user._id
      },
      report => databaseTransfer[exporting ? "exportBundle" : "apply"](req, undefined, report)
    );
    return res.apiSuccess(result);
  });
}

for (const action of ["open", "upload", "start", "apply"]) {
  router.post("/database-explorer/streams/" + action, recentAuth, async (req, res) => {
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(
      await services.databaseStreams[action](req.user, req.body || {}),
      ["start", "apply"].includes(action) ? 202 : 200
    );
  });
}
router.get("/database-explorer/streams/download", recentAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  return services.databaseStreams.download(req.user, req.query, res);
});

router.get("/database-explorer/profile/history", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseProfile.history(req.user, req.query));
});
router.post("/database-explorer/profile", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  try {
    const result = await services.databaseProfile.sample(req.user, req.body, undefined, controller.signal);
    if (!controller.signal.aborted) return res.apiSuccess(result);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    res.off("close", abort);
  }
});
router.get("/database-explorer/batch/diff", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseBatches.diff(req.user, req.query));
});
router.post("/database-explorer/batch/preview", recentAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseBatches.preview(req.user, req.body), 201);
});
router.get("/database-explorer/jobs", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseJobs.list(req.user, req.query));
});
router.get("/database-explorer/jobs/detail", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseJobs.detail(req.user, req.query));
});
for (const action of ["approve", "reject", "execute", "pause", "resume", "cancel"]) {
  router.post("/database-explorer/jobs/" + action, recentAuth, async (req, res) => {
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.databaseJobs.command(req.user, req.body, action));
  });
}
router.get("/database-explorer/documents", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseDocuments.list(req.query));
});
router.get("/database-explorer/document", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseDocuments.one(req.query));
});
router.get("/database-explorer/recoverable", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseDocuments.recoverable(req.query));
});
router.get("/database-explorer/history", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseDocuments.history(req.query));
});
// Backed-up, explicit whole-collection cleanup; never drops indexes or core-owned models.
const collectionClear = require("../services/databaseCollectionClear");
router.get("/database-explorer/collection-clear/preview", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await collectionClear.preview(req));
});
router.post("/database-explorer/collection-clear/execute", recentAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await collectionClear.execute(req));
});
router.get("/database-explorer/collection-clear/backup/:id", recentAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const filename = await collectionClear.backupPath(req, req.params.id);
  return res.download(filename, "collection-clear-" + req.params.id + ".jsonl.gz");
});
for (const action of ["create", "update", "delete", "restore"]) {
  router.post("/database-explorer/document/" + action, recentAuth, async (req, res) => {
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.databaseDocuments.mutate(req, action), action === "create" ? 201 : 200);
  });
}

// Workbench query and aggregation accept only the restricted DSL.
router.post("/database-explorer/workbench/query", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  try {
    const started = performance.now();
    await services.databaseQueryLibrary.validateRun(req.user, req.body);
    const result = await services.databaseWorkbench.query(req.body, undefined, {
      actor: req.user._id,
      signal: controller.signal
    });
    result.elapsedMs = Math.round(performance.now() - started);
    if (
      !controller.signal.aborted &&
      req.body.remember === true &&
      !req.body.q &&
      (!req.body.page || req.body.page === 1) &&
      (!req.body.cursor || req.body.cursor === "0")
    ) {
      await services.databaseQueryLibrary.remember(req.user, req.body);
    }
    if (!controller.signal.aborted) return res.apiSuccess(result);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    res.off("close", abort);
  }
});
router.get("/database-explorer/workbench/library", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseQueryLibrary.list(req.user, req.query));
});
router.get("/database-explorer/workbench/library/open", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseQueryLibrary.open(req.user, req.query));
});
for (const action of ["save", "rename", "copy", "favorite", "delete", "share"]) {
  router.post("/database-explorer/workbench/library/" + action, recentAuth, async (req, res) => {
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.databaseQueryLibrary.change(req, action));
  });
}
router.post("/database-explorer/workbench/export", recentAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  try {
    const data = await services.databaseQueryLibrary.exportSmall(req, undefined, controller.signal);
    if (!controller.signal.aborted) return res.apiSuccess(data);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    res.off("close", abort);
  }
});
router.post("/database-explorer/workbench/aggregate", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseWorkbench.aggregate(req.body));
});
router.get("/database-explorer/workbench/indexes", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseWorkbench.indexes(req.query));
});
router.post("/database-explorer/workbench/index/preview", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseWorkbench.previewIndex(req.body));
});
for (const action of ["create", "drop"]) {
  router.post("/database-explorer/workbench/index/" + action, recentAuth, async (req, res) => {
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.databaseWorkbench.modify(req, action));
  });
}

// DB5 is strictly read-only: queryPlanner explain and MongoDB index-usage telemetry.
router.post("/database-explorer/advisor/explain", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseAdvisor.explain(req.body));
});
router.get("/database-explorer/advisor/usage", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(
    await services.databaseAdvisor.usage(req.query, undefined, services.databaseIndexSampling.capture)
  );
});

router.get("/database-explorer/advisor/trends", async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseTrends.report(req.query));
});
router.post("/database-explorer/workbench/index/rehearse", recentAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.once("close", abort);
  try {
    const report = await services.databaseIndexLab.rehearse(req, undefined, controller.signal);
    if (!controller.signal.aborted) return res.apiSuccess(report);
  } finally {
    res.off("close", abort);
  }
});

// DB4 guarded workflow: a request, a different approver, then single-use execution.
for (const [path, action] of [
  ["overview", "overview"],
  ["approvals", "list"],
  ["audit", "auditTrail"]
]) {
  router.get("/database-explorer/governance/" + path, async (req, res) => {
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.databaseGovernance[action](req.query, undefined, req.user));
  });
}
router.post("/database-explorer/governance/request", recentAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseGovernance.requestRestore(req), 201);
});
for (const action of ["approve", "reject"]) {
  router.post("/database-explorer/governance/" + action, recentAuth, async (req, res) => {
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.databaseGovernance.decide(req, action));
  });
}
router.post("/database-explorer/governance/execute", recentAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(await services.databaseGovernance.execute(req));
});

router.get("/database-health", async (req, res) => {
  return res.apiSuccess(await services.databaseHealth.inspect({ force: req.query.force === "1" }));
});

router.get("/repair", async (req, res) => res.apiSuccess(await repairCenter.catalog(req)));
router.get("/repair/state", async (req, res) => res.apiSuccess(await repairCenter.snapshot(req)));
router.get("/repair/history", async (req, res) => res.apiSuccess(await repairCenter.history(req, req.query)));
router.get("/repair/runs/:runId", async (req, res) => res.apiSuccess(await repairCenter.detail(req, req.params.runId)));
router.post("/repair/:id/preview", recentAuth, async (req, res) =>
  res.apiSuccess(await repairCenter.preview(req, req.params.id), 201)
);
router.post("/repair/runs/:runId/execute", recentAuth, async (req, res) =>
  res.apiSuccess(await repairCenter.execute(req, req.params.runId, req.body), 202)
);
// Legacy callers must review a persisted plan; a bare POST can no longer mutate data.
router.post("/repair/:id/run", recentAuth, async (req, res) => {
  const center = repairCenter;
  const row = await center.detail(req, req.body?.runId);
  if (row.tool !== req.params.id) throw new AppError(409, "repair_center.stale");
  return res.apiSuccess(await center.execute(req, row.id, { confirmed: req.body.confirmed }), 202);
});

router.get("/modules", async (req, res) => {
  const modules = await services.moduleRegistry.snapshot({
    force: req.query.force === "1"
  });
  return res.apiSuccess({
    ...modules,
    autoRecovery: await services.moduleAutoRecovery.status()
  });
});

router.get("/retention", async (req, res) => {
  return res.apiSuccess(await services.retention.list());
});

router.put("/retention/:key", async (req, res) => {
  if (!services.retention.normalizeDays(req.body?.days, 0)) throw new AppError(400, "errors.validation");
  const audited = await services.audit.record(req, {
    action: "retention.update_requested",
    resource: "retention",
    target: req.params.key,
    metadata: { days: req.body.days }
  });
  if (!audited) throw new AppError(503, "errors.audit_unavailable");
  const item = await services.retention.save(req.params.key, req.body?.days, {
    expectedDays: req.body?.expectedDays,
    expectedRevision: req.body?.expectedRevision
  });
  await services.audit.record(req, {
    action: "retention.update",
    resource: "retention",
    target: item.key,
    metadata: { days: item.days }
  });
  return res.apiSuccess(item);
});

router.post("/retention/:key/preview", async (req, res) => {
  return res.apiSuccess(await require("../services/retentionExecution").preview(req, req.params.key));
});
router.post("/retention/:key/run", async (req, res) => {
  const runner = require("../services/retentionExecution");
  const id = req.body?.previewId || (await runner.preview(req, req.params.key)).id;
  validation.objectId(id);
  return res.apiSuccess(await runner.enqueue(req, req.params.key, id), 202);
});

router.get("/storage/lifecycle", async (req, res) => res.apiSuccess(await lifecycle.snapshot()));
router.post("/storage/lifecycle/plans", async (req, res) =>
  res.apiSuccess(await lifecycle.prepare(req, req.body), 201)
);
router.post("/storage/lifecycle/purge-preview", async (req, res) =>
  res.apiSuccess(await lifecycle.preparePurge(req, req.body), 201)
);
router.post("/storage/lifecycle/:id/run", async (req, res) =>
  res.apiSuccess(await lifecycle.enqueue(req, req.params.id, req.body), 202)
);
router.post("/storage/lifecycle/:id/commit", async (req, res) =>
  res.apiSuccess(await lifecycle.enqueueTransition(req, req.params.id, req.body), 202)
);
router.post("/storage/lifecycle/:id/rollback", async (req, res) =>
  res.apiSuccess(await lifecycle.enqueueTransition(req, req.params.id, req.body, true), 202)
);
router.get("/storage/settings", (req, res) => res.apiSuccess(require("../services/storageS3").settings()));
router.put("/storage/settings", async (req, res) =>
  res.apiSuccess(await services.storageManagement.update(req, req.body))
);
router.post("/storage/test", async (req, res) =>
  res.apiSuccess(await require("../services/storageS3").health(undefined, true))
);
router.get("/storage/copy-preview", async (req, res) => res.apiSuccess(await services.storageManagement.preview()));
router.post("/storage/copy", async (req, res) =>
  res.apiSuccess(await services.storageManagement.enqueue(req, req.body), 202)
);

router.get("/storage", async (req, res) => {
  return res.apiSuccess(await services.storage.stats());
});

router.get("/storage/files", async (req, res) => {
  const namespace = services.storage.namespace(req.query.namespace);
  if (req.query.browse === "1")
    return res.apiSuccess({ namespace, ...(await services.storage.browse(namespace, req.query)) });
  return res.apiSuccess({
    namespace,
    items: await services.storage.list(namespace, { limit: req.query.limit })
  });
});

router.get("/migrations", async (req, res) => {
  return res.apiSuccess(await services.migrations.list());
});

router.post("/migrations/apply", async (req, res) => {
  const items = await services.audit.operation(
    req,
    {
      action: "migration.apply",
      resource: "migration",
      target: String(req.body?.id || "pending")
    },
    () =>
      req.body?.id
        ? services.migrations
            .applyOne(String(req.body.id), { confirmation: String(req.body?.confirmation || "") })
            .then(item => [item])
        : services.migrations.applyPending()
  );
  return res.apiSuccess(items);
});
router.post("/migrations/rollback-last", async (req, res) => {
  const result = await services.audit.operation(
    req,
    {
      action: "migration.rollback",
      resource: "migration",
      target: "last"
    },
    () => services.migrations.rollbackLast({ confirmation: String(req.body?.confirmation || "") })
  );
  return res.apiSuccess(result);
});

router.get("/features", async (req, res) => {
  return res.apiSuccess(await services.featureFlags.list());
});

router.get("/features/:key/preview", async (req, res) =>
  res.apiSuccess(await require("../services/adminWorkspace").feature(req, req.params.key, req.query.userId))
);

router.put("/features/:key", async (req, res) => {
  const expectedRevision = req.body?.expectedRevision;
  let before;
  const item = await services.audit.transaction(
    req,
    value => ({ action: "feature_flag.save", resource: "feature", target: value.key, before, after: value }),
    async options => {
      before = await FeatureFlag.findOne({
        key: req.params.key.trim().toLowerCase(),
        _trash: { $exists: false }
      })
        .session(options.session)
        .lean();
      return services.featureFlags.save({ ...(req.body || {}), key: req.params.key }, req.user._id, {
        ...options,
        expectedRevision
      });
    }
  );
  return res.apiSuccess(item);
});
router.delete("/features/:key", async (req, res) => {
  await require("../services/trash").init();
  await services.audit.transaction(
    req,
    { action: "feature_flag.delete", resource: "feature", target: req.params.key },
    options => services.featureFlags.remove(req.params.key, req, options)
  );
  return res.apiSuccess(null);
});

router.use("/incidents", require("./incidentCenter"));

router.get("/incidents", async (req, res) => {
  return res.apiSuccess(
    await services.incidents.list(
      {
        assignment: req.query.assignment,
        order: req.query.order,
        page: req.query.page,
        limit: req.query.limit,
        status: String(req.query.status || ""),
        severity: String(req.query.severity || ""),
        q: req.query.q,
        module: req.query.module,
        host: req.query.host,
        code: req.query.code,
        from: req.query.from,
        to: req.query.to,
        release: req.query.release,
        group: req.query.group,
        view: req.query.view
      },
      req.user._id,
      req.t
    )
  );
});

router.delete("/incidents/:id", require("../middleware/recentAuth"), async (req, res) => {
  validation.objectId(req.params.id);
  await services.incidents.discard(req, req.params.id);
  res.apiSuccess(null);
});
router.patch("/incidents/:id", async (req, res) => {
  validation.objectId(req.params.id);
  const item = await services.incidents.setStatus(req.params.id, String(req.body?.status || ""), req.user._id);
  await services.audit.record(req, {
    action: "incident.status",
    resource: "incident",
    target: req.params.id,
    metadata: { status: item.status }
  });
  return res.apiSuccess(item);
});

module.exports = router;
