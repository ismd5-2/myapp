"use strict";
const express = require("express");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const permissions = require("../services/adminPermissions");
const rateLimit = require("../middleware/rateLimit");
const pages = require("../services/errorPages");
const audit = require("../services/audit");
const { commonData, renderPage } = require("../services/view");
const AppError = require("../services/appError");
const router = express.Router();

router.use(auth, admin, rateLimit({ windowMs: 60000, max: 100, scope: "error-page-admin" }));
router.use(require("../services/studioTransfer").resolve);
router.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
function authorize(req, grant) {
  if (!permissions.can(req.user, grant)) throw new AppError(403, "errors.forbidden");
}
router.get("/", async (req, res) => {
  authorize(req, "settings.read");
  return res.apiSuccess(await pages.list({ summaries: req.query.summary === "1" }));
});
router.get("/insights", async (req, res) => {
  authorize(req, "settings.read");
  authorize(req, "analytics.read");
  res.apiSuccess(await require("../services/websiteMetrics").errors());
});
router.get("/:code", async (req, res) => {
  authorize(req, "settings.read");
  return res.apiSuccess(await pages.get(req.params.code));
});
async function preview(req, res, config, json = false) {
  const code = pages.codeOf(req.params.code);
  authorize(req, "settings.read");
  const current = config || (await pages.get(code)).draft;
  const draft = pages.validate(current);
  let html;
  if (draft.mode === "full" && req.body?.editor === true) {
    const language = req.body.language === "en" ? "en" : "vi";
    html = require("../services/documentHtml").document(draft.html[language], draft.css, {}, [], { editor: true });
  } else if (code === "403-defense") {
    const block = require("../services/defenseBlockPage");
    html = block.render(
      draft.enabled ? draft : block.defaults,
      req.body?.language || req.query.lang,
      "preview",
      60,
      req.cspNonce,
      pages.fullDocument(403, draft, req.body?.language || req.query.lang, undefined, "preview")
    );
  } else if (draft.mode === "full") html = pages.fullDocument(code, draft, req.body?.language || req.query.lang);
  else if (pages.STATIC.has(code)) html = pages.staticDocument(code, draft);
  else {
    const data = commonData(req, { statusCode: code, errorKey: String(code), custom: draft });
    html = await renderPage("error/" + code, data);
  }
  if (json) return res.apiSuccess({ html });
  res.set({ "X-Frame-Options": "SAMEORIGIN", "X-Robots-Tag": "noindex, nofollow" });
  return res.status(200).type("html").send(html);
}
router.get("/:code/preview", async (req, res) => preview(req, res));
router.post("/:code/preview", async (req, res) => preview(req, res, req.body?.draft, true));
router.get("/:code/export", async (req, res) => {
  authorize(req, "settings.read");
  const code = pages.codeOf(req.params.code);
  return res.apiSuccess({ format: "app-document-v1", resource: "http:" + code, draft: (await pages.get(code)).draft });
});
router.post("/:code/import-preview", async (req, res) => {
  authorize(req, "settings.write");
  const code = pages.codeOf(req.params.code);
  if (req.body?.format !== "app-document-v1" || req.body.resource !== "http:" + code)
    throw new AppError(400, "layout.invalid");
  if (req.body.draft?.mode === "full") authorize(req, "layout.code");
  return res.apiSuccess({ draft: pages.validate(req.body.draft) });
});
router.post("/:code/sync", require("../middleware/recentAuth"), async (req, res) => {
  authorize(req, "settings.write");
  authorize(req, "system.write");
  const code = pages.codeOf(req.params.code),
    revision = req.body?.revision;
  if (!pages.STATIC.has(code) || !Number.isSafeInteger(revision) || revision < 1)
    throw new AppError(400, "layout.invalid");
  await audit.operation(
    req,
    { action: "error-pages.sync", resource: "error-pages", target: String(code), metadata: { revision } },
    () => pages.syncStaticPage(code, revision)
  );
  return res.apiSuccess(await pages.get(code));
});
for (const action of ["save", "publish", "restore"]) {
  router.post("/:code/" + action, require("../middleware/recentAuth"), async (req, res) => {
    authorize(req, "settings.write");
    const code = pages.codeOf(req.params.code);
    if (action === "publish" && pages.STATIC.has(code)) authorize(req, "system.write");
    const state = await audit.operation(
      req,
      { action: "error-pages." + action, resource: "error-pages", target: String(code) },
      () => pages.mutate(code, req.body, req.user._id, action, { canCode: permissions.can(req.user, "layout.code") })
    );
    await audit.record(req, {
      action: "error-pages." + action,
      resource: "error-pages",
      target: String(code),
      metadata: { revision: state.revision, static: state.static, note: String(req.body?.note || "").slice(0, 160) }
    });
    return res.apiSuccess(state);
  });
}
module.exports = router;
