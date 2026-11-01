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
router.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
function authorize(req, grant) {
  if (!permissions.can(req.user, grant)) throw new AppError(403, "errors.forbidden");
}
router.get("/", async (req, res) => {
  authorize(req, "settings.read");
  return res.apiSuccess(await pages.list());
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
  if (pages.STATIC.has(code)) html = pages.staticDocument(code, draft);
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
for (const action of ["save", "publish", "restore"]) {
  router.post("/:code/" + action, async (req, res) => {
    authorize(req, "settings.write");
    const code = pages.codeOf(req.params.code);
    if (action === "publish" && pages.STATIC.has(code)) authorize(req, "system.write");
    const state = await pages.mutate(code, req.body, req.user._id, action);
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
