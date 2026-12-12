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
const publisher = require("../services/codeEditorPublish");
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
router.get("/", async (req, res) =>
  res.apiSuccess({
    entries: await editor.entries(owner(req), String(req.query.path || "")),
    maxFile: req.user.role === "admin" ? 0 : editor.MAX_FILE,
    maxUpload: req.user.role === "admin" ? 0 : editor.MAX_UPLOAD
  })
);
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
router.get("/git/history", async (req, res) => res.apiSuccess(await tools.history()));
router.get("/tools", async (req, res) => {
  if (!permissions.can(req.user, "system.write")) return res.apiError(403, "errors.forbidden");
  const data = await tools.state(owner(req));
  if (data.status === "running") tools.watch(owner(req));
  res.apiSuccess(data);
});
router.get("/preview", async (req, res) => res.apiSuccess(await preview.settings(req.user, req.authSessionId)));
router.get("/changes", async (req, res) => res.apiSuccess(await publisher.changes(owner(req))));
router.get("/sync-status", async (req, res) => res.apiSuccess(await editor.syncStatus(owner(req))));
router.get("/file", async (req, res) => res.apiSuccess(await editor.read(owner(req), req.query.path)));
router.get("/history", async (req, res) => res.apiSuccess(await editor.history(owner(req), req.query.path)));
router.get("/version", async (req, res) =>
  res.apiSuccess(await editor.version(owner(req), req.query.path, req.query.id))
);
router.get("/search", async (req, res) => {
  const mode = req.query.mode ?? "content";
  if (!["content", "path"].includes(mode)) return res.apiError(400, "errors.bad_request");
  res.apiSuccess(await editor.search(owner(req), req.query.q, mode));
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
router.use(recentAuth);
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
  res.apiSuccess(await run(req.user, req.authSessionId));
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
  const { revision, repository, commitMessage, commitDescription } = req.body ?? {};
  res.apiSuccess(await publisher.publish(owner(req), revision, { repository, commitMessage, commitDescription }));
});
router.post("/apply", requireAction, async (req, res) => {
  if (!permissions.can(req.user, "updates.write")) return res.apiError(403, "errors.forbidden");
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
  res.apiSuccess(await publisher.publish(owner(req), req.body?.revision, { check: true }));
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
    preview.changed(req.user, req.authSessionId);
    res.apiSuccess(result);
  });
}
router.use((error, req, res, next) => {
  const codes = {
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
