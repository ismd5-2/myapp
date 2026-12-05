const router = require("express").Router();
const auth = require("../middleware/auth"),
  admin = require("../middleware/admin");
const recent = require("../middleware/recentAuth");
const templates = require("../services/documentTemplates");
router.use(auth, admin, (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
router.use(require("../services/studioTransfer").resolve);
const permissions = require("../services/adminPermissions"),
  AppError = require("../services/appError");
const runtimeRead = (req, res, next) =>
  permissions.can(req.user, "email.read") || permissions.can(req.user, "settings.read")
    ? next()
    : next(new AppError(403, "errors.forbidden"));
router.get("/studio-runtime", runtimeRead, (req, res) =>
  res.apiSuccess({
    ckeditorVersion: require("../package.json").dependencies.ckeditor5,
    licenseKey: String(
      require("../services/config").get("studio_ckeditor_license_key", process.env.CKEDITOR_LICENSE_KEY || "GPL")
    ),
    selfHosted: true
  })
);
const vendor = require("../services/studioEditorVendor");
router.use(
  "/vendor",
  runtimeRead,
  async (req, res, next) => {
    try {
      await vendor.ensure();
      next();
    } catch (e) {
      next(e);
    }
  },
  require("express").static(vendor.directory, { dotfiles: "deny", fallthrough: false })
);
router.post(
  "/format",
  runtimeRead,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 60, scope: "document-format" }),
  async (req, res) => {
    const { source, parser, language } = req.body || {};
    if (!["html", "css"].includes(parser)) throw new AppError(400, "layout.invalid");
    require("../services/documentHtml").checkSize(
      source,
      parser,
      language === "vi" || language === "en" ? language : undefined
    );
    try {
      return res.apiSuccess({
        source: await require("../services/studioFormat").format(source, { parser, embeddedLanguageFormatting: "off" })
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(400, "admin.custom_code_invalid");
    }
  }
);
router.get("/:id", async (req, res) => res.apiSuccess(await templates.get(req, req.params.id)));
router.get("/:id/export", async (req, res) => {
  const state = await templates.get(req, req.params.id);
  return res.apiSuccess({ format: "app-document-v1", resource: req.params.id, draft: state.draft });
});
router.post("/:id/import-preview", async (req, res) => {
  await templates.get(req, req.params.id);
  const d = templates.definition(req.params.id);
  if (
    !permissions.can(req.user, d.grant + ".write") ||
    (req.body?.draft?.mode === "full" && !permissions.can(req.user, "layout.code"))
  )
    throw new AppError(403, "errors.forbidden");
  if (req.body?.format !== "app-document-v1" || req.body.resource !== req.params.id)
    throw new AppError(400, "layout.invalid");
  return res.apiSuccess({ draft: templates.validate(req.params.id, req.body.draft) });
});
router.post(
  "/:id/send-test",
  recent,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 10, scope: "document-email-test" }),
  async (req, res) => {
    await templates.get(req, req.params.id);
    if (
      !req.params.id.startsWith("email:") ||
      !permissions.can(req.user, "email.write") ||
      (req.body?.draft?.mode === "full" && !permissions.can(req.user, "layout.code"))
    )
      throw new AppError(403, "errors.forbidden");
    const to = String(req.body?.to || "").trim();
    if (to.length > 320 || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(to)) throw new AppError(400, "errors.validation");
    const message = require("../services/documentPreview").render(req.params.id, req.body.draft, req.body.language);
    await require("../services/audit").operation(
      req,
      {
        action: "email.template_test",
        resource: "email-template",
        target: req.params.id,
        metadata: {
          recipientDigest: require("node:crypto").createHash("sha256").update(to.toLowerCase()).digest("hex")
        }
      },
      () => require("../services/email").send({ to, ...message, preformatted: true })
    );
    return res.apiSuccess({ transportOutcome: "accepted", deliveryStatus: "unknown" });
  }
);
router.post("/:id/preview", async (req, res) => {
  await templates.get(req, req.params.id);
  return res.apiSuccess(
    require("../services/documentPreview").render(req.params.id, req.body.draft, req.body.language, {
      editor: req.body.editor === true
    })
  );
});
for (const action of ["save", "publish", "restore", "archive-draft", "restore-draft", "purge-draft"])
  router.post("/:id/" + action, recent, async (req, res) =>
    res.apiSuccess(await templates.mutate(req, req.params.id, action, req.body || {}))
  );
module.exports = router;
