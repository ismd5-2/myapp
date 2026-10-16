/** Public checkout keeps CSRF and rate limits; menu edits and order lists require staff. */
module.exports = ({ host, service }) => {
  const { express, middleware, services } = host;
  const crypto = require("node:crypto");
  const api = express.Router(),
    publicPages = express.Router(),
    tables = express.Router();
  publicPages.use((req, res, next) => {
    let guestId = req.cookies?.food_guest_id;
    if (typeof guestId !== "string" || !/^[a-f0-9]{32}$/.test(guestId)) {
      guestId = crypto.randomBytes(16).toString("hex");
      res.cookie("food_guest_id", guestId, {
        httpOnly: true,
        secure: req.secure || process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 365 * 86400000
      });
    }
    req.foodGuestId = guestId;
    next();
  });
  const json = handler => async (req, res, next) => {
    try {
      return res.apiSuccess(await handler(req));
    } catch (error) {
      if (error.statusCode && error.statusCode < 500) return res.apiError(error.statusCode, error.i18nKey, error.vars);
      next(error);
    }
  };
  api.use((req, res, next) =>
    ["admin", "moderator"].includes(req.user?.role) ? next() : next(new services.AppError(403, "errors.forbidden"))
  );
  api.get(
    "/table-qr",
    json(req => service.tableQr(req.query.table))
  );
  api.get(
    "/context",
    json(async req => ({
      canEditMenu: req.user.role === "admin",
      currentUserId: String(req.user._id),
      recipients: req.user.role === "admin" ? await service.recipients() : []
    }))
  );
  api.get(
    "/menu",
    json(() => service.menu(true))
  );
  api.put(
    "/menu",
    (req, res, next) => (req.user.role === "admin" ? next() : next(new services.AppError(403, "errors.forbidden"))),
    json(req => service.saveMenu(req.body, req.user))
  );
  api.get(
    "/orders",
    json(req => service.orders(req.query))
  );
  api.get(
    "/statistics",
    json(req => service.statistics(req.query))
  );
  api.get(
    "/feedback",
    json(req => service.feedbackList(req.query))
  );
  api.post(
    "/feedback/:orderId/:productId/visibility",
    (req, res, next) => (req.user.role === "admin" ? next() : next(new services.AppError(403, "errors.forbidden"))),
    json(req => service.setFeedbackVisibility(req.params.orderId, req.params.productId, req.body, req.user))
  );
  api.post(
    "/orders/:id/status",
    json(req => service.status(req.params.id, req.body, req.user))
  );
  publicPages.get(
    "/",
    host.view.document(
      "views/menu.ejs",
      req => req.t("food_order.guest.title"),
      async () => ({
        menu: await service.menu(),
        presentation: services.manager.display(await services.manager.get(host.id))
      })
    )
  );
  tables.get(
    "/:table",
    host.view.document(
      "views/menu.ejs",
      req => req.t("food_order.guest.title"),
      async req => ({
        menu: { ...(await service.menu()), initialTable: service.tableName(req.params.table) },
        presentation: services.manager.display(await services.manager.get(host.id))
      })
    )
  );
  publicPages.post(
    "/quote",
    middleware.rateLimit({ windowMs: 60000, max: 30, scope: "food-order-quote" }),
    json(req => service.quote(req.body))
  );
  publicPages.get(
    "/menu",
    json(() => service.menu())
  );
  publicPages.post(
    "/orders",
    middleware.rateLimit({ windowMs: 300000, max: 12, scope: "food-order-checkout" }),
    (req, res, next) => {
      if (!req.body || Buffer.byteLength(JSON.stringify(req.body)) > 65536)
        return res.apiError(413, "food_order.errors.large_order");
      next();
    },
    json(req => service.checkout(req.body, req.foodGuestId))
  );
  publicPages.post(
    "/orders/:id/feedback",
    middleware.rateLimit({ windowMs: 300000, max: 20, scope: "food-order-feedback" }),
    json(req => service.feedback(req.params.id, req.get("x-order-token"), req.body))
  );
  publicPages.get(
    "/orders/:id",
    middleware.rateLimit({ windowMs: 60000, max: 60, scope: "food-order-tracking" }),
    json(req => service.getOrder(req.params.id, req.get("x-order-token")))
  );
  publicPages.use((error, req, res, next) => {
    if (
      (req.path === "/menu" || req.path === "/quote" || req.path === "/orders" || req.path.startsWith("/orders/")) &&
      error.statusCode &&
      error.statusCode < 500
    )
      return res.apiError(error.statusCode, error.i18nKey, error.vars);
    next(error);
  });
  return { api, publicPages, tables };
};
