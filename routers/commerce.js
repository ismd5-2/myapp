const express = require("express"),
  middleware = require("../middleware"),
  service = require("../services/commerce"),
  recentAuth = require("../middleware/recentAuth"),
  rateLimit = require("../middleware/rateLimit"),
  idempotency = require("../services/apiIdempotency");
const categories = require("../services/commerceCategories");
const api = express.Router();
api.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
}, middleware.auth);
api.get("/categories", async (req, res) => res.apiSuccess(await categories.list(req)));
api.get("/products", async (req, res) => res.apiSuccess(await service.catalog(req)));
api.get("/products/:id", async (req, res) => res.apiSuccess(await service.customerProduct(req, req.params.id)));
api.get("/products/:id/image", async (req, res) =>
  res.type("image/webp").send(await service.productImage(req, req.params.id))
);
api.get("/cart", async (req, res) => res.apiSuccess(await service.getCart(req)));
api.put("/cart", rateLimit({ windowMs: 60000, max: 30, scope: "shop-cart" }), async (req, res) =>
  res.apiSuccess(await service.setCart(req, req.body))
);
api.post("/checkout", recentAuth, rateLimit({ windowMs: 60000, max: 20, scope: "shop-checkout" }), async (req, res) =>
  res.apiSuccess(await service.checkout(req, idempotency.requestBody(req)))
);
api.get("/orders", async (req, res) => res.apiSuccess(await service.orders(req, req.query)));
api.get("/orders/:id", async (req, res) => res.apiSuccess(await service.customerOrder(req, req.params.id)));
api.get("/entitlements", async (req, res) => res.apiSuccess(await service.entitlements(req)));
const admin = express.Router();
admin.use(
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  },
  middleware.auth,
  middleware.admin
);
admin.get("/categories", async (req, res) => res.apiSuccess(await categories.list(req, true)));
admin.post("/categories", recentAuth, async (req, res) => res.apiSuccess(await categories.save(req, null, req.body)));
admin.put("/categories/:id", recentAuth, async (req, res) =>
  res.apiSuccess(await categories.save(req, req.params.id, req.body))
);
admin.delete("/categories/:id", recentAuth, async (req, res) =>
  res.apiSuccess(await categories.discard(req, req.params.id, req.body?.revision))
);
admin.get("/products", async (req, res) => res.apiSuccess(await service.catalog(req, true)));
admin.get("/products/:id", async (req, res) => res.apiSuccess(await service.adminProduct(req, req.params.id)));
admin.get("/products/:id/image", async (req, res) =>
  res.type("image/webp").send(await service.productImage(req, req.params.id, true))
);
admin.post("/products", recentAuth, async (req, res) => res.apiSuccess(await service.saveProduct(req, null, req.body)));
admin.put("/products/:id", recentAuth, async (req, res) =>
  res.apiSuccess(await service.saveProduct(req, req.params.id, req.body))
);
admin.delete("/products/:id", recentAuth, async (req, res) =>
  res.apiSuccess(await service.discardProduct(req, req.params.id, req.body))
);
admin.get("/reconciliation", async (req, res) =>
  res.apiSuccess(await require("../services/adminReview").reconcile(req, req.query))
);
admin.get("/orders", async (req, res) => res.apiSuccess(await service.orders(req, req.query, true)));
admin.post("/orders/:id/refund", recentAuth, async (req, res) =>
  res.apiSuccess(await service.refund(req, req.params.id, req.body))
);
admin.get("/addons", async (req, res) =>
  res.apiSuccess(await require("../models/Addon").find().select("_id manifest.name enabled").lean())
);
module.exports = { api, admin };
