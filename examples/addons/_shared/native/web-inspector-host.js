/** Shared native host for Meta Checker, Robots/Sitemap and Technology Detector. */
module.exports = host => {
  const { express } = host;
  const { auth, rateLimit } = host.middleware;
  const service = require("./services/web-inspector")(host);

  const api = express.Router();
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.use(auth, rateLimit({ windowMs: 60000, max: 60, scope: host.id + "-api" }));

  if (host.id === "meta-checker") {
    api.post("/check", async (req, res) => res.apiSuccess(await service.metaCheck(req.body?.url)));
    return { api };
  }

  if (host.id === "robots-sitemap") {
    api.post("/check", async (req, res) => res.apiSuccess(await service.robotsSitemap(req.body?.url)));
    return { api };
  }

  if (host.id === "technology-detector") {
    api.post("/check", async (req, res) => res.apiSuccess(await service.technologyDetect(req.body?.url)));
    return { api };
  }

  throw new Error("Unsupported web inspector addon: " + host.id);
};
