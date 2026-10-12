const express = require("express"),
  middleware = require("../middleware"),
  service = require("../services/affiliate"),
  recentAuth = require("../middleware/recentAuth"),
  rateLimit = require("../middleware/rateLimit");
const api = express.Router(),
  admin = express.Router(),
  links = express.Router();
const noStore = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
};
links.get("/r/:code", rateLimit({ windowMs: 60000, max: 30, scope: "affiliate-click" }), async (req, res) =>
  service.click(req, res, req.params.code)
);
api.use(noStore, middleware.auth);
api.get("/", async (req, res) => res.apiSuccess(await service.summary(req)));
api.get("/commissions", async (req, res) => res.apiSuccess(await service.list(req, req.query)));
api.post(
  "/commissions/:id/transfer",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 20, scope: "affiliate-transfer" }),
  async (req, res) => res.apiSuccess(await service.transfer(req, req.params.id))
);
admin.use(noStore, middleware.auth, middleware.admin);
admin.get("/policies", async (req, res) => res.apiSuccess(await service.adminPolicies(req.query)));
admin.put("/policies/:id", recentAuth, async (req, res) =>
  res.apiSuccess(await service.savePolicy(req, req.params.id, req.body))
);
admin.get("/commissions", async (req, res) => res.apiSuccess(await service.list(req, req.query, true)));
admin.post(
  "/commissions/:id/decision",
  recentAuth,
  rateLimit({ windowMs: 60000, max: 30, scope: "affiliate-decision" }),
  async (req, res) => res.apiSuccess(await service.decide(req, req.params.id, req.body))
);
module.exports = { api, admin, links };
