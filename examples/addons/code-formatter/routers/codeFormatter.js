module.exports = host => {
  const router = host.express.Router();
  const { rateLimit } = host.middleware;
  const formatter = host.formatter;

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(rateLimit({ windowMs: 60000, max: 30, scope: "code-formatter" }));

  router.post("/", async (req, res) => {
    const body = req.body || {};
    const action = body.action === "minify" ? "minify" : body.action === "format" ? "format" : null;
    if (!action) throw new host.services.AppError(400, "errors.validation");
    const code = await formatter[action](body.code, body.type);
    return res.apiSuccess({ code });
  });

  return router;
};
