/**
 * Router tích hợp bên thứ ba: /api/integrations/*
 *   - Telegram webhook (xác thực bằng secret trong URL, được miễn CSRF).
 *   - Pusher auth cho kênh realtime riêng của từng người dùng.
 *   - TMProxy (chỉ admin).
 */
const express = require("express");
const middleware = require("../middleware");
const telegram = require("../services/telegram");
const tmproxy = require("../services/tmproxy");
const config = require("../services/config");
const realtime = require("../services/realtime");
const githubWebhook = require("../services/githubWebhook");
const rateLimit = require("../middleware/rateLimit");
const links = require("../services/zaloBot/links");
const inbox = require("../services/zaloBot/inbox");
const outbox = require("../services/zaloBot/outbox");
const access = require("../services/mcp/policy");
const router = express.Router();
const facebook = require("../services/facebook/hooks");
const facebookLimit = rateLimit({ windowMs: 60000, max: 120, scope: "facebook-webhook" });
router.get("/facebook/webhook", facebookLimit, facebook.verify);
router.post("/facebook/webhook", facebookLimit, facebook.receive("page"));
router.post(
  "/facebook/bridge",
  rateLimit({ windowMs: 60000, max: 120, scope: "facebook-bridge" }),
  facebook.receive("personal")
);
router.post("/zalo/webhook/:botRef", rateLimit({ windowMs: 60000, max: 120, scope: "zalo-webhook" }), (req, res) =>
  links.receive(req, res, (bot, message, value) => inbox.ingest(bot, message, value, access, outbox, req.body))
);
for (const id of ["github", "telegram", "telegram-bot"])
  router.use("/" + id + "/webhook", (_req, res, next) => {
    const left = Number(config.get("defense_pause_" + (id === "telegram-bot" ? "telegram" : id), 0)) - Date.now();
    if (left <= 0 || !Number.isFinite(left)) return next();
    res.set("Retry-After", String(Math.ceil(left / 1000)));
    return res.apiError(503, "security_defense.temporarily_paused");
  });
router.post(
  "/telegram-bot/webhook/:botRef",
  rateLimit({ windowMs: 60000, max: 120, scope: "telegram-bot-webhook" }),
  (req, res) =>
    links.telegram.receive(
      req,
      res,
      (bot, message, value, raw) => inbox.telegram.ingest(bot, message, value, access, outbox.telegram, raw),
      outbox.telegram
    )
);
router.post("/github/webhook", rateLimit({ windowMs: 60000, max: 120, scope: "github-webhook" }), async (req, res) => {
  const { status, ...data } = await githubWebhook.receive(req);
  if (status === 404) return res.apiError(404, "errors.not_found");
  if (status === 401 || status === 403) return res.apiError(status, "errors.forbidden");
  if (status === 400) return res.apiError(400, "errors.validation");
  return res.apiSuccess(data, status);
});
router.post("/telegram/webhook/:secret", async (req, res, next) => {
  try {
    const expected = String(config.get("telegram_webhook_secret", process.env.TELEGRAM_WEBHOOK_SECRET) || "");
    if (!expected || req.params.secret !== expected) return res.apiError(404, "errors.not_found");
    const header = req.get("x-telegram-bot-api-secret-token");
    if (config.get("login_telegram_enabled", false) && header !== expected)
      return res.apiError(404, "errors.not_found");
    await telegram.handleUpdate(req.body, config.get("telegram_language", "vi"));
    return res.apiSuccess();
  } catch (e) {
    next(e);
  }
});

router.post("/pusher/auth", middleware.auth, (req, res) => {
  const channel = String(req.body?.channel_name || "");
  const socketId = String(req.body?.socket_id || "");
  const expected = realtime.userChannel(req.user._id);
  if (channel !== expected || !/^\d+\.\d+$/.test(socketId)) return res.apiError(403, "errors.forbidden");
  const payload = realtime.pusherAuth(socketId, channel);
  if (!payload) return res.apiError(503, "realtime.not_configured");
  return res.json(payload);
});
router.use("/tmproxy", middleware.auth, middleware.admin, (req, res, next) => {
  if (req.user.role !== "admin") return res.apiError(403, "errors.forbidden");
  res.set("Cache-Control", "no-store");
  next();
});
function publicProxy(result) {
  const { public_ip, isp_name, location_name, https, socks5, timeout, next_request, expired_at } = result.data;
  return {
    code: result.code,
    data: { public_ip, isp_name, location_name, https, socks5, timeout, next_request, expired_at }
  };
}
router.get("/tmproxy/current", async (req, res, next) => {
  try {
    return res.apiSuccess(publicProxy(await tmproxy.getCurrentProxy()));
  } catch (e) {
    next(e);
  }
});
router.post("/tmproxy/new", async (req, res, next) => {
  try {
    return res.apiSuccess(publicProxy(await tmproxy.getNewProxy(req.body?.location || "random", req.body?.isp || 0)));
  } catch (e) {
    next(e);
  }
});
router.post("/tmproxy/test", async (req, res, next) => {
  try {
    return res.apiSuccess(await tmproxy.testProxy(req.body?.proxy));
  } catch (e) {
    next(e);
  }
});
module.exports = router;
