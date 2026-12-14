"use strict";
const router = require("express").Router();
const { requireAction } = require("../middleware/adminAction");
const management = require("../services/mcp/management");
const inspection = require("../services/mcp/inspection");
const oauth = require("../services/mcp/oauth");

// Mounted behind the normal Admin auth, permissions, CSRF and device gate.
router.use((_req, res, next) => {
  res.locals.mcpPrivate = true;
  res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
  next();
});
router.get("/", async (req, res) => res.apiSuccess(await management.overview(req)));
router.put(
  "/policy",
  (req, res, next) => (req.body?.enabled === false ? next() : requireAction(req, res, next)),
  async (req, res) => res.apiSuccess(await management.toggle(req))
);
router.post("/clients", requireAction, async (req, res) => res.apiSuccess(await management.register(req), 201));
router.post("/clients/:id/pause", async (req, res) => res.apiSuccess(await management.setPaused(req, true)));
router.post("/clients/:id/resume", requireAction, async (req, res) =>
  res.apiSuccess(await management.setPaused(req, false))
);
router.post("/clients/:id/preview", requireAction, async (req, res) => res.apiSuccess(await inspection.preview(req)));
router.get("/clients/:id/activity", async (req, res) => res.apiSuccess(await inspection.activity(req)));
router.post("/clients/:id/revoke", async (req, res) => res.apiSuccess(await management.remove(req, false)));
router.delete("/clients/:id", requireAction, async (req, res) => res.apiSuccess(await management.remove(req, true)));
router.post("/consent/inspect", async (req, res) => res.apiSuccess(await oauth.consent(req)));
router.post(
  "/consent/decide",
  (req, res, next) => (req.body?.accept === false ? next() : requireAction(req, res, next)),
  async (req, res) => res.apiSuccess(await oauth.consent(req, true))
);
module.exports = router;
