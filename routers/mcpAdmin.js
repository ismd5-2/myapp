"use strict";
const router = require("express").Router();
const { requireAction } = require("../middleware/adminAction");
const management = require("../services/mcp/management");
const inspection = require("../services/mcp/inspection");
const approvals = require("../services/mcp/approvals");
const sessions = require("../services/mcp/sessions");
const oauth = require("../services/mcp/oauth");

// Mounted behind the normal Admin auth, permissions, CSRF and device gate.
router.use((_req, res, next) => {
  res.locals.mcpPrivate = true;
  res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
  next();
});
const remotes = require("../services/mcp/remotes");
const recent = require("../middleware/recentAuth");
const chatgpt = require("../services/mcp/chatgpt/controller");
router.get("/chatgpt/relay", async (req, res) => {
  require("../services/mcp/chatgpt/store").permit(req.user);
  const origin = require("../services/mcp/policy").origin();
  if (!origin.startsWith("https://")) return res.status(403).end();
  const script = await require("node:fs/promises").readFile(require.resolve("../scripts/chatgpt-login.cjs"), "utf8");
  res
    .attachment("chatgpt-login.cjs")
    .type("text/plain")
    .send(script.replace('"__SITE_ORIGIN__"', JSON.stringify(origin)));
});
router.post(
  "/chatgpt/:operation",
  requireAction,
  recent,
  require("../middleware/rateLimit")({
    windowMs: 60000,
    max: 45,
    scope: "chatgpt-agent",
    keyBy: req => String(req.user._id),
    store: "mongo",
    failClosed: true,
    exemptAdmin: false
  }),
  async (req, res) => res.apiSuccess(await chatgpt.run(req))
);
const facebookApi = require("../services/channelApi/router")(require("../services/channelApi/facebook"));
router.use("/facebook/api", facebookApi);
require("../services/apiMonitor").addMount("/api/admin/core/mcp/facebook/api", [facebookApi]);
const facebookAdmin = require("../services/facebook/admin");
router.get("/facebook/accounts", async (req, res) => res.apiSuccess(await facebookAdmin.overview(req)));
router.post(
  "/facebook/accounts",
  requireAction,
  recent,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 15, scope: "mcp-facebook-admin" }),
  async (req, res) => res.apiSuccess(await facebookAdmin.manage(req))
);
router.post(
  "/facebook/login",
  requireAction,
  recent,
  require("../middleware/rateLimit")({
    windowMs: 300000,
    max: 10,
    scope: "facebook-sign-in",
    keyBy: req => String(req.user._id),
    store: "mongo",
    failClosed: true,
    exemptAdmin: false
  }),
  async (req, res) => {
    if (!req.is("application/json") || (process.env.NODE_ENV === "production" && !req.secure))
      return res.status(403).end();
    const controller = new AbortController();
    res.once("close", () => {
      if (!res.writableEnded) controller.abort();
    });
    res.apiSuccess(await facebookAdmin.manage(req, controller.signal));
  }
);
const operations = require("../services/facebook/operations");
const fbAgent = require("../services/facebook/agentAdmin");
router.post(
  "/facebook/agent",
  requireAction,
  recent,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 40, scope: "facebook-agent-admin" }),
  require("express").json({ limit: "14mb", inflate: false }),
  async (req, res) => res.apiSuccess(await fbAgent.manage(req))
);
router.post(
  "/facebook/operations",
  requireAction,
  recent,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 15, scope: "facebook-operations" }),
  async (req, res) => res.apiSuccess(await operations.execute(req))
);
const agents = require("../services/mcp/agents");
const desk = require("../services/mcp/desk/controller");
router.post(
  "/desk/:operation",
  requireAction,
  recent,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 30, scope: "mcp-desk" }),
  async (req, res) => res.apiSuccess(await desk.handle(req))
);
router.post(
  "/extensions/preview",
  requireAction,
  recent,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 10, scope: "mcp-addon-preview" }),
  async (req, res) => {
    const access = require("../services/mcp/policy");
    const ext = require("../services/mcp/extensions");
    const AppError = require("../services/appError");
    const check = async () => {
      const user = await access.adminActor(req);
      if (!user) throw new AppError(403, "errors.forbidden");
      access.requireGrant(user);
      access.requireGrant(user, "addons.manage");
      await require("../services/mcp/safety").guard(epoch);
    };
    const epoch = { emergencyEpoch: await require("../services/mcp/safety").guard() };
    await check();
    if (!ext.extension.safeParse(req.body).success) throw new AppError(400, "mcp.invalid");
    await access.receipt(req, "addon_preview", null, "admit", "extension");
    const result = await ext.read({ extension: req.body, binding: req.body.revision });
    if (!result) throw new AppError(409, "mcp.stale");
    await access.receipt(req, "addon_preview", null, "allow", "extension");
    await check();
    if (!(await ext.resolve(req.body))) throw new AppError(409, "mcp.stale");
    res.apiSuccess(ext.definition.outputSchema.parse(result));
  }
);
router.put("/action", requireAction, recent, async (req, res) =>
  res.apiSuccess(await require("../services/mcp/safety").setAction(req))
);
router.put("/control", requireAction, recent, async (req, res) =>
  res.apiSuccess(await require("../services/mcp/safety").control(req))
);
const flows = require("../services/mcp/flows");
router.get("/flow", async (req, res) => res.apiSuccess(await flows.view(req)));
router.post(
  "/flow/preview",
  requireAction,
  recent,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 8, scope: "mcp-flow-preview" }),
  async (req, res) => res.apiSuccess(await flows.preview(req))
);
router.put("/flow", requireAction, recent, async (req, res) => res.apiSuccess(await flows.save(req)));
router.delete("/flow/:revision", requireAction, async (req, res) => res.apiSuccess(await flows.pause(req)));
router.post("/flow/decision", requireAction, recent, async (req, res) => res.apiSuccess(await flows.decide(req)));
const automation = require("../services/mcp/automation");
router.get("/watch", async (req, res) => res.apiSuccess(await automation.list(req)));
router.put("/watch/:name", requireAction, recent, async (req, res) => res.apiSuccess(await automation.save(req)));
router.delete("/watch/:name/:revision", requireAction, async (req, res) =>
  res.apiSuccess(await automation.disable(req))
);
router.get("/agents", async (req, res) => res.apiSuccess(await agents.list(req)));
router.put("/agents/:kind", requireAction, recent, async (req, res) => res.apiSuccess(await agents.save(req)));
router.delete("/agents/:kind/:revision", async (req, res) => res.apiSuccess(await agents.disable(req)));
router.post(
  "/agents/:kind/run",
  requireAction,
  recent,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 8, scope: "mcp-report-run" }),
  async (req, res) => res.apiSuccess(await agents.run(req))
);
router.get("/extensions", async (req, res) => {
  const access = require("../services/mcp/policy");
  access.requireGrant(req.user);
  access.requireGrant(req.user, "addons.manage");
  res.apiSuccess({ items: await require("../services/mcp/extensions").list() });
});
router.get("/remotes", async (req, res) => res.apiSuccess(await remotes.list(req)));
router.post("/remotes/:provider", requireAction, recent, async (req, res) =>
  res.apiSuccess(await remotes.add(req), 201)
);
router.delete("/remotes/:provider/:revision", requireAction, async (req, res) =>
  res.apiSuccess(await remotes.remove(req))
);
router.post(
  "/remotes/:provider/read",
  requireAction,
  recent,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 10, scope: "mcp-external-read" }),
  async (req, res) => res.apiSuccess(await remotes.run(req))
);
router.get("/approvals", async (req, res) => res.apiSuccess(await approvals.list(req)));
const acceptOnly = handler => (req, res, next) => (req.body?.accept === false ? next() : handler(req, res, next));
router.post(
  "/approvals/:id",
  acceptOnly(requireAction),
  acceptOnly(require("../middleware/recentAuth")),
  acceptOnly(require("../middleware/rateLimit")({ windowMs: 60000, max: 8, scope: "task-center-native-action" })),
  async (req, res) => res.apiSuccess(await approvals.decide(req))
);
router.get("/library", async (req, res) => res.apiSuccess(await require("../services/mcp/knowledge").library(req)));
router.get("/dashboard", async (req, res) => res.apiSuccess(await inspection.dashboard(req)));
router.get("/", async (req, res) => res.apiSuccess(await management.overview(req)));
router.put(
  "/policy",
  (req, res, next) => (req.body?.enabled === false ? next() : requireAction(req, res, next)),
  async (req, res) => res.apiSuccess(await management.toggle(req))
);
router.post("/clients", requireAction, async (req, res) => res.apiSuccess(await management.register(req), 201));
router.post(
  "/clients/:id/zalo-policy",
  requireAction,
  recent,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 30, scope: "mcp-zalo-policy" }),
  async (req, res) => res.apiSuccess(await require("../services/mcp/zaloSettings").update(req))
);
router.use("/clients/:id/zalo-webhook", require("../services/zaloBot/webhook").router());
router.post(
  "/clients/:id/telegram-policy",
  requireAction,
  recent,
  require("../middleware/rateLimit")({ windowMs: 60000, max: 30, scope: "mcp-telegram-policy" }),
  async (req, res) => res.apiSuccess(await require("../services/mcp/zaloSettings").telegram.update(req))
);
router.use("/clients/:id/telegram-webhook", require("../services/zaloBot/webhook").telegram.router());
router.put("/clients/:id/duration", requireAction, recent, async (req, res) =>
  res.apiSuccess(await management.setDuration(req))
);
router.post("/clients/:id/pause", async (req, res) => res.apiSuccess(await management.setPaused(req, true)));
router.post("/clients/:id/resume", requireAction, async (req, res) =>
  res.apiSuccess(await management.setPaused(req, false))
);
router.post("/clients/:id/preview", requireAction, async (req, res) => res.apiSuccess(await inspection.preview(req)));
router.get("/clients/:id/diagnostics", async (req, res) => res.apiSuccess(await inspection.diagnostics(req)));
router.get("/clients/:id/activity", async (req, res) => res.apiSuccess(await inspection.activity(req)));
router.delete("/clients/:id/sessions/:ref", async (req, res) => res.apiSuccess(await sessions.revokeOne(req)));
router.post("/clients/:id/revoke", async (req, res) => res.apiSuccess(await management.remove(req, false)));
router.delete("/clients/:id", requireAction, async (req, res) => res.apiSuccess(await management.remove(req, true)));
router.post("/consent/inspect", async (req, res) => res.apiSuccess(await oauth.consent(req)));
router.post(
  "/consent/decide",
  (req, res, next) => (req.body?.accept === false ? next() : requireAction(req, res, next)),
  async (req, res) => res.apiSuccess(await oauth.consent(req, true))
);
module.exports = router;
