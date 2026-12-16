"use strict";
const express = require("express");
const path = require("node:path");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const permissions = require("../services/adminPermissions");
const recentAuth = require("../middleware/recentAuth");
const { requireAction } = require("../middleware/adminAction");
const rateLimit = require("../middleware/rateLimit");
const editor = require("../services/codeEditor");
const liveAccess = require("../services/codeEditorAccess");
const publisher = require("../services/codeEditorPublish");
const studio = require("../services/workflowStudio");
const selected = require("../services/ciSelection");
const economy = require("../services/ciEconomy");
const tools = require("../services/codeEditorTools");
const preview = require("../services/codeEditorPreview");
const previewSetup = require("../services/codeEditorPreviewSetup");
const audit = require("../services/audit");
const AppError = require("../services/appError");
const router = express.Router();
const xtermRoot = path.resolve(path.dirname(require.resolve("@xterm/xterm")), "..");
const fitRoot = path.resolve(path.dirname(require.resolve("@xterm/addon-fit")), "..");

router.use(auth, admin, (req, res, next) => {
  // Express mount paths are case-insensitive; keep this boundary independent of URL spelling.
  if (!permissions.can(req.user, "layout.code")) return res.apiError(403, "errors.forbidden");
  next();
});
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.use("/terminal-vendor/xterm", express.static(xtermRoot, { dotfiles: "deny", fallthrough: false }));
router.use("/terminal-vendor/fit", express.static(fitRoot, { dotfiles: "deny", fallthrough: false }));
const editorVendor = require("../services/codeEditorVendor");
router.use(
  "/vendor",
  async (_req, _res, next) => {
    try {
      await editorVendor.ensure();
      next();
    } catch (error) {
      next(error);
    }
  },
  express.static(editorVendor.directory, { dotfiles: "deny", fallthrough: false })
);
router.use(rateLimit({ windowMs: 60000, max: 90, scope: "code-editor" }));
const owner = req => String(req.user._id);
router.use(async (req, _res, next) => {
  const branch = req.get("X-Editor-Branch");
  if (!branch) return next();
  return editor.withBranch(owner(req), branch, next);
});
router.get("/git/branches", async (req, res) => res.apiSuccess(await editor.listBranches(owner(req))));
router.get("/", async (req, res) =>
  res.apiSuccess({
    entries: await editor.entries(owner(req), String(req.query.path || "")),
    maxFile: req.user.role === "admin" ? 0 : editor.MAX_FILE,
    maxUpload: req.user.role === "admin" ? 0 : editor.MAX_UPLOAD
  })
);
function studioLevel(req) {
  const level = ["off", "read", "draft", "review", "operate"].indexOf(process.env.CI_STUDIO_MODE || "operate");
  if (level < 1 || req.user.role !== "admin" || !permissions.can(req.user, "updates.read"))
    throw new AppError(403, "errors.forbidden");
  return level;
}
router.get("/workflows", async (req, res) => {
  const level = studioLevel(req);
  const source = await economy.currentSource();
  const index = await editor.workflowIndex(owner(req), { details: req.query.details === "1" });
  res.apiSuccess({
    ...index,
    level,
    repository: source.repository,
    repositoryId: source.repositoryId,
    generation: source.generation,
    runtimeSha: process.env.RELEASE_SHA || ""
  });
});
router.get("/workflows/cases", async (req, res) => {
  studioLevel(req);
  if (!selected.selectable(req.query.file)) throw new AppError(400, "errors.validation");
  res.apiSuccess(await editor.workflowCases(owner(req), req.query.file, process.env.RELEASE_SHA));
});
router.post("/workflows/inspect", (req, res) => {
  studioLevel(req);
  if (typeof req.body?.content !== "string") throw new AppError(400, "errors.validation");
  res.apiSuccess(studio.inspect(req.body.content));
});
router.get("/publication", async (req, res) => {
  const data = await publisher.status(owner(req), { live: true });
  publisher.watch(owner(req), data);
  res.apiSuccess(data);
});
router.get("/publication/log", async (req, res) =>
  res.apiSuccess(
    await publisher.log(
      owner(req),
      String(req.query.phase || "checks"),
      String(req.query.offset || "0"),
      String(req.query.id || "")
    )
  )
);
router.get("/publication/history", async (req, res) => res.apiSuccess(await publisher.history(owner(req))));
router.get("/publication/identity", async (req, res) =>
  res.apiSuccess({ baseSha: await editor.workspaceBase(owner(req)), runtimeSha: process.env.RELEASE_SHA || "" })
);
router.get("/publication/target", async (req, res) => {
  if (!permissions.can(req.user, "updates.write")) return res.apiError(403, "errors.forbidden");
  res.apiSuccess(await publisher.target());
});
router.get("/git/diff", async (req, res) => res.apiSuccess(await editor.diff(owner(req), req.query.path)));
router.get("/git/blame", async (req, res) =>
  res.apiSuccess(await editor.blame(owner(req), req.query.path, Number(req.query.start ?? 1)))
);
router.get("/git/history", async (req, res) => res.apiSuccess(await tools.history()));
router.get("/tools", async (req, res) => {
  if (!permissions.can(req.user, "system.write")) return res.apiError(403, "errors.forbidden");
  const data = await tools.state(owner(req));
  if (data.status === "running") tools.watch(owner(req));
  res.apiSuccess(data);
});
router.get("/preview", async (req, res) => res.apiSuccess(await preview.settings(req.user, req.authSessionId)));
router.get("/diagnostics/draft", async (req, res) =>
  res.apiSuccess(
    await editor.scanDraft(owner(req), req.query.folder || "", Number(req.query.cursor || 0), requestSignal(res))
  )
);
router.get("/diagnostics/report", async (req, res) => {
  if (req.query.id !== undefined && (typeof req.query.id !== "string" || !/^[a-f0-9]{24}$/.test(req.query.id)))
    return res.apiError(400, "errors.bad_request");
  const ci = req.query.ci === "1";
  if (ci && !permissions.can(req.user, "updates.read")) return res.apiError(403, "errors.forbidden");
  res.apiSuccess(await editor.reportDiagnostics(owner(req), req.query.id, ci));
});
router.get("/changes", async (req, res) => res.apiSuccess(await publisher.changes(owner(req))));
router.get("/sync-status", async (req, res) => res.apiSuccess(await editor.syncStatus(owner(req))));
router.get("/file", async (req, res) => res.apiSuccess(await editor.read(owner(req), req.query.path)));
router.get("/checkpoints", async (req, res) => res.apiSuccess(await editor.checkpoints(owner(req))));
router.get("/library", async (req, res) => res.apiSuccess(await editor.library(owner(req))));
router.get("/history", async (req, res) => res.apiSuccess(await editor.history(owner(req), req.query.path)));
router.get("/version", async (req, res) =>
  res.apiSuccess(await editor.version(owner(req), req.query.path, req.query.id))
);
function requestSignal(res) {
  const control = new AbortController();
  res.once("close", () => control.abort());
  return control.signal;
}
router.get("/search", async (req, res) => {
  const mode = req.query.mode ?? "content";
  if (!["content", "path"].includes(mode)) return res.apiError(400, "errors.bad_request");
  if (
    [req.query.matchCase, req.query.word, req.query.regex].some(
      value => value !== undefined && !["0", "1"].includes(value)
    )
  )
    return res.apiError(400, "errors.bad_request");
  res.apiSuccess(
    await editor.search(owner(req), req.query.q, mode, {
      matchCase: req.query.matchCase === "1",
      word: req.query.word === "1",
      regex: req.query.regex === "1",
      folder: req.query.folder,
      exclude: req.query.exclude,
      signal: requestSignal(res),
      cursor: req.query.cursor
    })
  );
});
router.get("/metadata", async (req, res) => res.apiSuccess(await editor.metadata(owner(req), req.query.path)));
router.get("/download", async (req, res) => {
  const bytes = await editor.download(owner(req), req.query.path);
  res.attachment(path.basename(req.query.path)).type("application/octet-stream").send(bytes);
});
router.get("/export", requireAction, async (req, res) => {
  const archive = await audit.operation(
    req,
    {
      action: "code-editor.export",
      resource: "code-editor",
      target: owner(req)
    },
    () => editor.archive(owner(req))
  );
  res.attachment("code-workspace.zip").type("application/zip").send(archive);
});
for (const action of ["check", "format"])
  router.post("/" + action, async (req, res) => res.apiSuccess(await editor.analyze(req.body, action === "format")));
router.post("/project", rateLimit({ windowMs: 60000, max: 35, scope: "editor-project" }), async (req, res) =>
  res.apiSuccess(await editor.projectLookup(owner(req), req.body || {}, requestSignal(res)))
);
const verifiedDevice = req => String(req.adminActionContext?.device || "");
router.get("/session", async (req, res) => res.apiSuccess(await editor.sessionInfo(owner(req), verifiedDevice(req))));
// Unload may outlive a recent-auth challenge. This only revokes this page's
// existing view grants for its own authenticated workspace and session.
router.post("/preview/leave", async (req, res) => {
  const closed = preview.leave(req.user, req.authSessionId, req.body?.client);
  await audit.record(req, { action: "code-editor.preview.leave", resource: "code-editor", target: owner(req) });
  res.apiSuccess(closed);
});
router.use(recentAuth);
router.post(
  "/assistant/:operation",
  requireAction,
  rateLimit({ windowMs: 60000, max: 24, scope: "editor-assistant", keyBy: req => owner(req) }),
  async (req, res) => {
    const op = req.params.operation;
    if (req.user.role !== "admin" || !["review", "send", "select", "reject"].includes(op))
      return res.apiError(403, "errors.forbidden");
    const logged = await audit.record(req, {
      action: "code-editor.assistant." + op,
      resource: "code-editor",
      target: owner(req)
    });
    if (!logged) throw new AppError(503, "code_editor.audit_failed");
    res.apiSuccess(await editor.assistant(req, op, req.body || {}, requestSignal(res)));
  }
);
router.post(
  "/rooms/:operation",
  requireAction,
  rateLimit({ windowMs: 60000, max: 30, scope: "editor-rooms", keyBy: req => owner(req) }),
  async (req, res) => {
    const op = req.params.operation;
    if (!["create", "join", "lock", "copy", "revoke", "close", "leave"].includes(op))
      return res.apiError(400, "errors.validation");
    const logged = await audit.record(req, {
      action: "code-editor.room." + op,
      resource: "code-editor",
      target: owner(req)
    });
    if (!logged) throw new AppError(503, "code_editor.audit_failed");
    res.apiSuccess(await editor.rooms.action(req, op, req.body || {}));
  }
);
router.get("/diagnostics/checked", async (req, res) =>
  res.apiSuccess(await editor.checkedContent(owner(req), req.query.id, req.query.path))
);
router.post("/project/rename", rateLimit({ windowMs: 60000, max: 12, scope: "editor-rename" }), async (req, res) => {
  const receipt = await audit.record(req, {
    action: "code-editor.project.rename",
    resource: "code-editor",
    target: owner(req)
  });
  if (!receipt) throw new AppError(503, "code_editor.audit_failed");
  res.apiSuccess(await editor.previewRename(owner(req), req.body || {}, requestSignal(res)));
});
router.post("/git/branches", async (req, res) => {
  const receipt = await audit.record(req, {
    action: "code-editor.branch.create",
    resource: "code-editor",
    target: owner(req)
  });
  if (!receipt) throw new AppError(503, "code_editor.audit_failed");
  res.apiSuccess(await editor.createBranch(owner(req), req.body || {}));
});
router.post("/changes/selection", async (req, res) => {
  if (!permissions.can(req.user, "updates.write")) return res.apiError(403, "errors.forbidden");
  res.apiSuccess(await publisher.changes(owner(req), req.body || {}));
});
for (const action of ["save", "restore"]) {
  router.post("/session/" + action, async (req, res) => {
    const logged = await audit.record(req, {
      action: "code-editor.session." + (action === "save" && req.body?.clear === true ? "clear" : action),
      resource: "code-editor",
      target: owner(req)
    });
    if (!logged) throw new AppError(503, "code_editor.audit_failed");
    const operation = action === "save" ? editor.saveSession : editor.restoreSession;
    res.apiSuccess(await operation(owner(req), verifiedDevice(req), req.body || {}));
  });
}
for (const [action, operation] of Object.entries({
  save: "saveCheckpoint",
  preview: "previewCheckpoint",
  drop: "dropCheckpoint"
})) {
  router.post("/checkpoints/" + action, async (req, res) => {
    const logged = await audit.record(req, {
      action: "code-editor.checkpoints." + action,
      resource: "code-editor",
      target: owner(req)
    });
    if (!logged) throw new AppError(503, "code_editor.audit_failed");
    res.apiSuccess(await editor[operation](owner(req), req.body || {}));
  });
}
router.get("/batch", async (req, res) => res.apiSuccess(await editor.batchStatus(owner(req), req.query.id)));
router.get("/batch/diff", async (req, res) =>
  res.apiSuccess(await editor.batchDiff(owner(req), req.query.id, req.query.path, req.query.conflict === "1"))
);
for (const operation of ["preview", "apply", "undo"]) {
  router.post("/batch/" + operation, async (req, res) => {
    const receipt = await audit.record(req, {
      action: "code-editor.batch." + operation,
      resource: "code-editor",
      target: owner(req)
    });
    if (!receipt) throw new AppError(503, "code_editor.audit_failed");
    const result =
      operation === "preview"
        ? await editor.previewReplacement(owner(req), req.body || {}, requestSignal(res))
        : await editor.commitBatch(owner(req), req.body?.id, operation === "undo", async kind => {
            if (kind === "assistant") await liveAccess.verify(req, { admin: true });
            if (kind === "room") await liveAccess.verify(req);
          });
    if (result.changed) preview.changed(req.user, req.authSessionId);
    res.apiSuccess(result);
  });
}
router.post(
  "/workflows/state",
  requireAction,
  rateLimit({ windowMs: 60000, max: 4, scope: "workflow-studio-state" }),
  async (req, res) => {
    if (studioLevel(req) < 4 || !permissions.can(req.user, "updates.write"))
      throw new AppError(403, "errors.forbidden");
    const { workflowId, file, enabled, repositoryId, generation, sha } = req.body || {};
    if (
      !["admission-shadow.yml", "standalone-image-preview.yml"].includes(file) ||
      typeof enabled !== "boolean" ||
      !Number.isSafeInteger(workflowId) ||
      workflowId <= 0 ||
      typeof sha !== "string" ||
      !/^[a-f0-9]{40}$/.test(sha)
    )
      throw new AppError(400, "errors.validation");
    const current = await economy.currentSource();
    if (
      current.repositoryId !== repositoryId ||
      current.generation !== generation ||
      sha !== (await editor.workspaceBase(owner(req)))
    )
      throw new AppError(409, "code_editor.release_target_changed");
    const receipt = await audit.record(req, {
      action: "system.github_action_requested",
      resource: "system",
      target: file,
      metadata: { operation: "optional_workflow_state", workflowId, repositoryId, enabled, sha }
    });
    if (!receipt) throw new AppError(503, "code_editor.audit_failed");
    const result = await require("../services/systemUpdates").run(
      "github-center-action",
      JSON.stringify({ action: "optional_workflow_state", repositoryId, file, enabled, workflowId, sha })
    );
    if (result?.accepted !== true || result.workflowId !== workflowId || result.enabled !== enabled)
      throw new AppError(409, "code_editor.release_target_changed");
    res.apiSuccess(result);
  }
);
router.post(
  "/workflows/selected",
  requireAction,
  rateLimit({ windowMs: 60000, max: 3, scope: "workflow-studio-tests" }),
  async (req, res) => {
    if (studioLevel(req) < 4 || !permissions.can(req.user, "updates.write"))
      throw new AppError(403, "errors.forbidden");
    const { files, caseId, repositoryId, generation, sha } = req.body || {};
    let plan;
    try {
      plan = selected.selection(files, caseId);
    } catch {
      throw new AppError(400, "errors.validation");
    }
    if (typeof sha !== "string" || !/^[a-f0-9]{40}$/.test(sha) || sha !== process.env.RELEASE_SHA)
      throw new AppError(409, "code_editor.release_target_changed");
    const current = await economy.currentSource();
    if (current.repositoryId !== repositoryId || current.generation !== generation)
      throw new AppError(409, "code_editor.release_target_changed");
    if (plan.caseId) {
      const catalog = await editor.workflowCases(owner(req), plan.files[0], sha);
      if (!catalog.cases.some(c => c.id === plan.caseId)) throw new AppError(409, "code_editor.conflict");
    }
    if (!(await selected.reserve(repositoryId, sha, plan))) throw new AppError(409, "workflow_studio.test_duplicate");
    const requestId = require("node:crypto").randomBytes(12).toString("hex");
    const logged = await audit.record(req, {
      action: "system.github_action_requested",
      resource: "system",
      target: "ci-selected.yml",
      metadata: {
        operation: "selected_unit_tests",
        requestId,
        repositoryId,
        sha,
        count: plan.files.length,
        selection: selected.identity(repositoryId, sha, plan)
      }
    });
    if (!logged) throw new AppError(503, "code_editor.audit_failed");
    const receipt = await require("../services/systemUpdates").run(
      "github-center-action",
      JSON.stringify({
        action: "selected_unit_tests",
        repositoryId,
        generation,
        sha,
        requestId,
        ...plan
      })
    );
    if (receipt?.accepted !== true || receipt.requestId !== requestId)
      throw new AppError(503, "workflow_studio.test_unconfirmed");
    res.apiSuccess({ accepted: true, requestId }, 202);
  }
);
router.post("/workflows/save", async (req, res) => {
  if (studioLevel(req) < 2) throw new AppError(403, "errors.forbidden");
  const { path, content, revision, baseSha, repositoryId, generation } = req.body || {};
  if (
    typeof path !== "string" ||
    !studio.workflowPath.test(path) ||
    typeof content !== "string" ||
    typeof baseSha !== "string" ||
    !/^[a-f0-9]{40}$/.test(baseSha)
  )
    throw new AppError(400, "errors.validation");
  const current = await economy.currentSource();
  if (current.repositoryId !== repositoryId || current.generation !== generation)
    throw new AppError(409, "code_editor.release_target_changed");
  const issue = studio.inspect(content).issues[0];
  if (issue) throw new AppError(400, "workflow_studio.invalid", { path, line: issue.line });
  if (
    !(await audit.record(req, {
      action: "code-editor.save.requested",
      resource: "code-editor",
      target: path,
      metadata: { baseSha, repositoryId }
    }))
  )
    throw new AppError(503, "code_editor.audit_failed");
  res.apiSuccess(await editor.save(owner(req), { path, content, revision, workflowBase: baseSha }));
});
router.get("/preview/setup", async (req, res) => res.apiSuccess(await previewSetup.status(req.user)));
router.post("/preview/:action", async (req, res) => {
  const action = req.params.action;
  if (!preview.can(req.user) || !["start", "stop", "ticket", "setup"].includes(action))
    return res.apiError(403, "errors.forbidden");
  const receipt = await audit.record(req, {
    action: "code-editor.preview." + action,
    resource: "code-editor",
    target: owner(req)
  });
  if (!receipt) throw new AppError(503, "code_editor.audit_failed");
  const run = action === "setup" ? previewSetup.start : preview[action];
  res.apiSuccess(await run(req.user, req.authSessionId, action === "ticket" ? req.body?.client : undefined));
});
router.post(
  "/tools",
  (req, res, next) => (["stop", "interrupt"].includes(req.body?.action) ? next() : requireAction(req, res, next)),
  async (req, res) => {
    if (!permissions.can(req.user, "system.write")) return res.apiError(403, "errors.forbidden");
    const data = req.body || {};
    if (!["start", "input", "interrupt", "debug", "import", "stop"].includes(data.action))
      throw new AppError(400, "errors.validation");
    const receipt = await audit.record(req, {
      action: "code-editor.tools." + data.action + ".requested",
      resource: "code-editor",
      target: owner(req),
      metadata: { path: typeof data.path === "string" ? data.path.slice(0, 500) : "" }
    });
    if (!receipt) throw new AppError(503, "code_editor.audit_failed");
    const result = await tools.action(owner(req), data);
    if (data.action === "import") preview.changed(req.user, req.authSessionId);
    res.apiSuccess(result);
  }
);
router.post("/publish", requireAction, async (req, res) => {
  if (!permissions.can(req.user, "updates.write")) return res.apiError(403, "errors.forbidden");
  const receipt = await audit.record(req, {
    action: "code-editor.publish.requested",
    resource: "code-editor",
    target: owner(req),
    metadata: { revision: req.body?.revision || "" }
  });
  if (!receipt) throw new AppError(503, "code_editor.audit_failed");
  const { revision, repository, commitMessage, commitDescription, selected } = req.body ?? {};
  res.apiSuccess(
    await publisher.publish(owner(req), revision, {
      repository,
      commitMessage,
      commitDescription,
      ...(selected === undefined ? {} : { selected })
    })
  );
});
router.post("/apply", requireAction, async (req, res) => {
  if (!permissions.can(req.user, "updates.write")) return res.apiError(403, "errors.forbidden");
  if (req.body?.selected !== undefined) return res.apiError(409, "code_editor.apply_full");
  if (req.body?.runTests !== undefined && typeof req.body.runTests !== "boolean")
    return res.apiError(400, "errors.bad_request");
  const receipt = await audit.record(req, {
    action: "code-editor.apply.requested",
    resource: "code-editor",
    target: owner(req),
    metadata: { revision: req.body?.revision || "", runTests: true }
  });
  if (!receipt) throw new AppError(503, "code_editor.audit_failed");
  res.apiSuccess(await publisher.publish(owner(req), req.body?.revision, { apply: true }));
});
router.post("/check-release", async (req, res) => {
  if (!permissions.can(req.user, "updates.write")) return res.apiError(403, "errors.forbidden");
  const receipt = await audit.record(req, {
    action: "code-editor.check_release.requested",
    resource: "code-editor",
    target: owner(req),
    metadata: { revision: req.body?.revision || "" }
  });
  if (!receipt) throw new AppError(503, "code_editor.audit_failed");
  res.apiSuccess(
    await publisher.publish(owner(req), req.body?.revision, {
      check: true,
      ...(req.body?.selected === undefined ? {} : { selected: req.body.selected })
    })
  );
});
for (const action of [
  "seed",
  "save",
  "create",
  "upload",
  "move",
  "copy",
  "remove",
  "removeDirectory",
  "restoreTrash",
  "pin",
  "extract",
  "source",
  "sync",
  "resolveSync",
  "clearDraft"
]) {
  router.post("/" + action, async (req, res) => {
    const receipt = await audit.record(req, {
      action: "code-editor." + action + ".requested",
      resource: "code-editor",
      target: String(req.body?.path || ""),
      metadata: { destination: req.body?.to || "" }
    });
    if (!receipt) throw new AppError(503, "code_editor.audit_failed");
    const result = await editor[action](owner(req), ...(["seed", "sync"].includes(action) ? [] : [req.body || {}]));
    if (action !== "pin") preview.changed(req.user, req.authSessionId);
    res.apiSuccess(result);
  });
}
router.use((error, req, res, next) => {
  const codes = {
    ENOSPC: [507, "quota"],
    EDQUOT: [507, "quota"],
    ENOENT: [404, "missing"],
    ENOTDIR: [400, "invalid_path"],
    EISDIR: [400, "invalid_path"],
    EEXIST: [409, "exists"],
    ENOTEMPTY: [409, "folder_not_empty"]
  };
  const mapped = codes[error.code];
  next(mapped ? new AppError(mapped[0], "code_editor." + mapped[1]) : error);
});
module.exports = router;
