const express = require("express");
const middleware = require("../middleware");
const languages = require("../services/languages");
const i18n = require("../services/i18n");
const audit = require("../services/audit");
const translation = require("../services/languageTranslation");
const router = express.Router();
router.use(middleware.auth, middleware.admin);
router.put("/translation/settings", async (req, res, next) => {
  try {
    const item = await translation.configure(req.body);
    await audit.record(req, { action: "language.translation.settings", resource: "language" });
    res.apiSuccess(item);
  } catch (error) {
    next(error);
  }
});
const workbook = require("../services/languageWorkbook");
const AppError = require("../services/appError");
router.get("/:code/workbook", async (req, res) => {
  const ctx = workbook.context(req.params.code);
  const buffer = await workbook.exportData(ctx);
  res
    .set("Cache-Control", "private, no-store")
    .attachment("translations-" + ctx.language.code + ".xlsx")
    .send(buffer);
});
router.post("/:code/workbook", async (req, res) => {
  const ctx = workbook.context(req.params.code);
  if (typeof req.body?.content !== "string" || String(req.body.revision) !== ctx.rev)
    throw new AppError(409, "website_next.xlsxInvalid");
  const changes = await workbook.parse(Buffer.from(req.body.content, "base64"), ctx);
  return res.apiSuccess({ changes });
});
router.post("/:code/batch", async (req, res) => {
  const { keys, revision } = req.body || {};
  const code = req.params.code;
  if (
    !Array.isArray(keys) ||
    !keys.length ||
    keys.length > 500 ||
    keys.some(k => typeof k !== "string" || k.length > 500)
  )
    throw new AppError(400, "errors.validation");
  if (String(revision) !== workbook.context(code).rev) throw new AppError(409, "languages.key_conflict");
  const missing = translation.entries(code, keys).map(item => item.key);
  if (missing.length) {
    await translation.enqueue(code, missing);
    await audit.record(req, {
      action: "language.translation.batch",
      resource: "language",
      target: code,
      metadata: { count: missing.length }
    });
  }
  return res.apiSuccess({ count: missing.length });
});
router.post("/:code/translate", async (req, res, next) => {
  try {
    const item = await translation.retry(req.params.code);
    await audit.record(req, { action: "language.translation.retry", resource: "language", target: req.params.code });
    res.apiSuccess(item);
  } catch (error) {
    next(error);
  }
});
router.get("/schema", (req, res) => res.apiSuccess(languages.schema()));
router.post("/keys", async (req, res, next) => {
  try {
    const item = await languages.addKey(req.body);
    await audit.record(req, { action: "language.key.add", resource: "language", target: item.key });
    res.apiSuccess(item, 201);
  } catch (error) {
    next(error);
  }
});
router.get("/", (req, res) => res.apiSuccess(i18n.languages()));
for (const method of ["post", "put"])
  router[method](method === "post" ? "/" : "/:code", async (req, res, next) => {
    try {
      const item = await languages.save({ ...req.body, code: req.params.code || req.body?.code }, method === "post");
      await audit.record(req, { action: "language.save", resource: "language", target: item.code });
      res.apiSuccess(item, method === "post" ? 201 : 200);
    } catch (error) {
      next(error);
    }
  });
router.delete("/:code", async (req, res, next) => {
  try {
    await languages.remove(req.params.code);
    await audit.record(req, { action: "language.remove", resource: "language", target: req.params.code });
    res.apiSuccess();
  } catch (error) {
    next(error);
  }
});
module.exports = router;
