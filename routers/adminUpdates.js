"use strict";

const services = require("../services");
const validation = require("../services/validation");
const releaseIdentity = require("../services/releaseIdentity");
const AppError = require("../services/appError");
const recentAuth = require("../middleware/recentAuth");
const adminPermissions = require("../services/adminPermissions");

module.exports = function registerUpdatesRoutes(router) {
  router.get(
    "/system/updates/github",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 20, scope: "admin-github-center" }),
    async (req, res) => {
      const { kind = "branches", page = "1" } = req.query;
      if (
        typeof kind !== "string" ||
        !/^(branches|commits|issues|pulls|runs|releases|tags|workflows)$/.test(kind) ||
        typeof page !== "string" ||
        !/^[1-9][0-9]{0,2}$/.test(page) ||
        Number(page) > 100
      )
        throw new AppError(400, "errors.validation");
      return res.apiSuccess(await services.systemUpdates.run("github-center " + kind + " " + page));
    }
  );
  router.post(
    "/system/updates/github/issues",
    recentAuth,
    require("../middleware/rateLimit")({ windowMs: 60000, max: 5, scope: "admin-github-issue" }),
    async (req, res) => {
      if (!require("../services/adminPermissions").can(req.user, "updates.write"))
        throw new AppError(403, "errors.forbidden");
      const title = validation.text(req.body?.title, { min: 1, max: 120 });
      if (!title || Buffer.byteLength(title) > 240) throw new AppError(400, "errors.validation");
      const recorded = await services.audit.record(req, {
        action: "system.github_issue_requested",
        resource: "system",
        target: "github"
      });
      if (!recorded) throw new AppError(503, "errors.service_unavailable");
      return res.apiSuccess(await services.systemUpdates.run("github-center-issue", JSON.stringify({ title })), 201);
    }
  );
  router.get("/system/updates", async (req, res) => {
    return res.apiSuccess(await services.systemUpdates.status());
  });
  router.get(
    "/system/updates/scope/files",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 20, scope: "admin-release-scope" }),
    async (req, res) => {
      if (!require("../services/adminPermissions").can(req.user, "updates.read"))
        throw new AppError(403, "errors.forbidden");
      const { analysis, offset, page, q } = req.query;
      if (typeof analysis !== "string" || !/^[a-f0-9]{64}$/.test(analysis))
        throw new AppError(400, "errors.validation");
      res.set("Cache-Control", "no-store");
      if (page !== undefined) {
        const { limit } = require("../services/apiPagination").parse(req.query, { defaultLimit: 50 });
        const start = require("../services/tablePresentation").offset(req.query, limit);
        if (offset !== undefined || (q !== undefined && (typeof q !== "string" || q.length > 100)))
          throw new AppError(400, "errors.validation");
        const encoded = Buffer.from(q?.trim() || "").toString("base64url") || "-";
        return res.apiSuccess(
          await services.systemUpdates.run(
            "production-scope-table " + analysis + " " + start + " " + limit + " " + encoded
          )
        );
      }
      if (
        typeof offset !== "string" ||
        !/^(0|[1-9][0-9]{0,3})$/.test(offset) ||
        Number(offset) >= 5000 ||
        Number(offset) % 40 !== 0
      )
        throw new AppError(400, "errors.validation");
      return res.apiSuccess(await services.systemUpdates.run("production-scope-files " + analysis + " " + offset));
    }
  );
  router.get(
    "/system/updates/github/config",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 12, scope: "admin-github-config" }),
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      return res.apiSuccess(await services.systemUpdates.readSetup());
    }
  );
  router.get("/system/updates/github/webhooks", async (req, res) =>
    res.apiSuccess(await require("../services/githubWebhook").status())
  );
  router.post(
    "/system/updates/github/webhooks",
    recentAuth,
    require("../middleware/rateLimit")({ windowMs: 60000, max: 4, scope: "admin-github-webhook-setup" }),
    async (req, res) => {
      const permissions = require("../services/adminPermissions");
      if (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
        throw new AppError(403, "errors.forbidden");
      const { secret } = req.body || {};
      if (typeof secret !== "string" || secret.length < 16 || secret.length > 255 || /\s/.test(secret))
        throw new AppError(400, "errors.validation");
      const event = await services.audit.record(req, {
        action: "system.github_webhook_configuration",
        resource: "system",
        target: "github"
      });
      if (!event) throw new AppError(503, "errors.service_unavailable");
      await services.config.set(require("../services/githubWebhook").secretSetting, secret, "string", "", false);
      return res.apiSuccess({ configured: true });
    }
  );
  router.get(
    "/system/updates/github/run/:id",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 16, scope: "admin-github-run" }),
    async (req, res) => {
      if (!/^[1-9][0-9]{0,14}$/.test(req.params.id)) throw new AppError(400, "errors.validation");
      return res.apiSuccess(await services.systemUpdates.run("github-center-run " + req.params.id));
    }
  );
  router.get(
    "/system/updates/github/details",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 18, scope: "admin-github-detail" }),
    async (req, res) => {
      const { kind, base, head, number, page = "1", revision = "" } = req.query;
      let input;
      if (kind === "compare") {
        const ref = /^[A-Za-z0-9][A-Za-z0-9_./-]{0,139}$/;
        if (typeof base === "string" && typeof head === "string" && ref.test(base) && ref.test(head))
          input = { kind, base, head };
      } else if (
        kind === "pull" &&
        typeof number === "string" &&
        /^[1-9][0-9]{0,9}$/.test(number) &&
        Number(number) <= 1000000000 &&
        typeof page === "string" &&
        /^[1-9][0-9]{0,2}$/.test(page) &&
        Number(page) <= 150 &&
        typeof revision === "string" &&
        /^(?:[a-f0-9]{40})?$/.test(revision)
      )
        input = { kind, number: Number(number), page: Number(page), revision };
      if (!input) throw new AppError(400, "errors.validation");
      return res.apiSuccess(await services.systemUpdates.run("github-center-detail", JSON.stringify(input)));
    }
  );
  router.post(
    "/system/updates/github/actions",
    recentAuth,
    require("../middleware/rateLimit")({ windowMs: 60000, max: 8, scope: "admin-github-action" }),
    async (req, res) => {
      if (!require("../services/adminPermissions").can(req.user, "updates.write"))
        throw new AppError(403, "errors.forbidden");
      const { action, branch, base, sha, head, title, number, body, runId, runAttempt, runSha } = req.body || {};
      if (
        ![
          "branch_create",
          "draft_pr",
          "issue_close",
          "issue_reopen",
          "issue_comment",
          "run_rerun_failed",
          "run_cancel"
        ].includes(action)
      )
        throw new AppError(400, "errors.validation");
      const run = action === "run_rerun_failed" || action === "run_cancel";
      if (
        run &&
        (!Number.isSafeInteger(runId) ||
          runId < 1 ||
          !Number.isInteger(runAttempt) ||
          runAttempt < 1 ||
          runAttempt > 9999 ||
          typeof runSha !== "string" ||
          !/^[a-f0-9]{40}$/.test(runSha))
      )
        throw new AppError(400, "errors.validation");
      const input = JSON.stringify(
        run ? { action, runId, runAttempt, runSha } : { action, branch, base, sha, head, title, number, body }
      );
      if (Buffer.byteLength(input) > 8192) throw new AppError(400, "errors.validation");
      const recorded = await services.audit.record(req, {
        action: "system.github_action_requested",
        resource: "system",
        target: "github",
        metadata: { operation: action }
      });
      if (!recorded) throw new AppError(503, "errors.service_unavailable");
      try {
        return res.apiSuccess(await services.systemUpdates.run("github-center-action", input));
      } catch (error) {
        if (run && error.message === "github_workflow_state_changed")
          throw new AppError(409, "github_center.run_changed");
        throw error;
      }
    }
  );
  router.post(
    "/system/updates/check",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 6, scope: "admin-updates-check" }),
    async (req, res) => {
      if (!require("../services/adminPermissions").can(req.user, "updates.write"))
        throw new AppError(403, "errors.forbidden");
      const data = await services.systemUpdates.check();
      await services.audit.record(req, {
        action: "system.update_check",
        resource: "system",
        target: "updates",
        metadata: {
          updateAvailable: data.updateAvailable === true,
          ahead: data.behind ?? null,
          state: data.release?.state,
          reason: data.release?.reason,
          baselineSha: data.release?.analysis?.baselineSha,
          targetSha: data.release?.remoteSha,
          analysisHash: data.release?.analysis?.analysisHash
        }
      });
      return res.apiSuccess(data);
    }
  );
  router.get(
    "/system/updates/ci/registry",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 20, scope: "admin-ci-registry" }),
    async (req, res) => {
      if (!require("../services/adminPermissions").can(req.user, "updates.read"))
        throw new AppError(403, "errors.forbidden");
      const { priority = "", page = "1", query = "", limit = "50" } = req.query;
      const pageSize = validation.integer(limit, { min: 1, max: 100 });
      if (
        typeof priority !== "string" ||
        !["", "P0", "P1", "P2"].includes(priority) ||
        typeof page !== "string" ||
        !/^[1-9][0-9]{0,2}$/.test(page) ||
        typeof query !== "string" ||
        query.length > 100 ||
        typeof limit !== "string" ||
        !/^[1-9][0-9]{0,2}$/.test(limit) ||
        pageSize === null
      )
        throw new AppError(400, "errors.validation");
      return res.apiSuccess(
        require("../services/ciEconomy").registry({ priority, page: Number(page), query, pageSize })
      );
    }
  );
  router.get(
    "/system/updates/ci/coordinator",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 6, scope: "admin-ci-coordinator" }),
    async (req, res) => {
      if (!require("../services/adminPermissions").can(req.user, "updates.read"))
        throw new AppError(403, "errors.forbidden");
      res.set("Cache-Control", "no-store");
      return res.apiSuccess(await require("../services/ciCoordinator").observed());
    }
  );
  router.get(
    "/system/updates/ci/cost",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 3, scope: "admin-ci-cost" }),
    async (req, res) => {
      if (!require("../services/adminPermissions").can(req.user, "updates.read"))
        throw new AppError(403, "errors.forbidden");
      const { budget = "0" } = req.query;
      if (typeof budget !== "string" || !/^(0|[1-9][0-9]{0,5})$/.test(budget))
        throw new AppError(400, "errors.validation");
      return res.apiSuccess(await require("../services/ciEconomy").report(Number(budget)));
    }
  );
  router.get(
    "/system/updates/ci",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 6, scope: "admin-ci-status" }),
    async (req, res) => res.apiSuccess(await services.systemUpdates.ciStatus())
  );
  router.post(
    "/system/updates/ci",
    require("../middleware/recentAuth"),
    require("../middleware/rateLimit")({ windowMs: 60000, max: 2, scope: "admin-ci-run" }),
    async (req, res) => {
      if (req.body?.confirm !== "FULL_CI") throw new AppError(400, "errors.validation");
      const { retry } = req.body;
      if (
        retry !== undefined &&
        (!Number.isSafeInteger(retry?.runId) ||
          retry.runId < 1 ||
          retry.runId > 999999999999999 ||
          !Number.isInteger(retry.attempt) ||
          retry.attempt < 1 ||
          retry.attempt > 9999)
      )
        throw new AppError(400, "errors.validation");
      const confirmed = await services.audit.record(req, {
        action: "system.full_ci_request_confirmed",
        resource: "system",
        target: releaseIdentity.current().releaseSha || "",
        metadata: {
          confirmation: "FULL_CI",
          ...(retry ? { retryRunId: retry.runId, retryAttempt: retry.attempt } : {})
        }
      });
      if (!confirmed) throw new AppError(503, "errors.audit_unavailable");
      const result = await services.systemUpdates.ciTrigger({ retry });
      await services.audit.record(req, {
        action: "system.full_ci_requested",
        resource: "system",
        target: result.fullCi?.sha || "",
        metadata: { started: result.started === true, runId: result.fullCi?.runId || null }
      });
      return res.apiSuccess(result, result.started ? 202 : 200);
    }
  );
  router.get("/system/updates/github-app", async (req, res) => {
    const permissions = require("../services/adminPermissions");
    if (!permissions.can(req.user, "updates.read") || !permissions.can(req.user, "secrets.read"))
      throw new AppError(403, "errors.forbidden");
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await require("../services/githubAppConfig").read());
  });
  router.get(
    "/system/updates/repositories",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 20, scope: "admin-production-repositories" }),
    async (req, res) => {
      const permissions = require("../services/adminPermissions");
      if (!permissions.can(req.user, "updates.read") || !permissions.can(req.user, "secrets.read"))
        throw new AppError(403, "errors.forbidden");
      const { source = "active", page = "1", repositoryId } = req.query;
      const actor = String(req.user._id);
      if (
        !["active", "draft"].includes(source) ||
        !/^[a-f0-9]{24}$/.test(actor) ||
        typeof page !== "string" ||
        !/^[1-9][0-9]{0,2}$/.test(page) ||
        (repositoryId !== undefined &&
          (page !== "1" || typeof repositoryId !== "string" || !/^[1-9][0-9]{0,15}$/.test(repositoryId)))
      )
        throw new AppError(400, "errors.validation");
      if (
        source === "draft" &&
        (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
      )
        throw new AppError(403, "errors.forbidden");
      const command = ["production-repositories", source, actor, page];
      if (repositoryId) command.push(repositoryId);
      res.set("Cache-Control", "no-store");
      return res.apiSuccess(await services.systemUpdates.run(command.join(" ")));
    }
  );
  router.get("/system/updates/repository-source", async (req, res) => {
    const permissions = require("../services/adminPermissions");
    if (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
      throw new AppError(403, "errors.forbidden");
    const actor = String(req.user._id);
    if (!/^[a-f0-9]{24}$/.test(actor)) throw new AppError(400, "errors.validation");
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.systemUpdates.run("production-source read " + actor));
  });
  router.post(
    "/system/updates/repository-source",
    recentAuth,
    require("../middleware/rateLimit")({ windowMs: 60000, max: 8, scope: "admin-production-repository-source" }),
    async (req, res) => {
      const permissions = require("../services/adminPermissions");
      if (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
        throw new AppError(403, "errors.forbidden");
      const { action, operationId, revision, source, repositoryId, selection } = req.body || {};
      const actor = String(req.user._id);
      if (
        !/^[a-f0-9]{24}$/.test(actor) ||
        !["save", "discard", "verify-current", "prepare-transition", "check-destination", "check-actions"].includes(
          action
        ) ||
        typeof operationId !== "string" ||
        !/^[a-f0-9]{32}$/.test(operationId) ||
        !Number.isSafeInteger(revision) ||
        revision < 0 ||
        revision > 9999999999 ||
        (["prepare-transition", "check-destination", "check-actions"].includes(action) && revision < 1)
      )
        throw new AppError(400, "errors.validation");

      const command =
        action === "verify-current"
          ? ["production-source", action, actor, operationId]
          : ["production-source", action, actor, revision, operationId];
      if (action === "save") {
        if (
          !["active", "draft"].includes(source) ||
          typeof repositoryId !== "string" ||
          !/^[1-9][0-9]{0,15}$/.test(repositoryId) ||
          typeof selection !== "string" ||
          !/^[a-f0-9]{64}$/.test(selection)
        )
          throw new AppError(400, "errors.validation");
        command.push(source, repositoryId, selection);
      }
      const recorded = await services.audit.record(req, {
        action: "system.repository_source_requested",
        resource: "system",
        target: operationId,
        metadata: { operation: action, ...(action === "save" ? { repositoryId } : {}), revision }
      });
      if (!recorded) throw new AppError(503, "errors.service_unavailable");
      const result = await services.systemUpdates.run(command.join(" "));
      await services.audit.record(req, {
        action: "system.repository_source_completed",
        resource: "system",
        target: operationId,
        metadata: {
          operation: action,
          revision: result.revision,
          ...(action === "check-actions" ? { actionsStatus: result.transition?.actions?.status || null } : {})
        }
      });
      res.set("Cache-Control", "no-store");
      return res.apiSuccess(result);
    }
  );
  router.post(
    "/system/updates/github-app",
    recentAuth,
    require("../middleware/rateLimit")({ windowMs: 60000, max: 6, scope: "admin-github-app" }),
    async (req, res) => {
      const permissions = require("../services/adminPermissions");
      if (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
        throw new AppError(403, "errors.forbidden");
      const service = require("../services/githubAppConfig");
      const input = service.validate(req.body);
      const recorded = await services.audit.record(req, {
        action: "system.github_app_requested",
        resource: "system",
        target: input.operationId,
        metadata: { operation: input.action, revision: input.revision }
      });
      if (!recorded) throw new AppError(503, "errors.service_unavailable");
      const result = await service.write(input, String(req.user._id));
      await services.audit.record(req, {
        action: "system.github_app_completed",
        resource: "system",
        target: input.operationId,
        metadata: { operation: input.action, revision: result.revision }
      });
      res.set("Cache-Control", "no-store");
      return res.apiSuccess(result);
    }
  );
  router.get("/system/updates/profiles", async (req, res) => {
    const permissions = require("../services/adminPermissions");
    if (!permissions.can(req.user, "updates.read") || !permissions.can(req.user, "secrets.read"))
      throw new AppError(403, "errors.forbidden");
    res.set("Cache-Control", "no-store");
    return res.apiSuccess(await services.systemUpdates.run("production-profiles preview"));
  });
  router.post("/system/updates/profiles", recentAuth, async (req, res) => {
    const permissions = require("../services/adminPermissions");
    if (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
      throw new AppError(403, "errors.forbidden");
    if (req.body?.confirm !== "PRODUCTION_PROFILE_CLEANUP") throw new AppError(400, "errors.validation");
    const recorded = await services.audit.record(req, {
      action: "system.production_profiles_cleanup_requested",
      resource: "system",
      target: "public",
      metadata: { scope: "public" }
    });
    if (!recorded) throw new AppError(503, "errors.service_unavailable");
    return res.apiSuccess(await services.systemUpdates.run("production-profiles cleanup"));
  });
  router.post(
    "/system/updates/setup",
    recentAuth,
    require("../middleware/rateLimit")({ windowMs: 60000, max: 4, scope: "admin-update-setup" }),
    async (req, res) => {
      const permissions = require("../services/adminPermissions");
      if (!permissions.can(req.user, "updates.write") || !permissions.can(req.user, "secrets.write"))
        throw new AppError(403, "errors.forbidden");
      const { repository, action, confirm, candidateId, requestId, operationId, restoreRevision, sourceRevision } =
        req.body || {};
      const actor = String(req.user._id);
      const fresh = ["stage", "check", "replace", "restore"].includes(action);
      const dispatch = fresh || action === "retry";
      if (
        typeof repository !== "string" ||
        !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/.test(repository) ||
        !["stage", "check", "replace", "restore", "retry", "activate", "cancel"].includes(action) ||
        (!fresh &&
          (typeof candidateId !== "string" ||
            !/^(?:ISMD5|QUANGIT)_PROD_(?:PUBLIC_)?[A-F0-9]{16}_$/.test(candidateId))) ||
        (operationId !== undefined && (typeof operationId !== "string" || !/^[a-f0-9]{32}$/.test(operationId))) ||
        (dispatch && (typeof requestId !== "string" || !/^[a-f0-9]{32}$/.test(requestId))) ||
        (action === "restore" &&
          (!Number.isSafeInteger(restoreRevision) || restoreRevision < 0 || restoreRevision > 9999999999)) ||
        (sourceRevision !== undefined &&
          (!["stage", "restore"].includes(action) ||
            !/^[a-f0-9]{24}$/.test(actor) ||
            !Number.isSafeInteger(sourceRevision) ||
            sourceRevision < 1 ||
            sourceRevision > 9999999999)) ||
        confirm !== "PRODUCTION_SETUP"
      )
        throw new AppError(400, "errors.validation");
      const recorded = await services.audit.record(req, {
        action: "system.production_setup_requested",
        resource: "system",
        target: repository,
        metadata: {
          operation: action,
          candidateId: fresh ? null : candidateId,
          requestId: dispatch ? requestId : null,
          ...(action === "restore" ? { restoreRevision } : {}),
          ...(sourceRevision !== undefined ? { sourceRevision } : {})
        }
      });
      if (!recorded) throw new AppError(503, "errors.service_unavailable");
      const command = ["production-setup", action, repository];
      if (!fresh) command.push(candidateId);
      if (dispatch) command.push(requestId);
      else if (operationId) command.push(operationId);
      if (action === "restore") command.push(restoreRevision);
      if (sourceRevision !== undefined) command.push(actor, sourceRevision);
      const started = Date.now();
      let result;
      try {
        result = await services.systemUpdates.productionAction(command.join(" "));
      } catch (error) {
        await services.audit.record(req, {
          action: "system.production_setup_failed",
          resource: "system",
          target: repository,
          metadata: {
            operation: action,
            candidateId: fresh ? null : candidateId,
            requestId: dispatch ? requestId : null,
            durationMs: Date.now() - started,
            reason: error.vars?.reason || "update_management.reasons.host_operation_failed"
          }
        });
        throw error;
      }
      await services.audit.record(req, {
        action: "system.production_setup_completed",
        resource: "system",
        target: repository,
        metadata: {
          operation: action,
          status: result.setup.status,
          candidateId: result.setup.candidateId,
          runId: result.setup.runId,
          runUrl: result.setup.runId
            ? "https://github.com/" + repository + "/actions/runs/" + result.setup.runId
            : null,
          attempt: result.setup.attempt,
          reason: result.setup.setupError?.reason || null,
          durationMs: Date.now() - started
        }
      });
      res.set("Cache-Control", "no-store");
      return res.apiSuccess(result, dispatch && result.setup.status !== "active" ? 202 : 200);
    }
  );
  router.get("/system/updates/center", async (req, res) => {
    if (!adminPermissions.can(req.user, "updates.read")) throw new AppError(403, "errors.forbidden");
    res.set("Cache-Control", "no-store");
    const data = await require("../services/releaseCenter").snapshot(req.query);
    return res.apiSuccess({
      ...data,
      canAnalyze: req.user.role === "admin" && adminPermissions.can(req.user, "updates.write")
    });
  });
  for (const action of ["policy", "advice"]) {
    router.post(
      "/system/updates/center/" + action,
      require("../middleware/recentAuth"),
      require("../middleware/rateLimit")({ windowMs: 60000, max: 3, scope: "admin-updates-center-" + action }),
      async (req, res) => {
        if (!adminPermissions.can(req.user, "updates.write")) throw new AppError(403, "errors.forbidden");
        res.set("Cache-Control", "no-store");
        const center = require("../services/releaseCenter");
        return res.apiSuccess(await (action === "policy" ? center.save(req) : center.analyze(req)));
      }
    );
  }
  router.post(
    "/system/updates/deploy",
    require("../middleware/recentAuth"),
    require("../middleware/rateLimit")({ windowMs: 60000, max: 2, scope: "admin-updates-deploy" }),
    async (req, res) => {
      if (!require("../services/adminPermissions").can(req.user, "updates.write"))
        throw new AppError(403, "errors.forbidden");
      const sha = req.body?.sha;
      if (req.body?.confirm !== "DEPLOY" || typeof sha !== "string" || !/^[a-f0-9]{40}$/.test(sha))
        throw new AppError(400, "errors.validation");
      const recorded = await services.audit.record(req, {
        action: "system.deploy_confirmed",
        resource: "system",
        target: sha,
        metadata: { baselineSha: releaseIdentity.current().releaseSha }
      });
      if (!recorded) throw new AppError(503, "errors.service_unavailable");
      const result = await services.systemUpdates.trigger("deploy", sha);
      await services.audit.record(req, {
        action: "system.deploy_requested",
        resource: "system",
        target: result?.job?.sha || result?.job?.target || sha,
        metadata: {
          admissionId: String(recorded._id),
          baselineSha: recorded.metadata?.baselineSha || "",
          jobId: result?.job?.id || result?.job?.runId || "",
          ...(Number.isSafeInteger(result?.job?.repositoryId) ? { repositoryId: result.job.repositoryId } : {}),
          ...(Number.isSafeInteger(result?.job?.attempt) ? { runAttempt: result.job.attempt } : {}),
          correlationId: /^[a-f0-9]{24}$/.test(result?.job?.correlation || "") ? result.job.correlation : "",
          started: result?.started === true
        }
      });
      return res.apiSuccess(result, result?.started === true ? 202 : 200);
    }
  );
  router.get(
    "/system/updates/rollback/:commit/check",
    require("../middleware/rateLimit")({ windowMs: 60000, max: 8, scope: "admin-updates-rollback-check" }),
    async (req, res) => {
      if (!adminPermissions.can(req.user, "updates.write")) throw new AppError(403, "errors.forbidden");
      const commit = (req.params.commit || "").toLowerCase();
      if (!/^[a-f0-9]{40}$/.test(commit)) throw new AppError(400, "errors.validation");
      res.set("Cache-Control", "no-store");
      return res.apiSuccess(await services.systemUpdates.checkRollback(commit));
    }
  );
  router.post(
    "/system/updates/rollback",
    require("../middleware/recentAuth"),
    require("../middleware/rateLimit")({ windowMs: 60000, max: 2, scope: "admin-updates-rollback" }),
    async (req, res) => {
      if (!adminPermissions.can(req.user, "updates.write")) throw new AppError(403, "errors.forbidden");
      const commit = validation.text(req.body?.commit, { min: 40, max: 40 });
      if (!commit || !/^[0-9a-f]{40}$/i.test(commit) || req.body?.confirm !== "ROLLBACK")
        throw new AppError(400, "errors.validation");
      if (
        req.body.baselineSha !== undefined &&
        (!/^[0-9a-f]{40}$/.test(req.body.baselineSha) || req.body.baselineSha !== releaseIdentity.current().releaseSha)
      )
        throw new AppError(409, "update_management.reasons.rollback_context_changed");
      const confirmed = await services.audit.record(req, {
        action: "system.rollback_confirmed",
        resource: "system",
        target: commit.toLowerCase(),
        metadata: { baselineSha: releaseIdentity.current().releaseSha }
      });
      if (!confirmed) throw new AppError(503, "errors.service_unavailable");
      let result;
      try {
        result = await services.systemUpdates.trigger("rollback", commit);
      } catch (error) {
        await services.audit.record(req, {
          action: "system.rollback_blocked",
          resource: "system",
          target: commit.toLowerCase(),
          metadata: { admissionId: String(confirmed._id), reason: error.diagnosticCode || "HOST_OPERATION_FAILED" }
        });
        throw error;
      }
      await services.audit.record(req, {
        action: "system.rollback_requested",
        resource: "system",
        target: commit.toLowerCase(),
        metadata: {
          admissionId: String(confirmed._id),
          baselineSha: confirmed.metadata?.baselineSha || "",
          jobId: result?.job?.id || "",
          started: result?.started === true
        }
      });
      return res.apiSuccess(result, result?.started === true ? 202 : 200);
    }
  );
};
