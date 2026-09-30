module.exports = host => {
  /** Host API for built-in Internet utility addons. */
  const { express } = host;
  const { auth, rateLimit } = host.middleware;

  const { manager, AppError } = host.services;
  const tools = host.tools;
  const monitors = host.monitors;

  const router = express.Router();
  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(auth, rateLimit({ windowMs: 60000, max: 50, scope: "internet-tools" }));

  const allowed = require("../middleware/active")(host);

  if (host.id === "uptime-monitor") {
    router.get("/monitors", async (req, res) => {
      await allowed("uptime-monitor", req.user);
      return res.apiSuccess(await monitors.list(req.user._id));
    });

    router.post("/monitors", async (req, res) => {
      await allowed("uptime-monitor", req.user);
      return res.apiSuccess(await monitors.create(req.user._id, req.body || {}), 201);
    });

    router.patch("/monitors/:id", async (req, res) => {
      await allowed("uptime-monitor", req.user);
      return res.apiSuccess(await monitors.update(req.user._id, req.params.id, req.body || {}));
    });

    router.delete("/monitors/:id", async (req, res) => {
      await allowed("uptime-monitor", req.user);
      return res.apiSuccess(await monitors.remove(req.user._id, req.params.id));
    });

    router.post("/monitors/:id/run", async (req, res) => {
      await allowed("uptime-monitor", req.user);
      return res.apiSuccess(await monitors.runNow(req.user._id, req.params.id));
    });
  }
  router.post("/", async (req, res) => {
    const id = host.id;
    await allowed(id, req.user);
    const body = req.body || {};

    const handlers = {
      "domain-dns": () => tools.domainDns(body.domain),
      "ssl-checker": () => tools.sslCheck(body.host, body.port),
      "ip-lookup": () => tools.ipLookup(body.ip || req.ip),
      "ping-tcp": () => tools.tcpCheck(body.host, body.port),
      "http-status": () => tools.httpStatuses(body.urls),
      "http-headers": async () => {
        const result = await tools.httpInspect(body.url, { maxRedirects: 5, maxBytes: 4096 });
        delete result.body;
        return result;
      },
      "port-checker": () => tools.portCheck(body.host, body.ports),
      "redirect-tester": async () => {
        const result = await tools.httpInspect(body.url, { maxRedirects: 10, maxBytes: 2048 });
        return {
          requestedUrl: result.requestedUrl,
          finalUrl: result.finalUrl,
          statusCode: result.statusCode,
          statusMessage: result.statusMessage,
          redirects: result.redirects,
          resolvedAddress: result.resolvedAddress,
          totalDurationMs: result.totalDurationMs
        };
      }
    };

    if (!handlers[id]) throw new AppError(400, "internet_tools.invalid_input");
    return res.apiSuccess(await handlers[id]());
  });

  return router;
};
