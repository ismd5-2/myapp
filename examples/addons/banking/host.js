"use strict";
module.exports = host => {
  const v = require("./services/validation");
  const models = require("./models")(host);
  const service = require("./services/banking")(host, models, require("./services/api")());
  const api = host.express.Router();
  api.use(host.middleware.auth, host.middleware.rateLimit({ windowMs: 60000, max: 90, scope: "banking-api" }));
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  const route = handler => async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error instanceof v.BankingError) return res.apiError(error.statusCode, v.message(error.code, req.lang));
      next(error);
    }
  };
  const admin = (req, res, next) =>
    req.user.role === "admin" ? next() : res.apiError(403, v.message("forbidden", req.lang));
  const audit = async (req, action, target) =>
    host.services.audit.record(req, {
      action: "banking." + action,
      resource: "addon",
      target,
      metadata: { addon: host.id }
    });
  api.get(
    "/providers",
    admin,
    route(async (req, res) => res.apiSuccess(await service.providers()))
  );
  api.put(
    "/providers/:bank",
    admin,
    route(async (req, res) => {
      const result = await service.configure(req.params.bank, req.body || {});
      await audit(req, "provider.configure", req.params.bank);
      res.apiSuccess(result);
    })
  );
  api.post(
    "/providers/:bank/test",
    admin,
    route(async (req, res) => res.apiSuccess(await service.test(req.params.bank)))
  );
  api.get(
    "/accounts",
    route(async (req, res) => res.apiSuccess(await service.accounts(req.user._id)))
  );
  api.post(
    "/accounts",
    route(async (req, res) => {
      const item = await service.create(req.user._id, req.body || {});
      await audit(req, "account.create", item.id);
      res.apiSuccess(item, 201);
    })
  );
  api.put(
    "/accounts/:id",
    route(async (req, res) => {
      const item = await service.update(req.user._id, req.params.id, req.body || {});
      await audit(req, "account.update", item.id);
      res.apiSuccess(item);
    })
  );
  api.delete(
    "/accounts/:id",
    route(async (req, res) => {
      const item = await service.remove(req.user._id, req.params.id);
      await audit(req, "account.remove", req.params.id);
      res.apiSuccess(item);
    })
  );
  api.post(
    "/accounts/:id/login",
    route(async (req, res) => {
      const result = await service.login(req.user._id, req.params.id, req.body || {});
      await audit(req, "login", req.params.id);
      res.apiSuccess(result);
    })
  );
  for (const operation of ["refresh", "balance", "sync"])
    api.post(
      "/accounts/:id/" + operation,
      route(async (req, res) =>
        res.apiSuccess(await service.operate(req.user._id, req.params.id, operation, req.body || {}))
      )
    );
  api.get(
    "/transactions",
    route(async (req, res) => res.apiSuccess(await service.transactions(req.user._id, req.query)))
  );
  api.get(
    "/jobs",
    route(async (req, res) => res.apiSuccess(await service.jobs(req.user._id)))
  );
  api.post(
    "/jobs/:id/submit",
    route(async (req, res) => {
      const result = await service.submitJob(req.user._id, req.params.id, req.body || {});
      await audit(req, "verification.submit", req.params.id);
      res.apiSuccess(result);
    })
  );
  api.delete(
    "/jobs/:id",
    route(async (req, res) => res.apiSuccess(await service.cancelJob(req.user._id, req.params.id)))
  );
  api.get(
    "/transfers",
    route(async (req, res) => res.apiSuccess(await service.transfers(req.user._id, req.query)))
  );
  api.post(
    "/accounts/:id/transfers",
    route(async (req, res) => {
      const result = await service.prepare(req.user._id, req.params.id, req.body || {});
      await audit(req, "transfer.prepare", result.transfer.id);
      res.apiSuccess(result, 201);
    })
  );
  api.post(
    "/transfers/:id/status",
    route(async (req, res) => res.apiSuccess(await service.reconcile(req.user._id, req.params.id)))
  );
  api.post(
    "/transfers/:id/cancel",
    route(async (req, res) => {
      const result = await service.cancelTransfer(req.user._id, req.params.id);
      await audit(req, "transfer.cancel", req.params.id);
      res.apiSuccess(result);
    })
  );
  api.post(
    "/transfers/:id/reconcile",
    route(async (req, res) => {
      const result = await service.manualReconcile(req.user._id, req.params.id, req.body || {});
      await audit(req, "transfer.reconcile_manual", req.params.id);
      res.apiSuccess(result);
    })
  );
  let timer,
    running,
    stopped = false;
  const tick = () => {
    if (stopped || running) return;
    running = service
      .tick()
      .catch(() => host.services.logger.warn("banking.poll_failed", { addon: host.id }))
      .finally(() => {
        running = null;
      });
  };
  return {
    api,
    init: async () => {
      await Promise.all(Object.values(models).map(model => model.init()));
      await service.migrate();
      timer = setInterval(tick, 15000);
      timer.unref?.();
    },
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      await service.stop();
      await running;
    },
    removeData: service.removeData
  };
};
