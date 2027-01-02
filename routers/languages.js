const express = require("express");
const middleware = require("../middleware");
const languages = require("../services/languages");
const i18n = require("../services/i18n");
const audit = require("../services/audit");
const permissions = require("../services/adminPermissions");
const translation = require("../services/languageTranslation");
const { requireAction } = require("../middleware/adminAction");
const laraKeys = require("../services/laraKeys");
const router = express.Router();
const catalog = require("../services/languageCatalog");
const store = require("../services/localeStore");
router.use(middleware.auth, middleware.admin);
router.put("/translation/settings", async (req, res, next) => {
  try {
    await audit.transaction(req, { action: "language.translation.settings", resource: "language" }, tx =>
      translation.configure(req.body, tx)
    );
    translation.notify("");
    res.apiSuccess(translation.settings());
  } catch (error) {
    next(error);
  }
});
const workbook = require("../services/languageWorkbook");
const AppError = require("../services/appError");
const actor = req => String(req.user._id || req.user.id);
router.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});
router.post("/translation/lara/export", requireAction, async (req, res) => {
  if (!permissions.can(req.user, "languages.write") || !permissions.can(req.user, "secrets.write"))
    throw new AppError(403, "errors.forbidden");
  const { file } = await audit.transaction(
    req,
    ({ count }) => ({ action: "language.lara.export", resource: "language", metadata: { count } }),
    tx => laraKeys.exportFile(req.body?.password, tx)
  );
  res.apiSuccess(file);
});
router.get("/translation/lara", async (req, res) => {
  if (!permissions.can(req.user, "languages.write")) throw new AppError(403, "errors.forbidden");
  res.apiSuccess(await translation.usage());
});
router.get("/:code/catalog", (req, res) => res.apiSuccess(catalog.page(req.params.code, req.query)));
router.get("/:code/copy", (req, res) => res.apiSuccess(catalog.copy(req.params.code, req.query.from)));
router.get("/:code/history", (req, res) => res.apiSuccess(catalog.history(req.params.code)));
router.post("/:code/compare", (req, res) => {
  const ctx = catalog.context(store.read(), req.params.code);
  const keys = req.body?.keys;
  const allowed = new Set(ctx.keys);
  if (!Array.isArray(keys) || keys.length > allowed.size || keys.some(key => !allowed.has(key)))
    throw new AppError(400, "languages.invalid");
  res.apiSuccess(keys.map(ctx.describe));
});
router.get("/:code/draft", (req, res) => res.apiSuccess(catalog.draft(req.params.code, actor(req))));
router.put("/:code/draft", (req, res) => res.apiSuccess(catalog.saveDraft(req.params.code, actor(req), req.body)));
router.post("/:code/publish", async (req, res) => {
  const result = catalog.publish(req.params.code, actor(req), req.body);
  await audit.record(req, {
    action: "language.publish",
    resource: "language",
    target: result.code,
    metadata: { count: result.count, revision: result.revision }
  });
  res.apiSuccess(result);
});
router.get("/:code/export", (req, res) => {
  const text = catalog.exportRows(req.params.code, req.query.format);
  res.attachment("translations-" + req.params.code + "." + req.query.format).send(text);
});
router.post("/:code/import", (req, res) => res.apiSuccess({ changes: catalog.importRows(req.params.code, req.body) }));
router.get("/:code/glossary", (req, res) => {
  const ctx = catalog.context(store.read(), req.params.code);
  res.apiSuccess(Object.values(ctx.row.glossary || {}));
});
router.put("/:code/glossary", async (req, res) => {
  translation.glossary(req.params.code, req.body?.terms);
  await audit.record(req, { action: "language.glossary", resource: "language", target: req.params.code });
  res.apiSuccess();
});
router.put("/:code/enabled", async (req, res) => {
  const item = languages.setEnabled(req.params.code, req.body);
  translation.notify(item.code);
  await audit.record(req, {
    action: "language.visibility",
    resource: "language",
    target: item.code,
    metadata: { enabled: item.enabled }
  });
  res.apiSuccess(item);
});
router.put("/:code/mode", async (req, res) => {
  const item = await translation.changeMode(req.params.code, req.body);
  await audit.record(req, {
    action: "language.translation.mode",
    resource: "language",
    target: req.params.code,
    metadata: { mode: item.mode }
  });
  res.apiSuccess(item);
});
router.post("/:code/pause", async (req, res) => {
  translation.pause(req.params.code, true, req.body?.generation);
  await audit.record(req, { action: "language.translation.pause", resource: "language", target: req.params.code });
  res.apiSuccess();
});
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
  const current = catalog.context(store.read(), req.params.code);
  if (String(current.revision) !== ctx.rev) throw new AppError(409, "languages.key_conflict");
  return res.apiSuccess({
    changes: changes.map(({ key, value }) => ({ ...current.describe(key), value, base: current.value(key) }))
  });
});
router.post("/:code/batch", async (req, res) => {
  const { revision } = req.body || {};
  const code = req.params.code;
  const keys = req.body?.filter ? catalog.missing(code, req.body.filter) : req.body?.keys;
  if (Array.isArray(keys) && !keys.length && req.body?.filter) return res.apiSuccess({ count: 0 });
  if (
    !Array.isArray(keys) ||
    !keys.length ||
    keys.length > 500 ||
    keys.some(k => typeof k !== "string" || k.length > 500)
  )
    throw new AppError(400, "errors.validation");
  if (revision !== catalog.context(store.read(), code).revision) throw new AppError(409, "languages.key_conflict");
  const missing = translation.entries(code, keys).map(item => item.key);
  if (missing.length) {
    if (!(await translation.enqueue(code, missing))) return res.apiSuccess({ count: 0 });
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
    const item = await translation.retry(req.params.code, req.body?.generation);
    await audit.record(req, { action: "language.translation.retry", resource: "language", target: req.params.code });
    res.apiSuccess(item);
  } catch (error) {
    next(error);
  }
});
router.get("/schema", (req, res) =>
  res.apiSuccess(req.query.compact === "1" ? catalog.summary(req.query.countries === "1") : languages.schema())
);
router.delete("/keys/:key", async (req, res) => {
  catalog.removeKey(req.params.key, req.body?.version);
  await audit.record(req, { action: "language.key.remove", resource: "language", target: req.params.key });
  res.apiSuccess();
});
router.post("/keys", async (req, res, next) => {
  try {
    const item = await languages.addKey(req.body);
    translation.notify("");
    await audit.record(req, { action: "language.key.add", resource: "language", target: item.key });
    res.apiSuccess(item, 201);
  } catch (error) {
    next(error);
  }
});
router.get("/", (req, res) => res.apiSuccess(i18n.managedLanguages()));
for (const method of ["post", "put"])
  router[method](method === "post" ? "/" : "/:code", async (req, res, next) => {
    try {
      const item = await languages.save(
        { translationRevision: 0, ...req.body, code: req.params.code || req.body?.code },
        method === "post"
      );
      translation.notify(item.code);
      await audit.record(req, { action: "language.save", resource: "language", target: item.code });
      res.apiSuccess(item, method === "post" ? 201 : 200);
    } catch (error) {
      next(error);
    }
  });
router.delete("/:code", async (req, res, next) => {
  try {
    await languages.remove(req.params.code);
    translation.notify(req.params.code);
    await audit.record(req, { action: "language.remove", resource: "language", target: req.params.code });
    res.apiSuccess();
  } catch (error) {
    next(error);
  }
});
module.exports = router;
