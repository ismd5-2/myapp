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
