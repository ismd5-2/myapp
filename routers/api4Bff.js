const express = require("express");
const middleware = require("../middleware");
const gateway = require("../services/api4Gateway");
const bff = require("../services/api4Bff");
const rateLimit = require("../middleware/rateLimit");

const router = express.Router();
router.use(
  gateway.middleware,
  middleware.auth,
  rateLimit({
    windowMs: 60000,
    max: 60,
    scope: "api4-bff",
    keyBy: req => String(req.user._id),
    failClosed: process.env.RATE_LIMIT_FAIL_CLOSED === "true"
  })
);
router.get("/meta", (req, res) => res.apiSuccess(gateway.manifest()));
router.get("/web/dashboard", async (req, res) => res.apiSuccess(await bff.dashboard(req)));
router.get("/web/bootstrap", async (req, res) => res.apiSuccess(await bff.web(req)));
router.get("/mobile/bootstrap", async (req, res) => res.apiSuccess(await bff.mobile(req)));
// Retain the same admin device-trust and role/permission gates as /api/admin.
router.get("/admin/overview", middleware.admin, async (req, res) => res.apiSuccess(await bff.admin(req)));
router.get("/admin/dashboard", middleware.admin, (req, res) =>
  res.apiSuccess(require("../services/adminOperations").snapshot(req.user, req.query))
);
module.exports = router;
