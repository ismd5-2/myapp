"use strict";
const Event = require("../models/SecurityDefenseEvent");
const AppError = require("./appError");
const permissions = require("./adminPermissions");
const audit = require("./audit");
const config = require("./config");
const logger = require("./logger");
const integrations = Object.freeze(["github", "telegram"]);
function auditSignal(entry) {
  if (
    entry.action === "user.update" &&
    ["user", "moderator"].includes(entry.before?.role) &&
    entry.after?.role === "admin"
  )
    return ["admin.granted", "user", entry.target];
  if (entry.action === "user.email_change") return ["admin.email", "user", entry.target];
  if (entry.action === "user.two_factor_toggle" && entry.after?.active === false)
    return ["twofactor.disabled", "user", entry.target];
  if (
    entry.action === "api_key.create" &&
    entry.metadata?.scopes?.some(s =>
      ["users.read", "backups.read", "addons.invoke", "profile.write", "notifications.write"].includes(s)
    )
  )
    return ["key.privileged", "key", entry.target];
  return null;
}
async function signal(type, kind, target, req = {}, repeated = false) {
  if (!target) return;
  const metadata = { kind, target: String(target), host: require("node:os").hostname() };
  const values = { type, level: "suspicious", metadata, requestId: req.id || req.requestId, ip: req.ip || "" };
  try {
    if (repeated) {
      const group = JSON.stringify([type, String(target), Math.floor(Date.now() / 900000)]);
      const updated = await Event.findOneAndUpdate(
        { group },
        { $setOnInsert: values, $inc: { occurrences: 1 } },
        { returnDocument: "after", upsert: true }
      ).lean();
      if (updated.occurrences !== 3) return;
    } else await Event.create(values);
    require("./realtime").emitLocalPermission("security.read", "security:defense", {});
  } catch (error) {
    logger.warn("security.signal_failed", { type, error: error.message });
  }
}
function fromResponse(req, path, status) {
  if (status === 429 && req.apiKeyId) return signal("key.limited", "key", req.apiKeyId, req, true);
  if (status !== 401 && status !== 403) return;
  if (/^\/api\/auth\/login(?:\/|$)|^\/api\/auth\/2fa(?:\/|$)/.test(path))
    return signal(path.includes("2fa") ? "twofactor.failed" : "login.failed", "ip", req.ip, req, true);
  if (path.startsWith("/api/integrations/telegram-bot/webhook/"))
    return signal("integration.rejected", "integration", "telegram", req, true);
  const integration = integrations.find(
    id => path === "/api/integrations/" + id + "/webhook" || path.startsWith("/api/integrations/" + id + "/webhook/")
  );
  if (integration) return signal("integration.rejected", "integration", integration, req, true);
}
const actions = {
  user: { action: "logout", grant: "users.write" },
  key: { action: "revoke", grant: "api.write" },
  integration: { action: "pause", grant: "settings.write" },
  quarantine: { action: "release", grant: "security.write" }
};
async function action(req, execute) {
  require("./validation").objectId(req.params.id);
  const event = await Event.findById(req.params.id).lean();
  if (!event) throw new AppError(404, "errors.not_found");
  const kind =
    event.type === "quarantine.request" && event.metadata?.quarantineId ? "quarantine" : event.metadata?.kind;
  const selected = Object.hasOwn(actions, kind) && actions[kind];
  if (!selected || !permissions.can(req.user, selected.grant) || !permissions.can(req.user, "security.write"))
    throw new AppError(403, "errors.forbidden");
  const target = String((kind === "quarantine" ? event.ip : event.metadata?.target) || "");
  if (!target) throw new AppError(404, "errors.not_found");
  const scope = { kind, target, action: selected.action, event: String(event._id) };
  if (kind === "user") {
    if (String(req.user._id) === target) throw new AppError(400, "admin.self_admin_protected");
    const user = await require("../models/User").findById(target).select("role").lean();
    if (!user) throw new AppError(404, "errors.user_not_found");
    require("./accountControl").assertManage(req.user, user);
  }
  if (kind === "integration" && !integrations.includes(target)) throw new AppError(400, "errors.validation");
  if (!execute) return scope;
  if (req.body?.target !== target || req.body?.action !== selected.action) throw new AppError(409, "errors.conflict");
  return audit.operation(
    req,
    { action: "security.incident." + selected.action, resource: "security", target, metadata: scope },
    async () => {
      if (kind === "user") await require("./accountControl").revokeSessions(target);
      if (kind === "key") await require("./apiManagement").revoke(req, target);
      if (kind === "integration") await config.set("defense_pause_" + target, Date.now() + 900000, "number");
      if (kind === "quarantine")
        await require("./securityDefense").release(target, {
          actor: req.user._id,
          expectedRevision: event.metadata.revision,
          expectedId: event.metadata.quarantineId
        });
      return scope;
    }
  );
}
module.exports = { signal, auditSignal, fromResponse, action };
