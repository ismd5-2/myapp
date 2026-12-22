const express = require("express"),
  middleware = require("../middleware"),
  recentAuth = require("../middleware/recentAuth");
const rateLimit = require("../middleware/rateLimit"),
  seo = require("../services/seoManagement"),
  validation = require("../services/seoValidation");
const inspector = require("../services/seoInspector");
const router = express.Router();
router.use(middleware.auth, middleware.admin, rateLimit({ windowMs: 60000, max: 120, scope: "seo-admin" }));
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/", async (req, res) => res.apiSuccess(await seo.get()));
router.get("/export", async (req, res) => {
  const state = await seo.get();
  res.attachment("website-seo.json").json({ format: "website-seo-v1", draft: state.draft });
});
router.get("/check", rateLimit({ windowMs: 60000, max: 10, scope: "seo-check" }), async (req, res) => {
  const path = validation.path(req.query.path || "/");
  res.apiSuccess(await inspector.inspect(path));
});
router.get("/links", rateLimit({ windowMs: 60000, max: 4, scope: "seo-links", exemptAdmin: false }), async (req, res) =>
  res.apiSuccess(await inspector.checkLinks(await seo.published(), req.query.path))
);
router.get(
  "/search-console/compare",
  rateLimit({ windowMs: 60000, max: 4, scope: "seo-compare", exemptAdmin: false }),
  async (req, res) =>
    res.apiSuccess(await require("../services/seoSearchConsole").compareQueries(Number(req.query.days ?? 28)))
);
router.get("/audit-pages", rateLimit({ windowMs: 60000, max: 10, scope: "seo-check" }), async (req, res) => {
  const value = req.query.offset ?? "0";
  if (typeof value !== "string" || !/^\d{1,5}$/.test(value))
    throw new (require("../services/appError"))(400, "errors.validation");
  res.apiSuccess(await inspector.auditPages(await seo.published(), Number(value)));
});
router.get("/diagnostics", rateLimit({ windowMs: 60000, max: 10, scope: "seo-check" }), async (req, res) =>
  res.apiSuccess(await inspector.diagnostics())
);
router.get("/release-audit", async (req, res) => res.apiSuccess(await require("../services/seoReleaseCheck").check()));
router.get("/search-console", rateLimit({ windowMs: 60000, max: 5, scope: "search-console" }), async (req, res) =>
  res.apiSuccess(await require("../services/seoSearchConsole").analytics(Number(req.query.days ?? 28)))
);
router.get(
  "/search-console/inspect",
  rateLimit({ windowMs: 60000, max: 5, scope: "search-console-inspection" }),
  async (req, res) =>
    res.apiSuccess(await require("../services/seoSearchConsole").inspect(req.query.path ?? "/", req.lang))
);
router.post("/bulk/preview", async (req, res) => {
  const state = await seo.get();
  if (req.body?.revision !== state.revision) throw new (require("../services/appError"))(409, "seo_manager.conflict");
  res.apiSuccess({
    revision: state.revision,
    ...require("../services/seoBulk").preview(state.draft, req.body, req.lang)
  });
});
router.post("/validate", async (req, res) => res.apiSuccess(validation.normalize(req.body.draft)));
router.post("/preview", async (req, res) => res.apiSuccess(await seo.preview(req, req.body)));
router.post("/save", async (req, res) => res.apiSuccess(await seo.mutate(req, req.body, "save")));
router.post("/restore", async (req, res) => res.apiSuccess(await seo.mutate(req, req.body, "restore")));
router.post("/publish", recentAuth, rateLimit({ windowMs: 60000, max: 10, scope: "seo-publish" }), async (req, res) =>
  res.apiSuccess(await seo.mutate(req, req.body, "publish"))
);
module.exports = router;
