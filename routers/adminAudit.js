"use strict";

const deviceInfo = require("../services/deviceInfo");
const services = require("../services");
const validation = require("../services/validation");
const AppError = require("../services/appError");
const AuditLog = require("../models/AuditLog");
const recentAuth = require("../middleware/recentAuth");
const adminPermissions = require("../services/adminPermissions");

module.exports = function registerAuditRoutes(router) {
  router.get("/audit", async (req, res) => {
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 25 }),
      filter = {};
    for (const [key, max] of [
      ["action", 120],
      ["resource", 80],
      ["target", 240]
    ]) {
      const value = validation.text(req.query[key], { max });
      if (value) filter[key] = value;
    }
    if (req.query.auditId !== undefined) filter._id = validation.objectId(req.query.auditId);
    if (req.query.journalResource !== undefined) {
      const type = req.query.journalResource;
      const key = validation.text(req.query.journalTarget, { min: 1, max: 160 });
      if (!key || !["config", "user", "document-template"].includes(type)) throw new AppError(400, "errors.validation");
      const grant = type === "config" ? "settings.read" : type === "user" ? "users.read" : "email.read";
      if (!adminPermissions.can(req.user, grant)) throw new AppError(403, "errors.forbidden");
      if (type === "user") validation.objectId(key);
      if (type === "document-template" && !/^email:[a-z0-9_]+$/.test(key)) throw new AppError(400, "errors.validation");
      filter.resource = type;
      if (type === "config") {
        filter.$and = [{ $or: [{ target: key }, { action: "config.group_apply", "metadata.keys": key }] }];
      } else filter.target = key;
    }
    if (req.query.actor) {
      validation.objectId(req.query.actor);
      filter.actor = req.query.actor;
    }
    const requestId = validation.text(req.query.requestId, { max: 160 });
    if (requestId) filter.requestId = requestId;
    for (const [key, operator] of [
      ["from", "$gte"],
      ["to", "$lte"]
    ]) {
      if (!req.query[key]) continue;
      const date = new Date(String(req.query[key]));
      if (!Number.isFinite(date.getTime())) throw new AppError(400, "errors.validation");
      filter.createdAt = { ...filter.createdAt, [operator]: date };
    }
    if (filter.createdAt?.$gte > filter.createdAt?.$lte) throw new AppError(400, "errors.validation");
    const q = validation.text(req.query.q, { max: 120 });
    if (q) {
      const pattern = new RegExp(validation.escapeRegex(q), "i");
      filter.$or = [
        "action",
        "resource",
        "target",
        "requestId",
        "ip",
        "actorSnapshot.name",
        "actorSnapshot.email",
        "actorSnapshot.username"
      ].map(key => ({ [key]: pattern }));
    }
    const summary = req.query.view === "summary";
    const read = () => {
      const query = AuditLog.find(filter).populate("actor", "name email username");
      return summary ? query.select("actor actorSnapshot action resource target requestId createdAt") : query;
    };
    if (req.query.page !== undefined) {
      if (req.query.cursor || req.query.after) throw new AppError(400, "errors.validation");
      const page = validation.integer(req.query.page, { min: 1, max: 100000 });
      if (page === null) throw new AppError(400, "errors.validation");
      const [items, total, recordsTotal] = await Promise.all([
        read()
          .sort({ _id: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        AuditLog.countDocuments(filter),
        Object.keys(filter).length ? AuditLog.countDocuments({}) : null
      ]);
      return res.apiSuccess({
        items: items.map(services.audit.sanitizeEntry),
        total,
        recordsTotal: recordsTotal ?? total
      });
    }
    if (req.query.cursor && req.query.after) throw new AppError(400, "errors.validation");
    const cursor = req.query.after || req.query.cursor;
    if (cursor) {
      if (filter._id) throw new AppError(400, "errors.validation");
      validation.objectId(cursor);
      filter._id = { [req.query.after ? "$gt" : "$lt"]: cursor };
    }
    const items = await read()
      .sort({ _id: req.query.after ? 1 : -1 })
      .limit(limit + 1)
      .lean();
    const hasMore = items.length > limit;
    if (hasMore) items.pop();
    return res.apiSuccess({
      items: items.map(services.audit.sanitizeEntry),
      nextCursor: hasMore ? String(items.at(-1)._id) : null
    });
  });
  router.get("/audit/overdue", async (req, res) =>
    res.apiSuccess(await require("../services/journalOperations").overdue(req.user))
  );
  router.get("/audit/alert-policy", async (req, res) => {
    if (!adminPermissions.can(req.user, "system.write")) throw new AppError(403, "errors.forbidden");
    return res.apiSuccess(await require("../services/journalAlerts").read());
  });
  router.put("/audit/alert-policy", recentAuth, async (req, res) =>
    res.apiSuccess(await require("../services/journalAlerts").save(req, req.body))
  );
  router.post(
    "/audit/alert-policy/test",
    recentAuth,
    require("../middleware/rateLimit")({ windowMs: 60000, max: 3, scope: "journal-alert-test" }),
    async (req, res) => res.apiSuccess(await require("../services/journalAlerts").test(req, req.body))
  );
  router.get("/audit/:id", async (req, res) => {
    validation.objectId(req.params.id);
    const item = await AuditLog.findById(req.params.id).populate("actor", "name email username").lean();
    if (!item) throw new AppError(404, "errors.not_found");
    const { evidenceHolds, ...visible } = item;
    const result = services.audit.sanitizeEntry(visible);
    if (result.userAgent) result.deviceLabel = deviceInfo.describe(result.userAgent, result.deviceHints).label;
    const operation = await require("../services/journalOperations").resolve(item, req.user);
    if (
      !operation &&
      result.metadata &&
      [
        "backup.recovery_requested.result",
        "backup.recovery_journal_relinked",
        "system.deploy_requested",
        "system.rollback_requested"
      ].includes(item.action)
    ) {
      for (const key of [
        "jobId",
        "taskId",
        "admissionId",
        "correlationId",
        "baselineSha",
        "status",
        "repositoryId",
        "runAttempt"
      ])
        delete result.metadata[key];
    }
    if (
      item.action === "config.group_apply" &&
      item.metadata?.historyId &&
      typeof req.query.configKey === "string" &&
      item.metadata.keys?.includes(req.query.configKey) &&
      adminPermissions.can(req.user, "settings.read")
    ) {
      const change = await require("../services/configCenter")
        .inspectHistory(req, item.metadata.historyId)
        .catch(error => {
          if (error.status === 404 || error.statusCode === 404) return null;
          throw error;
        });
      const resource = change?.changes.find(row => row.key === req.query.configKey);
      if (resource) {
        result.changes = [{ field: resource.key, before: resource.before, after: resource.after }];
        result.metadata = { ...result.metadata, note: services.logger.clean(change.note) };
      }
    }
    return res.apiSuccess(operation ? { ...result, operation } : result);
  });
};
