const PermissionRole = require("../models/PermissionRole");
const User = require("../models/User");
const AppError = require("./appError");
const cache = require("./cache");

const ROLE_CACHE = "permissions.roles";
cache.configure(ROLE_CACHE, { ttlMs: 0, maxEntries: 500 });

const CORE_GRANTS = [
  "nginx.read",
  "nginx.logs.read",
  "nginx.logs.export",
  "nginx.service.write",
  "nginx.config.read",
  "nginx.config.write",
  "nginx.install",
  "cloudflare.read",
  "cloudflare.dns.write",
  "cloudflare.cache.purge",

  "android.read",
  "android.write",
  "mika.read",
  "mika.pair",
  "mika.run",
  "mika.cancel",
  "mika.schedule",
  "mika.approve",
  "mika.files",
  "users.read",
  "users.write",
  "affiliate.read",
  "affiliate.write",
  "commerce.read",
  "commerce.write",
  "deposits.read",
  "deposits.write",
  "wallets.read",
  "wallets.write",
  "seo.read",
  "seo.write",
  "settings.read",
  "settings.write",
  "layout.read",
  "layout.write",
  "layout.publish",
  "layout.code",
  "languages.read",
  "languages.write",
  "backups.read",
  "backups.download",
  "backups.write",
  "backups.create",
  "backups.upload",
  "backups.verify",
  "backups.restore",
  "backups.delete",
  "audit.read",
  "email.read",
  "email.write",
  "docker.read",
  "docker.logs",
  "docker.operate",
  "docker.deploy",
  "system.read",
  "system.write",
  "updates.read",
  "updates.write",
  "loadbalancer.read",
  "loadbalancer.write",
  "vps.inspect",
  "vps.configure",
  "vps.provision",
  "vps.remove",
  "vps.release",
  "cron.read",
  "cron.write",
  "analytics.read",
  "notifications.write",
  "addons.manage",
  "permissions.read",
  "permissions.write",
  "webhooks.read",
  "webhooks.write",
  "jobs.read",
  "jobs.write",
  "tasks.read",
  "tasks.logs.read",
  "tasks.actions",
  "tasks.diagnostics",
  "tasks.settings",
  "tasks.coverage.read",
  "migrations.read",
  "migrations.write",
  "features.read",
  "features.write",
  "incidents.read",
  "incidents.write",
  "security.read",
  "security.write",
  "storage.read",
  "storage.write",
  "retention.read",
  "retention.write",
  "modules.read",
  "database.read",
  "database.export",
  "database.import",
  "database.documents.read",
  "database.write",
  "database.delete",
  "database.query.read",
  "database.query.share",
  "database.index.read",
  "database.index.write",
  "database.governance.read",
  "database.governance.request",
  "database.governance.approve",
  "database.governance.execute",
  "database.performance.read",
  "secrets.read",
  "secrets.write",
  "transfer.read",
  "transfer.write",
  "trash.read",
  "trash.write",
  "api.read",
  "api.write",
  "zalo.read",
  "zalo.write",
  "zalo.bots.manage",
  "zalo.groups.manage",
  "zalo.groups.send",
  "zalo.messages.read",
  "zalo.private.reply",
  "zalo.audit.read",
  "telegram.read",
  "telegram.write",
  "telegram.bots.manage",
  "telegram.menus.edit",
  "telegram.menus.publish",
  "telegram.menus.test",
  "telegram.store.manage",
  "telegram.payments.reconcile",
  "telegram.payments.refund",
  "telegram.groups.manage",
  "telegram.groups.send",
  "telegram.messages.read",
  "telegram.private.reply",
  "telegram.audit.read",
  "mcp.read",
  "mcp.write",
  "repair.read",
  "repair.write",
  "capacity.read",
  "capacity.write",
  "redis.read",
  "redis.inspect",
  "redis.write",
  "redis.delete",
  "redis.sensitive",
  "redis.bulk",
  "redis.console",
  "cache.inspect",
  "cache.read",
  "cache.write",
  "support.write"
];

const grantSet = new Set(CORE_GRANTS);

function validGrant(value) {
  return typeof value === "string" && /^[a-z][a-z0-9_.-]{1,80}$/.test(value);
}

function grants() {
  return [...grantSet].sort();
}

function registerGrants(values = []) {
  for (const grant of values) {
    if (!validGrant(grant)) throw new AppError(400, "errors.validation");
    grantSet.add(grant);
  }
  return grants();
}

function roleKeys(user) {
  const values = user?.permissions?.roles;
  return Array.isArray(values) ? values.map(String) : [];
}

function directGrants(user) {
  const values = user?.permissions?.admin;
  return Array.isArray(values) ? values.filter(grant => grantSet.has(grant)) : [];
}

function inheritedGrants(user) {
  const output = new Set();
  for (const key of roleKeys(user)) {
    for (const grant of cache.peek(ROLE_CACHE, key)?.grants || []) if (grantSet.has(grant)) output.add(grant);
  }
  return [...output];
}

function effective(user) {
  if (!user) return { roles: [], grants: [] };
  if (user.role === "admin") return { roles: roleKeys(user), grants: ["*"] };
  return {
    roles: roleKeys(user),
    grants: [...new Set([...directGrants(user), ...inheritedGrants(user)])].sort()
  };
}

// Bulk backup administration does not grant access to the archive contents.
function implies(value, grant) {
  return (
    value === grant ||
    (grant.endsWith(".read") && value === grant.slice(0, -5) + ".write") ||
    (grant.startsWith("backups.") && grant !== "backups.download" && value === "backups.write")
  );
}

function can(user, grant) {
  if (!user || !validGrant(grant)) return false;
  if (user.role === "admin") return true;
  if (!grantSet.has(grant)) return false;
  return effective(user).grants.some(value => implies(value, grant));
}

function explain(user) {
  const direct = directGrants(user);
  const roles = roleKeys(user);
  return grants()
    .filter(grant => can(user, grant))
    .map(grant => {
      if (user.role === "admin") return { grant, systemRole: "admin", direct: [], roles: [] };
      return {
        grant,
        direct: direct.filter(value => implies(value, grant)),
        roles: roles.flatMap(key => {
          const matched = (cache.peek(ROLE_CACHE, key)?.grants || []).filter(
            value => grantSet.has(value) && implies(value, grant)
          );
          return matched.length ? [{ key, grants: matched }] : [];
        })
      };
    });
}

function any(user) {
  if (!user) return false;
  return user.role === "admin" || effective(user).grants.some(grant => grantSet.has(grant));
}

function normalize(value) {
  if (!Array.isArray(value) || value.some(grant => !grantSet.has(grant))) throw new AppError(400, "errors.validation");
  return [...new Set(value)].sort();
}

function normalizeRoles(value) {
  if (!Array.isArray(value)) throw new AppError(400, "errors.validation");
  const keys = [...new Set(value.map(item => String(item || "").trim()).filter(Boolean))];
  if (keys.some(key => !cache.has(ROLE_CACHE, key))) throw new AppError(400, "errors.validation");
  return keys.sort();
}

async function reload() {
  cache.clear(ROLE_CACHE);
  const roles = await PermissionRole.find({ _trash: { $exists: false } })
    .sort({ key: 1 })
    .lean();
  for (const role of roles) cache.set(ROLE_CACHE, role.key, role);
  return roles;
}

async function init() {
  await reload();
}

async function listRoles() {
  return PermissionRole.find({ _trash: { $exists: false } })
    .sort({ builtIn: -1, name: 1 })
    .lean();
}

async function committed(options, callback) {
  if (options.afterCommit) options.afterCommit(callback);
  else await callback();
}

// Read both sides of a delegation from the audit transaction's snapshot. Never
// authorize a write from a role definition cached by another worker.
async function roleGrants(keys, session) {
  if (!keys.length) return [];
  const roles = await PermissionRole.find({ key: { $in: keys }, _trash: { $exists: false } })
    .select("grants")
    .session(session || null)
    .lean();
  if (roles.length !== keys.length) throw new AppError(409, "errors.validation");
  return roles.flatMap(role => role.grants);
}

async function assertDelegation(actorId, requested, session, roleKey = null) {
  if (!actorId) throw new AppError(403, "errors.forbidden");
  const actor = await User.findOne({ _id: actorId, active: true, archivedAt: null })
    .select("role permissions")
    .session(session || null)
    .lean();
  if (!actor || roleKeys(actor).includes(roleKey)) throw new AppError(403, "errors.forbidden");
  if (actor.role === "admin") return;
  const inherited = await roleGrants([...new Set(roleKeys(actor))], session);
  const snapshot = { permissions: { admin: [...directGrants(actor), ...inherited] } };
  if (!can(snapshot, "permissions.write") || requested.some(grant => !can(snapshot, grant)))
    throw new AppError(403, "errors.forbidden");
}

async function createRole(input, actorId, options = {}) {
  const key = String(input?.key || "")
    .trim()
    .toLowerCase();
  const name = String(input?.name || "").trim();
  if (!/^[a-z][a-z0-9_.-]{2,60}$/.test(key) || !name || name.length > 120) throw new AppError(400, "errors.validation");
  const value = {
    key,
    name,
    description: String(input?.description || "")
      .trim()
      .slice(0, 500),
    grants: normalize(input?.grants || []),
    createdBy: actorId
  };
  await assertDelegation(actorId, value.grants, options.session, key);
  const role = options.session
    ? (await PermissionRole.create([value], { session: options.session }))[0]
    : await PermissionRole.create(value);
  await committed(options, async () => {
    await reload();
    require("./eventBus")
      .emit("permission.role.created", { key }, { source: "permission" })
      .catch(() => {});
  });
  return role.toObject();
}

async function updateRole(key, input, actorId, options = {}) {
  const current = await PermissionRole.findOne({ key, _trash: { $exists: false } }).session(options.session || null);
  if (!current) throw new AppError(404, "errors.not_found");
  const grants = input?.grants === undefined ? current.grants : normalize(input.grants);
  await assertDelegation(actorId, [...current.grants, ...grants], options.session, current.key);
  if (input?.name !== undefined) {
    const name = String(input.name || "").trim();
    if (!name || name.length > 120) throw new AppError(400, "errors.validation");
    current.name = name;
  }
  if (input?.description !== undefined)
    current.description = String(input.description || "")
      .trim()
      .slice(0, 500);
  if (input?.grants !== undefined) current.grants = grants;
  await current.save({ session: options.session });
  await committed(options, async () => {
    await reload();
    require("./eventBus")
      .emit("permission.role.updated", { key }, { source: "permission" })
      .catch(() => {});
  });
  return current.toObject();
}

async function removeRole(key, options = {}) {
  const role = await PermissionRole.findOne({ key, _trash: { $exists: false } }).session(options.session || null);
  if (!role) throw new AppError(404, "errors.not_found");
  if (role.builtIn) throw new AppError(409, "errors.validation");
  await PermissionRole.deleteOne({ _id: role._id }, { session: options.session });
  await User.updateMany(
    { "permissions.roles": key },
    { $pull: { "permissions.roles": key } },
    { session: options.session }
  );
  await committed(options, async () => {
    require("./user").clear();
    await reload();
    require("./eventBus")
      .emit("permission.role.deleted", { key }, { source: "permission" })
      .catch(() => {});
  });
}

async function assignUser(userId, roles, actorId, options = {}) {
  if (String(userId).toLowerCase() === String(actorId).toLowerCase()) throw new AppError(403, "errors.forbidden");
  const normalized = normalizeRoles(roles);
  await assertDelegation(actorId, await roleGrants(normalized, options.session), options.session);
  if (normalized.length) {
    if (!options.session?.inTransaction()) throw new AppError(409, "errors.validation");
    // Write fence: assignment and archival of the same role cannot both commit.
    const result = await PermissionRole.updateMany(
      { key: { $in: normalized }, _trash: { $exists: false } },
      { $inc: { assignmentRevision: 1 } },
      { session: options.session }
    );
    if (result.matchedCount !== normalized.length) throw new AppError(409, "errors.validation");
  }
  const user = await User.findOneAndUpdate(
    { _id: userId, archivedAt: null },
    { $set: { "permissions.roles": normalized } },
    { returnDocument: "after", runValidators: true, session: options.session }
  );
  if (!user) throw new AppError(404, "errors.user_not_found");
  await committed(options, async () => {
    require("./user").remove(user._id);
    const safeUser = require("./user").createSafeUser(user);
    require("./realtime").updateUserSnapshot?.(user._id, safeUser);
    require("./eventBus")
      .emit("permission.user_roles.updated", { userId: String(user._id), roles: normalized }, { source: "permission" })
      .catch(() => {});
  });
  return { userId: String(user._id), roles: normalized, grants: effective(user).grants };
}

function forRequest(req) {
  // Match Express case-insensitive routing without changing user-controlled path parameters.
  const url = String(req.originalUrl || req.path || "")
    .split("?")[0]
    .toLowerCase();
  if (/^\/api\/admin\/egress(?:\/|$)/.test(url)) return "egress.admin";
  // Task Center endpoints apply their own capability- and domain-scoped checks.
  if (/^\/api\/admin\/system\/tasks(?:\/|$)/.test(url)) return null;
  if (/^\/api\/admin\/support(?:\/|$)/i.test(url)) return "support.write";
  if (/^\/api\/admin\/nginx(?:\/|$)/i.test(url)) return null;
  if (/^\/api\/admin\/vps(?:\/|$)/i.test(url)) return null;
  if (/^\/api\/admin\/core\/operations(?:\/|$)/i.test(url)) return null;
  // These routers authorize each resource/action explicitly; they are not system-wide write APIs.
  if (
    /^\/api\/admin\/(?:document-templates|studio-transfer|operation-inspector|repair-dispatch|management)(?:\/|$)/i.test(
      url
    )
  )
    return null;
  if (/^\/api\/admin\/system\/health\/smtp\/history$/.test(url)) return "system.read";
  if (/^\/api\/admin\/system\/health\/smtp\/acknowledge$/.test(url)) return "system.write";
  if (/^\/api\/bff\/v1\/admin\/dashboard$/i.test(url)) return null;
  if (/^\/api\/admin\/code-editor(?:\/|$)/i.test(url)) return "layout.code";
  if (req.method === "POST" && /^\/api\/admin\/layout\/reviews\/(?:policy|[a-f0-9-]+\/decision)\/?$/i.test(url))
    return "layout.publish";
  if (req.method === "POST" && /^\/api\/admin\/layout\/schedules\/[a-f0-9-]+(?:\/cancel)?\/?$/i.test(url))
    return "layout.publish";
  if (req.method === "POST" && /^\/api\/admin\/layout\/publish\/?$/.test(url)) return "layout.publish";
  if (req.method === "POST" && /^\/api\/admin\/layout\/(?:preview|visual-check)\/?$/.test(url)) return "layout.read";
  if (/^\/api\/admin\/realtime(?:\/|$)/.test(url)) {
    if (/\/(?:policy|service)\/?$/.test(url)) return "system.write";
    return ["GET", "HEAD"].includes(req.method) ? "api.read" : "api.write";
  }
  if (url === "/api/admin/table-presentation") return null; // The router checks the table or settings grant.
  if (url === "/admin" || url === "/api/admin" || url === "/api/admin/" || url === "/api/admin/permissions")
    return null;
  if (url === "/api/admin/core/data-transfer/export") return "transfer.read";
  if (/\/core\/database-explorer\/transfer\/(?:catalog|export)$/.test(url)) return "database.export";
  if (/\/core\/database-explorer\/transfer\/(?:preview|apply)$/.test(url)) return "database.import";
  if (/\/core\/database-explorer\/collection-clear\/preview$/.test(url)) return "database.documents.read";
  if (/\/core\/database-explorer\/collection-clear\/(?:execute|backup\/[a-f0-9-]+)$/.test(url))
    return "database.delete";
  if (/\/core\/database-explorer\/governance\/(?:overview|approvals|audit)$/.test(url))
    return "database.governance.read";
  if (/\/core\/database-explorer\/governance\/request$/.test(url)) return "database.governance.request";
  if (/\/core\/database-explorer\/governance\/(?:approve|reject)$/.test(url)) return "database.governance.approve";
  if (/\/core\/database-explorer\/governance\/execute$/.test(url)) return "database.governance.execute";
  if (/\/core\/database-explorer\/advisor\/(?:explain|usage|trends)$/.test(url)) return "database.performance.read";
  if (/\/core\/database-explorer\/profile(?:\/history)?$/.test(url)) return "database.documents.read";
  if (/\/core\/database-explorer\/streams\/(?:open|upload|apply)$/.test(url)) return "database.import";
  if (/\/core\/database-explorer\/streams\/(?:start|download)$/.test(url)) return "database.read";
  if (/\/core\/database-explorer\/batch\/diff$/.test(url)) return "database.documents.read";
  if (/\/core\/database-explorer\/batch\/preview$/.test(url)) return "database.write";
  if (/\/core\/database-explorer\/jobs\/(?:approve|reject)$/.test(url)) return "database.governance.approve";
  if (/\/core\/database-explorer\/jobs(?:\/(?:detail|execute|pause|resume|cancel))?$/.test(url)) return "database.read";
  if (/\/core\/database-explorer\/workbench\/export$/.test(url)) return "database.export";
  if (
    /\/core\/database-explorer\/workbench\/(?:query|aggregate|library(?:\/(?:open|save|rename|copy|favorite|delete|share))?)$/.test(
      url
    )
  )
    return "database.query.read";
  if (
    /\/core\/database-explorer\/workbench\/indexes$/.test(url) ||
    /\/core\/database-explorer\/workbench\/index\/preview$/.test(url)
  )
    return "database.index.read";
  if (/\/core\/database-explorer\/workbench\/index\/(?:create|drop|rehearse)$/.test(url)) return "database.index.write";
  if (/\/core\/database-explorer\/(?:documents|history|recoverable|document)(?:\/|$)/.test(url)) {
    if (req.method === "DELETE") return "database.delete";
    if (["GET", "HEAD"].includes(req.method)) return "database.documents.read";
    if (url.endsWith("/delete")) return "database.delete";
    return "database.write";
  }
  if (req.method === "POST" && /^\/api\/admin\/system\/logs\/compare\/?$/.test(url)) return "system.read";
  if (
    req.method === "POST" &&
    /^\/api\/admin\/security-defense\/url-blocklist\/(?:preview|edge\/inspect|whitelist\/preview|suggestions\/preview)\/?$/.test(
      url
    )
  )
    return "security.read";
  if (/\/cron\/preview$/.test(url) && req.method === "POST") return "cron.read";
  if (/\/core\/retention\/[^/]+\/preview$/.test(url) && req.method === "POST") return "retention.read";
  const read =
    ["GET", "HEAD"].includes(req.method) ||
    /\/layout\/preview$/.test(url) ||
    /^\/api\/admin\/seo\/(?:preview|validate)$/.test(url) ||
    /^\/api\/admin\/error-pages\/\d{3}\/preview$/.test(url);
  if (/^\/api\/admin\/backups/.test(url)) {
    if (req.method === "POST" && /^\/api\/admin\/backups\/library\//.test(url)) {
      if (/\/contents\/?$/.test(url)) return "backups.download";
      if (/\/retention\/?$/.test(url)) return "backups.delete";
      if (/\/bulk\/?$/.test(url))
        return req.body?.action === "restore"
          ? "backups.restore"
          : req.body?.action === "archive"
            ? "backups.delete"
            : "backups.write";
      if (/\/points\/?$/.test(url))
        return req.body?.action === "retire"
          ? "backups.delete"
          : req.body?.action === "verify"
            ? "backups.verify"
            : "backups.create";
    }
    // Source-reference endpoints fetch remote content and can create a backup;
    // keep their existing broad write grant. Preparation is not restore approval.
    if (req.method === "POST" && /^\/api\/admin\/backups\/source-(?:resolve|deploy)\/?$/.test(url))
      return "backups.write";
    if (/^\/api\/admin\/backups\/[^/]+\/download\/?$/.test(url)) return "backups.download";
    if (/\/uploads(?:\/|$)/.test(url)) return "backups.upload";
    if (/\/(?:recover|restore|plan|diff|prepare(?:\/[a-f0-9]{24})?)\/?$/.test(url)) return "backups.restore";
    if (req.method === "POST" && /^\/api\/admin\/backups\/(?:offsite\/)?trash\/(?:early-)?purge\/?$/.test(url))
      return "backups.delete";
    if (req.method === "POST" && /\/backups\/offsite\/trash\/[^/]+$/.test(url)) return "backups.delete";
    if (req.method === "POST" && /\/backups\/(?:offsite\/)?trash\/[^/]+\/purge$/.test(url)) return "backups.delete";
    if (/^\/api\/admin\/backups\/trash\/[^/]+\/early-purge(?:-preview)?\/?$/.test(url)) return "backups.delete";
    if (/\/verify$/.test(url) || /\/backups\/disaster-recovery\/acceptance\/?$/.test(url)) return "backups.verify";
    if (req.method === "DELETE" || /\/prune$/.test(url)) return "backups.delete";
    if (req.method === "POST" && /\/backups\/?$/.test(url)) return "backups.create";
  }
  const modules = [
    [/^\/api\/admin\/android-(?:devices|automation)(?:\/|$)/, "android"],
    [/^\/api\/admin\/error-pages(?:\/|$)/, "settings"],
    [/^\/api\/admin\/seo(?:\/|$)/, "seo"],
    [/\/core\/load-balancer/, "loadbalancer"],
    [/\/core\/credentials/, "secrets"],
    [/\/core\/data-transfer/, "transfer"],
    [/\/core\/trash/, "trash"],
    [/\/core\/api-management/, "api"],
    [/\/core\/api-monitor/, "api"],
    [/\/core\/fcm(?:\/|$)/, "secrets"],
    [/\/core\/packages(?:\/|$)/, "updates"],
    [/\/core\/zalo(?:\/|$)/, "zalo"],
    [/\/core\/telegram(?:\/|$)/, "telegram"],
    [/\/core\/mcp(?:\/|$)/, "mcp"],
    [/\/core\/webhooks/, "webhooks"],
    [/\/core\/permissions/, "permissions"],
    [/\/core\/jobs|\/core\/events/, "jobs"],
    [/\/core\/migrations/, "migrations"],
    [/\/core\/features/, "features"],
    [/\/core\/incidents/, "incidents"],
    [/\/security-defense/, "security"],
    [/\/core\/storage/, "storage"],
    [/\/core\/retention/, "retention"],
    [/\/core\/modules/, "modules"],
    [/\/core\/database-(?:health|explorer)/, "database"],
    [/\/core\/repair/, "repair"],
    [/\/core\/cache/, "cache"],
    [/\/layout(?:\/|$)|\/site-assets/, "layout"],
    [/\/mobile-app(?:\/|$)/, "settings"],
    [/\/site-code/, "layout"],
    [/\/languages/, "languages"],
    [/\/affiliate/, "affiliate"],
    [/\/commerce/, "commerce"],
    [/\/deposits/, "deposits"],
    [/\/wallets/, "wallets"],
    [/\/users/, "users"],
    [/\/backups/, "backups"],
    [/\/audit/, "audit"],
    [/\/emails|\/outbox|\/smtp|\/email-templates|\/email-batches/, "email"],
    [/\/analytics/, "analytics"],
    [/\/notifications/, "notifications"],
    [/\/addons/, "addons"],
    [/\/cron/, "cron"],
    [/\/updates/, "updates"],
    [/\/configs|\/site-settings/, "settings"]
  ];
  const resource = modules.find(([pattern]) => pattern.test(url))?.[1] || "system";
  if (resource === "addons") return "addons.manage";
  if (resource === "audit" || resource === "analytics") return resource + ".read";
  if (resource === "notifications") return "notifications.write";
  if (/\/site-code/.test(url) && !read) return "layout.code";
  return resource + (read ? ".read" : ".write");
}

cache.registerRebuilder(ROLE_CACHE, reload, 20);
module.exports = {
  init,
  reload,
  grants,
  registerGrants,
  listRoles,
  createRole,
  updateRole,
  removeRole,
  assignUser,
  effective,
  explain,
  can,
  any,
  normalize,
  normalizeRoles,
  forRequest
};
