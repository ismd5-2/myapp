const express = require("express");
const middleware = require("../middleware");
const wallet = require("../services/wallet");
const recentAuth = require("../middleware/recentAuth");
const rateLimit = require("../middleware/rateLimit");
const idempotency = require("../services/apiIdempotency");
const api = express.Router();
api.use(middleware.auth);
api.get("/", async (req, res) => res.apiSuccess(await wallet.get(req.user._id)));
api.get("/transactions", async (req, res) => res.apiSuccess(await wallet.history(req.user._id, req.query)));
const admin = express.Router();
admin.use(middleware.auth, middleware.admin);
admin.get("/", async (req, res) => res.apiSuccess(await wallet.list(req.query)));
admin.get("/:userId", async (req, res) => res.apiSuccess(await wallet.get(req.params.userId)));
admin.get("/:userId/transactions", async (req, res) =>
  res.apiSuccess(await wallet.history(req.params.userId, req.query, true))
);
admin.post(
  "/:userId/adjustments",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 30, scope: "wallet-adjustment" }),
  async (req, res) =>
    res.apiSuccess(await wallet.adjust(req, req.params.userId, idempotency.requestBody(req)), 200, "wallet.adjusted")
);
module.exports = { api, admin };
