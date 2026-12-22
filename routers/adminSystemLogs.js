"use strict";

const SystemLog = require("../models/SystemLog");
const adminPermissions = require("../services/adminPermissions");
const AppError = require("../services/appError");
const journalHealth = require("../services/journalHealth");
const journalLogs = require("../services/journalLogs");
const logger = require("../services/logger");
const tablePresentation = require("../services/tablePresentation");
const validation = require("../services/validation");

function presentSystemLog({ details, ...item }) {
  return { ...logger.clean(details), ...item, message: logger.clean(item.message) };
}

// Register on the existing Admin router after its auth and permission checks.
module.exports = function registerSystemLogRoutes(router) {
  router.get("/system/logs", async (req, res) => {
    const limit = validation.integer(req.query.limit, { min: 1, max: 100, fallback: 50 });
    const after = req.query.after ? validation.objectId(req.query.after) : null;
    const cursor = req.query.cursor ? validation.objectId(req.query.cursor) : null;
    if (after && (cursor || req.query.page !== undefined)) throw new AppError(400, "errors.validation");
    const filter = journalLogs.filterFor(req.query);
    if ((after || cursor) && filter._id) throw new AppError(400, "errors.validation");
    if (after) filter._id = { $gt: after };
    if (cursor) filter._id = { $lt: cursor };
    // Keep the array response used by earlier clients without a paging parameter.
    if (req.query.page !== undefined || req.query.cursor !== undefined) {
      return res.apiSuccess(
        await tablePresentation.mongoPage(SystemLog, filter, req.query, {
          limit,
          select:
            "time level message requestId method path statusCode createdAt updatedAt nodeId nodeLabel serviceRole releaseSha causeKey incidentGroupKey details.traceId",
          maxTimeMS: 5000,
          serialize: presentSystemLog
        })
      );
    }
    const items = await SystemLog.find(filter)
      .sort(after ? { _id: 1 } : { _id: -1 })
      .limit(limit)
      .maxTimeMS(2500)
      .lean();
    return res.apiSuccess(items.map(presentSystemLog));
  });

  router.get("/system/logs/groups", async (req, res) => {
    const result = await journalLogs.groups(req.query);
    if (!adminPermissions.can(req.user, "incidents.read")) for (const row of result.items) delete row.incidentGroupKey;
    return res.apiSuccess(result);
  });

  router.post("/system/logs/compare", async (req, res) => {
    return res.apiSuccess(await journalLogs.compare(req.body));
  });

  router.get("/system/logs/health", (_req, res) => res.apiSuccess(journalHealth.snapshot()));

  router.get("/system/logs/:id", async (req, res) => {
    const item = await SystemLog.findById(validation.objectId(req.params.id)).lean();
    if (!item) throw new AppError(404, "errors.not_found");
    return res.apiSuccess(presentSystemLog(item));
  });
};
