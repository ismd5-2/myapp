const express = require("express");
const middleware = require("../middleware");
const deposits = require("../services/walletDeposits");
const recentAuth = require("../middleware/recentAuth");
const rateLimit = require("../middleware/rateLimit");
const api = express.Router();
api.use(middleware.auth);
api.get("/settings", async (req, res) => res.apiSuccess(await deposits.settings()));
api.get("/", async (req, res) => res.apiSuccess(await deposits.list(req.user._id, req.query)));
api.post("/", rateLimit({ windowMs: 60000, max: 10, scope: "deposit-create" }), async (req, res) =>
  res.apiSuccess(await deposits.create(req, req.body))
);
const admin = express.Router();
admin.use(middleware.auth, middleware.admin);
admin.get("/settings", async (req, res) => res.apiSuccess(await deposits.settings()));
admin.put("/settings", recentAuth, async (req, res) => res.apiSuccess(await deposits.saveSettings(req, req.body)));
admin.get("/", async (req, res) => res.apiSuccess(await deposits.list(null, req.query, true)));
admin.post(
  "/:id/review",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 30, scope: "deposit-review" }),
  async (req, res) => res.apiSuccess(await deposits.review(req, req.params.id, req.body))
);
module.exports = { api, admin };
