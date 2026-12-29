"use strict";
const { connection, connectionIds, need, invalid, prefix } = require("./policy");
const { using } = require("./storage");
const { browse, detail, status, integrations, consoleRead } = require("./read");
const { preview, apply, journal, save, exportData } = require("./changes");
const cleanup = require("./cleanup");
const handlers = {
  browse,
  detail,
  status,
  integrations,
  console: consoleRead,
  preview,
  apply,
  journal,
  backup: save,
  export: exportData,
  schedule: cleanup.settings,
  schedulePreview: cleanup.sample,
  scheduleSave: cleanup.configure
};
function profiles(req) {
  need(req, "redis.read");
  return {
    connections: Object.keys(connectionIds()).filter(id => id === "main" || req.user.role === "admin"),
    prefix: prefix(),
    admin: req.user.role === "admin"
  };
}
async function dispatch(req, operation) {
  const data = req.body || {};
  if (Array.isArray(data) || typeof data !== "object" || !Object.hasOwn(handlers, operation)) invalid();
  const target = connection(req, data.connection);
  if (operation === "journal" || operation === "schedule" || operation === "scheduleSave")
    return handlers[operation](req, target, null, data);
  return using(target, run => handlers[operation](req, target, run, data));
}
module.exports = { profiles, dispatch, operations: Object.keys(handlers) };
