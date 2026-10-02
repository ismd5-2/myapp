/** Shared native host for Webhook Tester, Request Builder and Email Tools. */
module.exports = host => {
  const { express } = host;
  const { auth, rateLimit } = host.middleware;
  const service = require("./services/network-developer")(host);

  const api = express.Router();
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.use(auth, rateLimit({ windowMs: 60000, max: 120, scope: host.id + "-api" }));

  if (host.id === "webhook-tester") {
    api.get("/boxes", async (req, res) => res.apiSuccess(await service.listBoxes(req.user._id)));
    api.post("/boxes", async (req, res) =>
      res.apiSuccess(await service.createBox(req.user._id, req.body || {}), 201)
    );
    api.patch("/boxes/:id", async (req, res) =>
      res.apiSuccess(await service.updateBox(req.user._id, req.params.id, req.body || {}))
    );
    api.delete("/boxes/:id", async (req, res) =>
      res.apiSuccess(await service.removeBox(req.user._id, req.params.id))
    );
    api.post("/boxes/:id/clear", async (req, res) =>
      res.apiSuccess(await service.clearEvents(req.user._id, req.params.id))
    );
    api.get("/boxes/:id/events", async (req, res) =>
      res.apiSuccess(await service.listEvents(req.user._id, req.params.id))
    );

    const publicPages = express.Router();
    publicPages.use(rateLimit({ windowMs: 60000, max: 240, scope: "webhook-tester-public" }));
    publicPages.use("/:slug", async (req, res) => {
      const result = await service.captureWebhook(req.params.slug, req);
      return res.status(200).json({
        status: true,
        code: 200,
        message: "captured",
        data: result
      });
    });

    return {
      api,
      publicPages,
      removeData: service.removeData
    };
  }

  if (host.id === "request-builder") {
    api.post("/request", async (req, res) =>
      res.apiSuccess(
        await service.request(req.body?.url, {
          method: req.body?.method,
          headers: req.body?.headers,
          body: req.body?.body
        })
      )
    );
    return { api, removeData: service.removeData };
  }

  if (host.id === "email-tools") {
    api.post("/check", async (req, res) => res.apiSuccess(await service.emailCheck(req.body?.email)));
    return { api, removeData: service.removeData };
  }

  throw new Error("Unsupported network developer addon: " + host.id);
};
