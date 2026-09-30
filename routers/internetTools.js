/** Host API for built-in Internet utility addons. */
const express = require("express");
const auth = require("../middleware/auth");
const rateLimit = require("../middleware/rateLimit");
const manager = require("../services/addons/manager");
const tools = require("../services/addons/internetTools");
const monitors = require("../services/addons/internetMonitor");
const AppError = require("../services/appError");

const router = express.Router();
const TOOL_ADDONS = new Set([
  "domain-dns",
  "ssl-checker",
  "ip-lookup",
  "ping-tcp",
  "http-status",
  "http-headers",
  "uptime-monitor",
  "port-checker",
  "redirect-tester"
]);

router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.use(auth, rateLimit({ windowMs: 60000, max: 50, scope: "internet-tools" }));

async function allowed(id, user) {
  if (!TOOL_ADDONS.has(id)) throw new AppError(404, "addons.not_found");
  const doc = await manager.get(id);
  if (!manager.allowed(doc, user)) throw new AppError(404, "addons.not_found");
  return doc;
}

router.get("/uptime-monitor/monitors", async (req, res) => {
  await allowed("uptime-monitor", req.user);
  return res.apiSuccess(await monitors.list(req.user._id));
});

router.post("/uptime-monitor/monitors", async (req, res) => {
  await allowed("uptime-monitor", req.user);
  return res.apiSuccess(await monitors.create(req.user._id, req.body || {}), 201);
});

router.patch("/uptime-monitor/monitors/:id", async (req, res) => {
  await allowed("uptime-monitor", req.user);
  return res.apiSuccess(await monitors.update(req.user._id, req.params.id, req.body || {}));
});

router.delete("/uptime-monitor/monitors/:id", async (req, res) => {
  await allowed("uptime-monitor", req.user);
  return res.apiSuccess(await monitors.remove(req.user._id, req.params.id));
});

router.post("/uptime-monitor/monitors/:id/run", async (req, res) => {
  await allowed("uptime-monitor", req.user);
  return res.apiSuccess(await monitors.runNow(req.user._id, req.params.id));
});

router.post("/:tool", async (req, res) => {
  const id = req.params.tool;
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

module.exports = router;
module.exports.TOOL_ADDONS = TOOL_ADDONS;
