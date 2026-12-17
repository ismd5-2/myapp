const express = require("express");
const auth = require("../middleware/auth");
const admin = require("../middleware/admin");
const recentAuth = require("../middleware/recentAuth");
const rateLimit = require("../middleware/rateLimit");
const devices = require("../services/androidDevices");
const notifications = require("../services/androidNotifications");
const router = express.Router();
router.use(auth, admin, (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.use("/mika", require("./mika"));
router.get("/", async (req, res) => res.apiSuccess(await devices.list(req)));
router.get("/:id/history", async (req, res) => res.apiSuccess(await devices.history(req, req.params.id)));
router.get("/:id/notifications", async (req, res) => res.apiSuccess(await notifications.history(req, req.params.id)));
router.get("/:id/network", async (req, res) => res.apiSuccess(await devices.networkHistory(req, req.params.id)));
router.get("/:id/network/export", async (req, res) => res.apiSuccess(await devices.networkExport(req, req.params.id)));
router.post("/", recentAuth, async (req, res) => res.apiSuccess(await devices.enroll(req), 201));
router.post("/:id/claim", recentAuth, async (req, res) => res.apiSuccess(await devices.claim(req, req.params.id)));
router.post("/:id/release", async (req, res) => res.apiSuccess(await devices.release(req, req.params.id)));
router.post(
  "/:id/commands",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 90, scope: "android-command", keyBy: req => String(req.user._id) }),
  async (req, res) => res.apiSuccess(await devices.dispatch(req, req.params.id), 202)
);
router.delete("/:id", recentAuth, async (req, res) => res.apiSuccess(await devices.revoke(req, req.params.id)));
router.delete("/:id/logs/:kind", recentAuth, async (req, res) =>
  res.apiSuccess(await devices.clearLogs(req, req.params.id))
);
router.delete("/:id/permanent", recentAuth, async (req, res) =>
  res.apiSuccess(await devices.remove(req, req.params.id))
);
module.exports = router;
