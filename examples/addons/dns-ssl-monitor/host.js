module.exports = host => {
  host.tools = require("./services/internetTools")(host);
  host.models.DnsSslMonitor = require("./models/DnsSslMonitor")(host);
  const service = require("./services/monitor")(host);
  const { express } = host;
  const { auth, rateLimit } = host.middleware;

  const api = express.Router();
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.use(auth, rateLimit({ windowMs: 60000, max: 90, scope: "dns-ssl-monitor-api" }));

  api.get("/monitors", async (req, res) => res.apiSuccess(await service.list(req.user._id)));
  api.post("/monitors", async (req, res) => res.apiSuccess(await service.create(req.user._id, req.body || {}), 201));
  api.patch("/monitors/:id", async (req, res) =>
    res.apiSuccess(await service.update(req.user._id, req.params.id, req.body || {}))
  );
  api.delete("/monitors/:id", async (req, res) => res.apiSuccess(await service.remove(req.user._id, req.params.id)));
  api.post("/monitors/:id/run", async (req, res) => res.apiSuccess(await service.runNow(req.user._id, req.params.id)));

  return { api, init: service.init, stop: service.stop, removeData: service.removeData };
};
