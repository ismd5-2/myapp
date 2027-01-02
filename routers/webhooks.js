const express = require("express");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const services = require("../services");
const validation = require("../services/validation");
const rateLimit = require("../middleware/rateLimit");
const router = express.Router();
router.use(auth, admin);
const id = req => validation.objectId(req.params.id);
async function audit(req, action, target) {
  await services.audit.record(req, { action: "webhook." + action, resource: "webhook", target });
}
router.get("/", async (req, res) => res.apiSuccess(await services.webhooks.list(req.query)));
router.get("/events", async (req, res) => res.apiSuccess(await services.webhooks.eventNames()));
router.get("/options", async (req, res) => res.apiSuccess(await services.webhooks.options(req.query)));
router.get("/summary", async (req, res) => res.apiSuccess(await services.webhooks.summary()));
router.get("/trends", async (req, res) => res.apiSuccess(await services.webhooks.trends(req.query.days)));
router.post(
  "/deliveries/replay",
  rateLimit({
    scope: "webhook-replay",
    max: 2,
    windowMs: 60000,
    exemptAdmin: false,
    store: "mongo",
    failClosed: true,
    keyBy: req => String(req.user._id)
  }),
  async (req, res) => {
    const result = await services.webhooks.batch(req.body, req.user._id);
    await audit(req, "batch", req.body.batchId);
    return res.apiSuccess(result, 202);
  }
);
router.post("/:id/inbound", async (req, res) => {
  const result = await services.webhooks.configureInbound(id(req), req.body?.action, req.user._id);
  await audit(req, "inbound." + result.action, req.params.id);
  res.set("Cache-Control", "no-store");
  return res.apiSuccess(result);
});
router.get("/deliveries", async (req, res) => res.apiSuccess(await services.webhooks.logs(req.query)));
router.get("/deliveries/:id", async (req, res) => res.apiSuccess(await services.webhooks.detail(id(req))));
router.post("/deliveries/:id/retry", async (req, res) => {
  const result = await services.webhooks.retry(id(req));
  await audit(req, "retry", req.params.id);
  return res.apiSuccess(result, 202);
});
router.post("/", async (req, res) => {
  const result = await services.webhooks.create(req.body, req.user._id);
  await audit(req, "create", result.endpoint._id);
  return res.apiSuccess(result, 201);
});
router.patch("/:id", async (req, res) => {
  const result = await services.webhooks.update(id(req), req.body || {});
  await audit(req, "update", req.params.id);
  return res.apiSuccess(result);
});
router.post("/:id/rotate", async (req, res) => {
  const result = await services.webhooks.rotate(id(req));
  await audit(req, "rotate", req.params.id);
  return res.apiSuccess(result);
});
router.post("/:id/test", async (req, res) => {
  const result = await services.webhooks.testEndpoint(id(req), req.user._id);
  await audit(req, "test", req.params.id);
  return res.apiSuccess(result, 202);
});
router.delete("/:id", async (req, res) => {
  await services.webhooks.remove(id(req), req);
  await audit(req, "delete", req.params.id);
  return res.apiSuccess(null);
});
module.exports = router;
