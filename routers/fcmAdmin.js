"use strict";
const router = require("express").Router();
const { requireConfiguredAction: requireAction } = require("../middleware/adminAction");
const permissions = require("../services/adminPermissions");
const fcm = require("../services/notifyVnFcm");

router.use((req, res, next) => {
  res.locals.mcpPrivate = true;
  res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
  if (!permissions.can(req.user, "secrets.read")) return res.apiError(403, "errors.forbidden");
  next();
});
router.get("/", async (req, res) => res.apiSuccess(await fcm.settings(req)));
router.get("/devices", async (req, res) => res.apiSuccess(await fcm.list(req, true)));
router.get("/logs", async (req, res) => res.apiSuccess(await fcm.list(req, false)));
const change = action => async (req, res) => res.apiSuccess(await fcm.change(req, action));
router.put("/config", requireAction, change("configure"));
router.put("/state", requireAction, change("toggle"));
router.post("/check", requireAction, change("check"));
router.post("/devices/:id/test", requireAction, change("test"));
router.put("/devices/:id", requireAction, change("block"));
module.exports = router;
