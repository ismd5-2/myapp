"use strict";

const services = require("../services");
const validation = require("../services/validation");
const AppError = require("../services/appError");
const recentAuth = require("../middleware/recentAuth");
const { requireAction } = require("../middleware/adminAction");
const tablePresentation = require("../services/tablePresentation");

const downloadLimit = require("../middleware/rateLimit")({
  scope: "backup-download",
  windowMs: 60000,
  max: 3,
  keyBy: req => String(req.user._id),
  store: "mongo",
  failClosed: true,
  exemptAdmin: false
});

module.exports = function registerBackupsRoutes(router) {
  const library = require("../services/backupLibrary");
  router.get("/backups/library", async (req, res) => res.apiSuccess(await library.page(req)));
  router.get("/backups/library/dashboard", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    return res.apiSuccess(await require("../services/backupMaintenance").dashboard(req));
  });
  router.post("/backups/library/annotation", recentAuth, async (req, res) =>
    res.apiSuccess(await library.annotate(req))
  );
  router.post("/backups/library/bulk", recentAuth, async (req, res) => res.apiSuccess(await library.bulk(req)));
  router.post("/backups/library/retention", recentAuth, async (req, res) =>
    res.apiSuccess(await library.retention(req))
  );
  router.post("/backups/library/contents", recentAuth, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    return res.apiSuccess(await require("../services/backupSelection").preview(req));
  });
  router.get("/backups/library/points", async (req, res) =>
    res.apiSuccess(await require("../services/backupIncremental").list())
  );
  router.post("/backups/library/points", recentAuth, async (req, res) =>
    res.apiSuccess(await require("../services/backupIncremental").execute(req))
  );

  router.get("/backups/upload-policy", async (req, res) =>
    res.apiSuccess(await require("../services/backupTransfer").admissionPolicy())
  );
  router.use("/backups/uploads", (req, res, next) =>
    req.method === "GET" ? next() : require("../middleware/recentAuth")(req, res, next)
  );
  router.get("/backups/uploads", async (req, res) =>
    res.apiSuccess(await require("../services/backupTransfer").listUploads(req.user._id))
  );
  router.post("/backups/uploads", async (req, res) => {
    const result = await require("../services/backupTransfer").create(req.body, req.user._id);
    await services.audit.record(req, { action: "backup.upload_start", resource: "backup", target: result.id });
    return res.apiSuccess(result, 201);
  });
  // Source-only upload prepares a backup-format gzip tar; independent isolated
  // verification, operator approval and code provenance checks remain required.
  router.post("/backups/source-uploads", recentAuth, async (req, res) => {
    const result = await require("../services/backupTransfer").create({ ...req.body, kind: "source" }, req.user._id);
    await services.audit.record(req, { action: "backup.source_upload_start", resource: "backup", target: result.id });
    return res.apiSuccess(result, 201);
  });
  router.get("/backups/uploads/:uploadId", async (req, res) =>
    res.apiSuccess(await require("../services/backupTransfer").status(req.params.uploadId, req.user._id))
  );
  router.put("/backups/uploads/:uploadId", async (req, res) =>
    res.apiSuccess(await require("../services/backupTransfer").append(req.params.uploadId, req.user._id, req.body))
  );
  router.delete("/backups/uploads/:uploadId", async (req, res) =>
    res.apiSuccess(await require("../services/backupTransfer").remove(req.params.uploadId, req.user._id))
  );
  router.post("/backups/uploads/:uploadId/finish", async (req, res) => {
    const result = await services.audit.operation(
      req,
      { action: "backup.upload_import", resource: "backup-upload", target: req.params.uploadId },
      () => require("../services/backupUploadJobs").enqueue(req.params.uploadId, req.user._id)
    );
    return res.apiSuccess(result, 202);
  });
  router.get("/backups/recovery", async (req, res) => {
    const control = require("../services/backupControl");
    await control.watch();
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
    const cursor = req.query.cursor;
    if (cursor !== undefined && (typeof cursor !== "string" || cursor.length > 256))
      throw new AppError(400, "errors.validation");
    const offset = tablePresentation.offset(req.query, limit);
    const pattern = tablePresentation.pattern(req.query.q);
    return res.apiSuccess(await control.history({ limit, cursor, offset, pattern }));
  });
  // BK6: sanitized diagnostics for a recovery job (failure code + step).
  router.get("/backups/recovery/:jobId/diagnostics", async (req, res) => {
    const control = require("../services/backupControl");
    return res.apiSuccess(await control.diagnostics(req.params.jobId));
  });
  async function restorePreview(req) {
    const control = require("../services/backupControl");
    const selected = control.explicitSelection(req.body);
    if (selected.partial) require("../services/backupLibrary").grant(req, "backups.download", "backups.restore");
    return control.plan(req.params.id, selected.scope, selected.components, { includeImpact: true });
  }
  router.post("/backups/:id/plan", async (req, res) => {
    const plan = await restorePreview(req);
    res.set("Cache-Control", "private, no-store");
    return res.apiSuccess(require("../services/backupControl").operatorApproval(plan, req.user._id));
  });
  router.post("/backups/:id/prepare", async (req, res) =>
    res.apiSuccess(await require("../services/backupPreparation").start(req), 202)
  );
  router.get("/backups/:id/prepare/:taskId", async (req, res) =>
    res.apiSuccess(await require("../services/backupPreparation").status(req))
  );
  // Resolve and hash a source reference without creating a backup. The digest
  // is not a provenance proof and this endpoint cannot authorize deployment.
  router.post("/backups/source-resolve", recentAuth, async (req, res) => {
    const resolver = require("../services/backupSourceResolver");
    const reference = req.body?.sourceReference ? String(req.body.sourceReference) : "";
    if (!reference) throw new AppError(400, "errors.validation");
    const stagingRoot = require("../services/backup").BACKUP_ROOT;
    const result = await resolver.withReferenceLease(stagingRoot, async lease => {
      const downloaded = await resolver.resolve({ reference, stagingRoot, assert: lease.assert });
      try {
        lease.assert();
        return { reference: downloaded.reference, ref: downloaded.ref, sha256: downloaded.sha256 };
      } finally {
        await require("node:fs/promises")
          .rm(require("node:path").dirname(downloaded.archive), { recursive: true, force: true })
          .catch(() => {});
      }
    });
    return res.apiSuccess(result);
  });
  // This read-only preview cannot authorize a recovery.
  router.post("/backups/:id/diff", async (req, res) => {
    const plan = await restorePreview(req);
    const target = plan.target?.release?.releaseSha || "";
    res.set("Cache-Control", "private, no-store");
    return res.apiSuccess({
      backupId: plan.backupId,
      scope: plan.scope,
      components: plan.components,
      current: plan.current.releaseSha,
      target,
      targetAvailable: /^[a-f0-9]{40}$/.test(target),
      dataAt: plan.dataAt,
      impact: plan.impact,
      host: plan.host,
      capacity: plan.capacity,
      blockers: plan.blockers,
      allowed: plan.allowed
    });
  });
  router.post("/backups/:id/recover", recentAuth, async (req, res) => {
    const control = require("../services/backupControl");
    if (
      !/^[a-f0-9]{64}$/.test(req.body.digest || "") ||
      !/^[a-f0-9]{40}$/.test(req.body.currentSha || "") ||
      !/^[a-f0-9]{64}$/.test(req.body.previewToken || "")
    )
      throw new AppError(400, "errors.validation");
    const selected = control.explicitSelection(req.body);
    if (selected.partial) require("../services/backupLibrary").grant(req, "backups.download", "backups.restore");
    // Serialize enqueues across processes; never replay an unknown destructive request.
    const result = await require("../services/operationLock").run("recovery-enqueue", async () => {
      const record = { resource: "backup", target: req.params.id };
      const admission = await services.audit.record(
        req,
        { ...record, action: "backup.recovery_requested", metadata: { scope: req.body.scope } },
        { strict: true }
      );
      const job = await control.enqueue(
        req.params.id,
        selected.scope,
        req.body.confirmation,
        req.user._id,
        {
          digest: req.body.digest,
          currentSha: req.body.currentSha,
          token: req.body.previewToken,
          requireBound: true,
          requestKey: req.body.requestKey,
          expiresAt: req.body.expiresAt
        },
        req.body.components ?? null
      );
      await services.audit.record(req, {
        ...record,
        action: "backup.recovery_requested.result",
        metadata: { admissionId: String(admission._id), jobId: job.id, status: job.status }
      });
      return job;
    });
    return res.apiSuccess(result, 202);
  });

  router.get("/backups/overview", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    return res.apiSuccess(await require("../services/recoveryOverview").overview());
  });
  router.post("/backups/disaster-recovery/acceptance", recentAuth, async (req, res) =>
    res.apiSuccess(await require("../services/recoveryEvidence").accept(req))
  );
  router.get("/backups/disaster-recovery/status", async (req, res) =>
    res.apiSuccess(await services.disasterRecovery.status())
  );
  // Source references prepare a backup only. They cannot manufacture their own
  // recovery approval: isolated verification and the ordinary operator-reviewed
  // preview/confirmation are required before the host coordinator is queued.
  router.post("/backups/source-deploy", recentAuth, async (req, res) => {
    const resolver = require("../services/backupSourceResolver");
    const backup = require("../services/backup");
    const sourceReference = req.body?.sourceReference ? String(req.body.sourceReference) : "";
    const expectedSha256 = req.body?.expectedSha256 ?? null;
    const scope = req.body?.scope === "database" ? "database" : "full";
    if (
      !sourceReference ||
      (expectedSha256 !== null && (typeof expectedSha256 !== "string" || !/^[a-f0-9]{64}$/.test(expectedSha256)))
    )
      throw new AppError(400, "errors.validation");
    let result,
      publishedId = null;
    try {
      result = await resolver.withReferenceLease(backup.BACKUP_ROOT, async sourceLease => {
        let resolved;
        try {
          resolved = await resolver.resolve({
            reference: sourceReference,
            stagingRoot: backup.BACKUP_ROOT,
            expectedSha256,
            assert: sourceLease.assert
          });
        } catch (error) {
          if (error.message === "source_checksum_mismatch")
            throw new AppError(409, "admin.backup_source_archive_unsupported");
          throw error;
        }
        let prepared;
        try {
          // This is a consistency check for the running release, not provenance
          // or CI approval. The coordinator still independently checks the image.
          let source;
          const releaseSha = require("../services/releaseIdentity").current().releaseSha;
          try {
            source = await require("../services/backupGitHubSource").normalize({
              archive: resolved.archive,
              sha256: resolved.sha256,
              expectedGitCommit: releaseSha,
              assert: sourceLease.assert
            });
          } catch (error) {
            if (error instanceof AppError && error.i18nKey !== "errors.validation") throw error;
            throw new AppError(409, "admin.backup_source_archive_unsupported");
          }
          if (source.applicationVersion !== require("../package.json").version)
            throw new AppError(409, "admin.backup_source_archive_unsupported");
          // Capture is fenced by both the reference lease and the backup lease.
          let item;
          try {
            item = await backup.create(
              {
                pruneAfter: false,
                reason: "source-deploy:" + sourceReference,
                sourceArchive: source.archive,
                sourceArchiveSha256: source.sha256,
                // Do not wait on this very request in the shared write-drain gate.
                request: req
              },
              { assert: sourceLease.assert }
            );
          } catch (error) {
            // Releasing the outer lease can itself fail and mask this error.
            // Retain the known ID until all cleanup and releases have completed.
            publishedId = error.publishedBackupId || null;
            throw error;
          }
          if (!item.id) throw new AppError(409, "admin.backup_invalid_upload");
          publishedId = item.id;
          prepared = {
            state: "prepared",
            backupId: item.id,
            scope,
            source: {
              reference: resolved.reference,
              ref: resolved.ref,
              sha256: resolved.sha256,
              releaseSha,
              normalizedSha256: source.sha256
            },
            next: "verify_and_preview"
          };
        } finally {
          await require("node:fs/promises")
            .rm(require("node:path").dirname(resolved.archive), { recursive: true, force: true })
            .catch(() => {});
        }
        sourceLease.assert();
        await services.audit.record(req, {
          action: "backup.source_prepare",
          resource: "backup",
          target: prepared.backupId,
          metadata: { scope, sourceReference }
        });
        sourceLease.assert();
        return prepared;
      });
    } catch (error) {
      if (!publishedId || error.publishedBackupId) throw error;
      const uncertain = new AppError(409, "admin.backup_publish_unconfirmed", { id: publishedId }, { cause: error });
      uncertain.publishedBackupId = publishedId;
      throw uncertain;
    }
    return res.apiSuccess(result, 201);
  });
  router.post(
    "/backups/disaster-recovery/drill",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 5, scope: "admin-dr-drill" }),
    async (req, res) => {
      const source = req.body?.source === "offsite" ? "offsite" : "local";
      const backupId = req.body?.backupId ? String(req.body.backupId) : "";
      return res.apiSuccess(
        await services.disasterRecovery.drill({
          source,
          backupId,
          actor: req.user._id,
          request: req,
          scheduled: false
        })
      );
    }
  );

  router.get("/backups/offsite/settings", (req, res) => res.apiSuccess(services.backupOffsite.settings()));
  router.put("/backups/offsite/settings", async (req, res) => {
    const result = await services.backupOffsite.update(req.body);
    await services.audit.record(req, { action: "backup.offsite_settings", resource: "backup" });
    res.apiSuccess(result);
  });
  router.post("/backups/offsite/test", async (req, res) => res.apiSuccess(await services.backupOffsite.test()));
  router.get("/backups/offsite/list", async (req, res) => {
    if (req.query.limit === undefined && req.query.cursor === undefined && req.query.q === undefined)
      return res.apiSuccess(await services.backupOffsite.list());
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
    const cursor = req.query.cursor;
    if (cursor !== undefined && (typeof cursor !== "string" || !cursor || cursor.length > 8192))
      throw new AppError(400, "errors.validation");
    const controller = new AbortController();
    const onClose = () => controller.abort();
    res.once("close", onClose);
    try {
      const query = req.query.q;
      if (query !== undefined && (typeof query !== "string" || query.length > 64))
        throw new AppError(400, "errors.validation");
      return res.apiSuccess(await services.backupOffsite.page({ limit, cursor, q: query, signal: controller.signal }));
    } finally {
      res.off("close", onClose);
    }
  });
  router.post("/backups/offsite/prune", recentAuth, async (req, res) => {
    const keep = validation.integer(req.body.keep, { min: 1, max: 365, fallback: null });
    if (!keep) throw new AppError(400, "errors.validation");
    const result = await require("../services/backupRetentionPlan").execute(req, "offsite", keep);
    if (req.body.preview === true) return res.apiSuccess(result);
    await services.audit.record(req, {
      action: "backup.offsite_prune",
      resource: "backup",
      metadata: { keep, removed: result.removed }
    });
    return res.apiSuccess(result);
  });
  router.post("/backups/offsite/:id/verify", async (req, res) => {
    const result = await services.backupOffsite.verify(req.params.id);
    await services.audit.record(req, {
      action: "backup.offsite_verify",
      resource: "backup",
      target: req.params.id
    });
    return res.apiSuccess(result);
  });
  router.get("/backups/offsite/trash", async (req, res) =>
    res.apiSuccess(await services.backupOffsite.trashList(req, req.query))
  );
  router.post("/backups/offsite/trash/purge", recentAuth, async (req, res) => {
    const result = await services.backupOffsite.trashPurgeBatch(req);
    return res.apiSuccess(result, result.taskId ? 202 : 200);
  });
  router.post("/backups/offsite/trash/:id", recentAuth, async (req, res) =>
    res.apiSuccess(await services.backupOffsite.trashChange(req, req.params.id))
  );
  router.post("/backups/offsite/trash/:id/restore", recentAuth, async (req, res) =>
    res.apiSuccess(await services.backupOffsite.trashChange(req, req.params.id, true))
  );
  router.post("/backups/offsite/trash/:id/purge", recentAuth, async (req, res) =>
    res.apiSuccess(await services.backupOffsite.trashPurge(req, req.params.id))
  );
  router.delete("/backups/offsite/:id", async (req, res) => {
    if (services.backupOffsite.settings().provider === "cloudflare-r2") throw new AppError(409, "errors.validation");
    await services.backupOffsite.remove(req.params.id);
    await services.audit.record(req, {
      action: "backup.offsite_delete",
      resource: "backup",
      target: req.params.id
    });
    return res.apiSuccess(null);
  });
  router.post("/backups/offsite/:id/import", async (req, res) => {
    const result = await services.backupOffsite.importBackup(req.params.id);
    await services.audit.record(req, { action: "backup.offsite_import", resource: "backup", target: req.params.id });
    res.apiSuccess(result);
  });
  router.post("/backups/:id/offsite", async (req, res) => {
    const result = await services.systemTasks.run(
      { kind: "backup_offsite", title: "Upload offsite " + req.params.id, actor: req.user._id },
      task => services.backupOffsite.upload(req.params.id, task)
    );
    await services.audit.record(req, { action: "backup.offsite_upload", resource: "backup", target: req.params.id });
    res.apiSuccess(result);
  });
  router.post("/backups/:id/verify", async (req, res) => {
    const result = await services.systemTasks.run(
      {
        kind: "backup_verify",
        title: "Verify backup " + req.params.id,
        actor: req.user._id,
        metadata: { backupId: req.params.id }
      },
      async task => {
        await task.update({ stage: "backup_verifying" });
        return services.backupVerification.verify(req.params.id);
      }
    );
    await services.audit.record(req, { action: "backup.verify", resource: "backup", target: req.params.id });
    res.apiSuccess(result);
  });
  router.get("/backups/trash-retention", async (req, res) =>
    res.apiSuccess(await require("../services/backupTrashRetention").preview(req, req.query.kind))
  );
  router.get("/backups/trash", async (req, res) =>
    res.apiSuccess(await require("../services/backupTrash").list(req, req.query))
  );
  router.post("/backups/trash/purge", recentAuth, async (req, res) => {
    const result = await require("../services/backupTrash").purgeBatch(req);
    return res.apiSuccess(result, result.taskId ? 202 : 200);
  });
  router.post("/backups/trash/early-purge", requireAction, async (req, res) => {
    const result = await require("../services/backupTrash").purgeBatch(req, true);
    return res.apiSuccess(result, result.taskId ? 202 : 200);
  });
  router.post("/backups/trash/:handle/restore", recentAuth, async (req, res) =>
    res.apiSuccess(await require("../services/backupTrash").recover(req, req.params.handle))
  );
  router.post("/backups/trash/:handle/purge", recentAuth, async (req, res) =>
    res.apiSuccess(await require("../services/backupTrash").purge(req, req.params.handle, req.body?.confirm))
  );
  router.get("/backups/trash/:handle/early-purge-preview", async (req, res) =>
    res.apiSuccess(await require("../services/backupTrash").previewEarlyPurge(req, req.params.handle))
  );
  router.post("/backups/trash/:handle/early-purge", requireAction, async (req, res) =>
    res.apiSuccess(
      await require("../services/backupTrash").earlyPurge(
        req,
        req.params.handle,
        req.body?.confirm,
        req.body?.replacement
      )
    )
  );
  router.get("/backups", async (req, res) => {
    if (req.query.limit === undefined && req.query.cursor === undefined && req.query.page === undefined)
      return res.apiSuccess(await services.backup.list());
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
    const cursor = req.query.cursor;
    if (cursor !== undefined && (typeof cursor !== "string" || !/^[0-9T.Z-]{10,64}$/.test(cursor)))
      throw new AppError(400, "errors.validation");
    const offset = tablePresentation.offset(req.query, limit);
    const pattern = tablePresentation.pattern(req.query.q);
    const filters = ["origin", "sha", "since", "until"].some(key => req.query[key] !== undefined) ? req.query : null;
    const result = await services.backup.page({ limit, cursor, offset, pattern, ...(filters && { filters }) });
    if (req.query.trashAvailability === "1")
      result.items = await require("../services/backupTrash").archiveAvailability(req, result.items);
    return res.apiSuccess(result);
  });
  router.get("/backups/:id/download", recentAuth, downloadLimit, async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const archive = await services.backup.download(req, req.params.id);
    if (!archive) throw new AppError(404, "admin.backup_not_found");
    try {
      if (res.destroyed) return;
      await new Promise((resolve, reject) => {
        const done = error => {
          res.off("close", closed);
          if (error) reject(error);
          else resolve();
        };
        const closed = () => done();
        res.once("close", closed);
        res.download(archive.path, archive.filename, done);
      });
    } finally {
      await archive
        .cleanup()
        .catch(error =>
          services.logger.warn("backup.download_cleanup_failed", { backupId: archive.id, code: error.code })
        );
    }
  });
  router.delete("/backups/:id", recentAuth, async (req, res) =>
    res.apiSuccess(await require("../services/backupTrash").archive(req, req.params.id))
  );
  router.get("/backups/:id/inspect", async (req, res) => {
    const result = await services.backup.inspect(req.params.id);
    result.verification = await require("../services/backupControl").verification(req.params.id);
    if (!result.exists) throw new AppError(404, "admin.backup_not_found");
    return res.apiSuccess(result);
  });
  router.post("/backups/:id/restore", recentAuth, async (req, res) => {
    throw new AppError(409, "admin.backup_use_recovery_workflow");
  });
  router.post("/backups", async (req, res) => {
    let created = null;
    try {
      const backup = await services.systemTasks.run(
        { kind: "backup", title: "Create system backup", actor: req.user._id },
        async task => {
          await task.update({ stage: "backup_exporting" });
          created = await services.backup.create({ request: req });
          await task.update({ stage: "finalizing" });
          return created;
        }
      );
      await services.audit.record(req, {
        action: "backup.create",
        resource: "backup",
        target: backup?.id || backup?.name || "",
        metadata: { id: backup?.id, createdAt: backup?.createdAt }
      });
      return res.apiSuccess(backup, 201, "admin.backup_completed");
    } catch (error) {
      if (!created?.id || error.publishedBackupId) throw error;
      const uncertain = new AppError(409, "admin.backup_publish_unconfirmed", { id: created.id }, { cause: error });
      uncertain.publishedBackupId = created.id;
      throw uncertain;
    }
  });
  router.post("/backups/prune", recentAuth, async (req, res) => {
    const keep = validation.integer(req.body.keep, { min: 1, max: 365, fallback: null });
    if (!keep) throw new AppError(400, "errors.validation");
    const result = await require("../services/backupRetentionPlan").execute(req, "local", keep);
    if (req.body.preview === true) return res.apiSuccess(result);
    const { removed, retained, replacement } = result;
    await services.audit.record(req, {
      action: "backup.prune",
      resource: "backup",
      metadata: { keep, removed, retained, replacement }
    });
    return res.apiSuccess({ removed, retained, replacement });
  });
};
