/** Admin-only layout authoring. Draft preview never publishes content. */
const express = require("express");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const rateLimit = require("../middleware/rateLimit");
const layout = require("../services/siteLayout");
const audit = require("../services/audit");
const router = express.Router();
router.use(auth, admin, rateLimit({ windowMs: 60000, max: 60, scope: "layout-editor" }));
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/", async (req, res) => res.apiSuccess(await layout.get()));
router.post("/preview", (req, res) => {
  const draft = layout.normalize(req.body?.draft);
  return res.apiSuccess({ draft, sections: layout.resolve(draft) });
});
for (const action of ["save", "publish", "restore"]) {
  router.post("/" + action, async (req, res) => {
    const result = await layout.mutate(req.body, req.user._id, action);
    await audit.record(req, {
      action: "layout." + action,
      resource: "layout",
      target: "site",
      metadata: { revision: result.revision }
    });
    return res.apiSuccess(result);
  });
}
module.exports = router;
