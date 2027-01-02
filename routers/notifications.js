/**
 * Router thông báo của người dùng đang đăng nhập: /api/notifications/*
 * Gồm hộp thư trong ứng dụng và quản lý đăng ký Web Push theo từng phiên.
 */
const express = require("express");
const middleware = require("../middleware");
const notifications = require("../services/notification");
const preferences = require("../services/notificationPreferences");
const router = express.Router();
router.use(middleware.auth);
router.use("/zalo", require("../services/zaloBot/admin").router(false));
router.use("/telegram", require("../services/zaloBot/admin").telegram.router(false));
const push = require("../services/push");
const validation = require("../services/validation");
const rateLimit = require("../middleware/rateLimit");
router.get("/inbox", async (req, res) =>
  res.apiSuccess(await notifications.inbox(req.user._id, req.lang, req.query, req.user))
);
router.get("/preferences", async (req, res) => res.apiSuccess(await preferences.get(req.user._id)));
router.patch(
  "/preferences",
  rateLimit({ windowMs: 60000, max: 20, scope: "notification-preferences" }),
  async (req, res) => res.apiSuccess(await preferences.update(req.user._id, req.body || {}))
);
router.get("/push/status", async (req, res) => res.apiSuccess(await push.status(req.user._id, req.authSessionId)));
router.post("/push/key", rateLimit({ windowMs: 60000, max: 10, scope: "push-key" }), async (req, res) =>
  res.apiSuccess({ publicKey: await push.publicKey() })
);
router.post("/push/subscribe", rateLimit({ windowMs: 60000, max: 10, scope: "push-subscribe" }), async (req, res) => {
  await push.subscribe(req.user._id, req.authSessionId, req.body, req.lang);
  return res.apiSuccess(null);
});
router.delete("/push/subscribe", async (req, res) => {
  await push.unsubscribe(req.user._id, req.authSessionId);
  return res.apiSuccess(null);
});
router.get("/", async (req, res, next) => {
  try {
    return res.apiSuccess(
      await notifications.list(
        req.user._id,
        req.lang,
        { limit: req.query.limit, unreadOnly: req.query.unread === "1" },
        req.user
      )
    );
  } catch (e) {
    next(e);
  }
});
router.delete("/:id", rateLimit({ windowMs: 60000, max: 60, scope: "notification-trash" }), async (req, res) => {
  validation.objectId(req.params.id);
  await notifications.discard(req, req.params.id);
  res.apiSuccess(null);
});
function setReadState(read) {
  return async (req, res) => {
    validation.objectId(req.params.id);
    const item = await notifications.markRead(req.user._id, req.params.id, req.user, read);
    if (!item) return res.apiError(404, "notifications.not_found");
    return read ? res.apiSuccess(null, 200, "notifications.marked_read") : res.apiSuccess(null);
  };
}
router.patch("/:id/read", setReadState(true));
router.patch("/:id/unread", setReadState(false));
router.post("/read-all", async (req, res, next) => {
  try {
    await notifications.markAllRead(req.user._id, req.user);
    return res.apiSuccess(null, 200, "notifications.all_read");
  } catch (e) {
    next(e);
  }
});
module.exports = router;
