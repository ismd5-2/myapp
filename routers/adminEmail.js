"use strict";

const EmailLog = require("../models/EmailLog");
const services = require("../services");
const validation = require("../services/validation");
const AppError = require("../services/appError");
const tablePresentation = require("../services/tablePresentation");

module.exports = function registerEmailRoutes(router) {
  router.get("/outbox", async (req, res) => {
    const EmailOutbox = require("../models/EmailOutbox");
    // Preserve the legacy array response for callers without paging parameters.
    if (req.query.limit === undefined && req.query.cursor === undefined && req.query.q === undefined) {
      const items = await EmailOutbox.find({ batchParent: null }).sort({ _id: -1 }).limit(100).lean();
      return res.apiSuccess(await require("../services/emailBatches").summaries(items));
    }
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 10 });
    const cursor = req.query.cursor ? validation.objectId(req.query.cursor) : null;
    const filter = { batchParent: null };
    if (cursor) filter._id = { $lt: cursor };
    const pattern = tablePresentation.pattern(req.query.q);
    if (pattern) {
      const search = req.query.q.trim();
      filter.$or = [{ subject: pattern }, { to: pattern }];
      if (/^[0-9a-f]{24}$/i.test(search)) filter.$or.push({ _id: search });
    }
    const items = await EmailOutbox.find(filter)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .lean();
    return res.apiSuccess({
      items: await require("../services/emailBatches").summaries(items.slice(0, limit)),
      nextCursor: items.length > limit ? String(items[limit - 1]._id) : null
    });
  });
  router.get("/outbox/:id", async (req, res) => {
    validation.objectId(req.params.id);
    return res.apiSuccess(await require("../services/emailOutbox").details(req.params.id));
  });
  router.post("/outbox/:id/send-now", async (req, res) => {
    validation.objectId(req.params.id);
    const result = await require("../services/emailOutbox").sendNow(req.params.id);
    await services.audit.record(req, {
      action: "email.outbox_send_now",
      resource: "email",
      target: req.params.id,
      metadata: result.delivery
    });
    return res.apiSuccess(result);
  });
  router.delete("/outbox/:id", async (req, res) => {
    validation.objectId(req.params.id);
    const result = await require("../services/emailOutbox").remove(req.params.id);
    await services.audit.record(req, {
      action: "email.outbox_delete",
      resource: "email",
      target: req.params.id
    });
    return res.apiSuccess(result);
  });
  router.post("/outbox/:id/:action", async (req, res) => {
    validation.objectId(req.params.id);
    if (!["retry", "cancel"].includes(req.params.action)) throw new AppError(400, "errors.validation");
    const item = await services.audit.operation(
      req,
      { action: "email.outbox_" + req.params.action, resource: "email", target: req.params.id },
      () =>
        require("../services/emailOutbox").act(req.params.id, req.params.action, {
          acknowledgeDuplicateRisk: req.body?.acknowledgeDuplicateRisk === true
        })
    );
    await services.audit.record(req, {
      action: "email.outbox_" + req.params.action,
      resource: "email",
      target: item._id
    });
    res.apiSuccess(item);
  });
  router.get("/emails", async (req, res) => {
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 50 });
    const before = req.query.before ? validation.objectId(req.query.before) : null;
    const filter = before ? { _id: { $lt: before } } : {};
    const pattern = tablePresentation.pattern(req.query.q);
    if (pattern) filter.$or = ["to", "from", "subject", "messageId"].map(field => ({ [field]: pattern }));
    const offset = tablePresentation.offset(req.query, limit);
    if (offset !== null) {
      const [items, total] = await Promise.all([
        EmailLog.find(filter).sort({ _id: -1 }).skip(offset).limit(limit).select("-text -html").lean(),
        EmailLog.countDocuments(filter)
      ]);
      return res.apiSuccess({ items, total });
    }
    const items = await EmailLog.find(filter)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .select("-text -html")
      .lean();
    return res.apiSuccess({
      items: items.slice(0, limit),
      nextCursor: items.length > limit ? String(items[limit - 1]._id) : null
    });
  });
  router.get("/emails/:id", async (req, res) => {
    validation.objectId(req.params.id);
    const item = await EmailLog.findById(req.params.id).lean();
    if (!item) throw new AppError(404, "errors.page_not_found");
    return res.apiSuccess(await require("../services/emailContent").resolve(item));
  });
};
