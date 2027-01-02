const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Resource = require("../models/TrashResource");
const FeatureFlag = require("../models/FeatureFlag");
const featureFlags = require("./featureFlags");
const permissions = require("./adminPermissions");
const audit = require("./audit");
const realtime = require("./realtime");
const AppError = require("./appError");
const logger = require("./logger");
const providers = new Map();
const activeFilter = Object.freeze({ _trash: { $exists: false } });

async function register(resource, options) {
  const { model, label, fields, ownerField = "", readGrant = "", writeGrant = "", addon = "", afterChange } = options;
  if (
    !/^(core\.[a-z-]+|addon:[a-z0-9_-]+:[a-z0-9_-]+)$/.test(resource) ||
    !model?.schema?.options?.timestamps ||
    !model.schema.path("updatedAt") ||
    model.schema.path("_id")?.instance !== "ObjectId" ||
    !Array.isArray(fields) ||
    fields.length > 20 ||
    fields.some(field => !/^[a-z][a-zA-Z0-9_]*$/.test(field) || /secret|password|token|credential|hash/i.test(field)) ||
    (ownerField && model.schema.path(ownerField)?.instance !== "ObjectId") ||
    typeof label !== "string" ||
    !label ||
    label.length > 120
  )
    throw new AppError(400, "errors.validation");
  if (addon && (!ownerField || !model.collection.name.startsWith("addon_" + addon + "_")))
    throw new AppError(403, "errors.forbidden");
  const meta = { label, collectionName: model.collection.name, ownerField, readGrant, writeGrant, addon };
  const existing = await Resource.findById(resource).lean();
  if (existing && ["collectionName", "ownerField", "addon"].some(key => existing[key] !== meta[key]))
    throw new AppError(409, "errors.validation");
  await Resource.updateOne({ _id: resource }, { $set: meta }, { upsert: true });
  const collection = mongoose.connection.db.collection(meta.collectionName);
  if (!model.schema.path("_trash")) model.schema.add({ _trash: { type: mongoose.Schema.Types.Mixed, select: false } });
  const indexes = [
    [{ "_trash.id": 1 }, { unique: true, sparse: true }],
    [{ "_trash.deletedAt": 1 }, {}]
  ];
  if (ownerField) indexes.push([{ [ownerField]: 1, "_trash.deletedAt": -1 }, {}]);
  for (const [key, opts] of indexes) {
    if (!model.schema.indexes().some(([existing]) => JSON.stringify(existing) === JSON.stringify(key)))
      model.schema.index(key, opts);
    await collection.createIndex(key, opts);
  }
  providers.set(resource, { ...meta, fields, collection, afterChange });
  return {
    active: userId => ({
      ...activeFilter,
      ...(ownerField ? { [ownerField]: new mongoose.Types.ObjectId(String(userId)) } : {})
    }),
    discard: (req, id) => discard(resource, { _id: new mongoose.Types.ObjectId(String(id)) }, req, !!ownerField)
  };
}
async function init() {
  await register("core.features", {
    model: FeatureFlag,
    label: "Feature Flags",
    fields: ["key", "name", "enabled", "rollout"],
    readGrant: "features.read",
    writeGrant: "features.write",
    afterChange: featureFlags.reload
  });
  await register("core.system-tasks", {
    model: require("../models/SystemTask"),
    label: "System Tasks",
    fields: ["kind", "title", "status", "finishedAt"],
    readGrant: "system.read",
    writeGrant: "system.write",
    afterChange: () => require("./systemTasks").notify()
  });
  await register("core.cron-jobs", {
    model: require("../models/CronJob"),
    label: "Cron Jobs (HTTP)",
    fields: ["name", "task", "enabled", "lastStatus"],
    readGrant: "cron.read",
    writeGrant: "cron.write",
    afterChange: () => realtime.emitLocalPermission("cron.read", "cron:changed", {})
  });
  await register("core.webhooks", {
    model: require("../models/WebhookEndpoint"),
    label: "Webhooks",
    fields: ["name", "enabled", "events"],
    readGrant: "webhooks.read",
    writeGrant: "webhooks.write",
    afterChange: () => realtime.emitLocalPermission("webhooks.read", "core:webhooks", {})
  });
  await register("core.products", {
    model: require("../models/CommerceProduct"),
    label: "Shop products",
    fields: ["name", "sku", "kind", "price", "active"],
    readGrant: "commerce.read",
    writeGrant: "commerce.write",
    afterChange: () => realtime.emitLocalPermission("commerce.read", "admin:commerce-changed", {})
  });
  await register("core.notifications", {
    model: require("../models/Notification"),
    label: "Personal notifications",
    fields: ["title", "titleKey", "category", "type", "createdAt"],
    ownerField: "user"
  });
  await register("core.incidents", {
    model: require("../models/Incident"),
    label: "Resolved incidents",
    fields: ["title", "severity", "status", "module", "count", "resolvedAt"],
    readGrant: "incidents.read",
    writeGrant: "incidents.write",
    afterChange: () => require("./incidents").publish()
  });
  await register("core.permission-roles", {
    model: require("../models/PermissionRole"),
    label: "Unused custom roles",
    fields: ["key", "name", "description", "grants"],
    readGrant: "permissions.read",
    writeGrant: "permissions.write",
    afterChange: () => require("./permissionEngine").reload()
  });
  await register("core.users", {
    model: require("../models/User"),
    label: "Archived disabled accounts",
    fields: ["name", "username", "status"],
    readGrant: "users.read",
    writeGrant: "users.write",
    afterChange: () => require("./user").clear()
  });
  await register("core.product-categories", {
    model: require("../models/CommerceCategory"),
    label: "Unused shop categories",
    fields: ["name", "slug", "description"],
    readGrant: "commerce.read",
    writeGrant: "commerce.write",
    afterChange: () => realtime.emitLocalPermission("commerce.read", "admin:commerce-changed", {})
  });
}
function release(addon) {
  for (const [key, item] of providers) if (item.addon === addon) providers.delete(key);
}
function allowed(item, req, write = false, own = false) {
  if (!req?.user?._id) return false;
  if (item._id === "core.notifications" || item.collectionName === "notifications") return own && !!item.ownerField;
  if (["permissionroles", "users"].includes(item.collectionName)) return !own && req.user.role === "admin";
  if (item.ownerField) return true;
  return !own && permissions.can(req.user, write ? item.writeGrant : item.readGrant);
}
function ownerFilter(item, req) {
  return item.ownerField ? { [item.ownerField]: new mongoose.Types.ObjectId(String(req.user._id)) } : {};
}
async function notify(resource, item, req, action, target) {
  const provider = providers.get(resource);
  try {
    await provider?.afterChange?.();
  } catch {
    logger.warn("trash.refresh_failed", { resource });
  }
  await audit.record(req, {
    action: "trash." + action,
    resource,
    target,
    metadata: { addon: item.addon || "", owner: item.ownerField ? String(req.user._id) : null }
  });
  if (item.ownerField) realtime.emitLocalUser(String(req.user._id), "account:trash", {});
  else realtime.emitLocalPermission(item.readGrant, "core:trash", {});
}
async function ensureProvider(resource) {
  if (
    [
      "core.features",
      "core.system-tasks",
      "core.cron-jobs",
      "core.webhooks",
      "core.products",
      "core.notifications",
      "core.incidents",
      "core.permission-roles",
      "core.users",
      "core.product-categories"
    ].includes(resource) &&
    !providers.has(resource)
  )
    await init();
  return providers.get(resource);
}

async function discard(resource, filter, req, own = false, options = {}) {
  const item = await ensureProvider(resource);
  if (!item) throw new AppError(409, "errors.validation");
  if (!allowed(item, req, true, own)) throw new AppError(403, "errors.forbidden");
  if (
    [
      "core.webhooks",
      "core.products",
      "core.incidents",
      "core.permission-roles",
      "core.users",
      "core.product-categories"
    ].includes(resource) &&
    !permissions.can(req.user, "trash.write")
  )
    throw new AppError(403, "errors.forbidden");
  const guard =
    resource === "core.cron-jobs"
      ? { task: "http", archivedAt: null, lastStatus: { $ne: "running" } }
      : resource === "core.products"
        ? { active: false, sales: 0, kind: { $in: ["digital", "service"] } }
        : resource === "core.notifications"
          ? {
              category: { $in: ["messages", "addons"] },
              visible: { $ne: false },
              readAt: { $type: "date" },
              dedupeKey: { $exists: false },
              "data.approvalId": { $exists: false }
            }
          : resource === "core.incidents"
            ? { status: "resolved", resolvedAt: { $type: "date" } }
            : resource === "core.permission-roles"
              ? { builtIn: false }
              : resource === "core.users"
                ? {
                    role: "user",
                    status: "disabled",
                    active: false,
                    archivedAt: null,
                    "permissions.login": false,
                    "permissions.admin.0": { $exists: false },
                    "permissions.roles.0": { $exists: false }
                  }
                : {};
  const query = { $and: [filter, activeFilter, ownerFilter(item, req), guard] };
  const current = await item.collection.findOne(query, { session: options.session });
  if (!current) {
    // A running HTTP Cron is a conflict, not a missing resource. Keep the
    // atomic running/archived guard in both the lookup and update.
    if (
      resource === "core.cron-jobs" &&
      (await item.collection.findOne(
        {
          $and: [
            filter,
            activeFilter,
            ownerFilter(item, req),
            { task: "http", archivedAt: null, lastStatus: "running" }
          ]
        },
        { projection: { _id: 1 }, session: options.session }
      ))
    )
      throw new AppError(409, "errors.validation");
    throw new AppError(404, "errors.not_found");
  }
  if (
    resource === "core.products" &&
    (await require("../models/AffiliatePolicy")
      .exists({ _id: String(current._id) })
      .session(options.session || null))
  )
    throw new AppError(409, "errors.validation");
  if (
    resource === "core.incidents" &&
    (await require("../models/IncidentAttempt").exists({
      incident: current._id,
      status: { $in: ["running", "observing", "unknown"] }
    }))
  )
    throw new AppError(409, "incidents_v2.conflict");
  if (resource === "core.product-categories") {
    if (!options.session?.inTransaction()) throw new AppError(409, "errors.validation");
    // Includes soft-deleted products, so restoring one cannot introduce a dangling category.
    if (await require("../models/CommerceProduct").exists({ category: current._id }).session(options.session))
      throw new AppError(409, "shop.category_in_use");
  }
  if (resource === "core.permission-roles") {
    if (!options.session?.inTransaction()) throw new AppError(409, "errors.validation");
    if (await require("../models/User").exists({ "permissions.roles": current.key }).session(options.session))
      throw new AppError(409, "errors.validation");
  }
  if (resource === "core.users" && String(current._id) === String(req.user._id))
    throw new AppError(400, "admin.self_admin_protected");
  const snapshot = audit.sanitize(Object.fromEntries(item.fields.map(field => [field, current[field]])));
  if (Buffer.byteLength(JSON.stringify(snapshot)) > 16384) throw new AppError(400, "errors.validation");
  const tombstone = {
    id: crypto.randomUUID(),
    deletedAt: new Date(),
    actor: String(req.user._id),
    actorName: String(req.user.name || req.user.username || "").slice(0, 120),
    snapshot
  };
  const result = await item.collection.updateOne(
    { ...query, updatedAt: current.updatedAt || { $exists: false } },
    {
      $set: {
        _trash: tombstone,
        ...(resource === "core.users"
          ? {
              archivedAt: tombstone.deletedAt,
              active: false,
              status: "disabled",
              "permissions.login": false,
              updatedAt: tombstone.deletedAt
            }
          : {}),
        ...(resource === "core.permission-roles" ? { grants: [], updatedAt: tombstone.deletedAt } : {}),
        ...(["core.incidents", "core.product-categories"].includes(resource) ? { updatedAt: tombstone.deletedAt } : {}),
        ...(resource === "core.cron-jobs"
          ? { enabled: false, nextRunAt: null, archivedAt: tombstone.deletedAt, updatedAt: tombstone.deletedAt }
          : {}),
        ...(resource === "core.webhooks"
          ? {
              enabled: false,
              inboundAction: "off",
              inboundEncrypted: "",
              inboundOwner: null,
              pausedUntil: null,
              failureCount: 0,
              updatedAt: tombstone.deletedAt
            }
          : {}),
        ...(resource === "core.products" ? { active: false, updatedAt: tombstone.deletedAt } : {})
      },
      ...(resource === "core.webhooks" ? { $inc: { deliveryGeneration: 1 } } : {}),
      ...(["core.products", "core.product-categories"].includes(resource) ? { $inc: { revision: 1 } } : {})
    },
    { session: options.session }
  );
  if (!result.modifiedCount) throw new AppError(409, "errors.validation");
  if (options.afterCommit) options.afterCommit(() => notify(resource, item, req, "discard", tombstone.id));
  else await notify(resource, item, req, "discard", tombstone.id);
  return { resource, ...tombstone };
}
async function definitions(req, own = false) {
  return (await Resource.find({}).lean()).filter(item => allowed(item, req, false, own));
}
function projection(item) {
  return {
    _id: 0,
    resource: { $literal: item._id },
    label: { $literal: item.label },
    sourceId: { $toString: "$_id" },
    id: "$_trash.id",
    deletedAt: "$_trash.deletedAt",
    actor: "$_trash.actor",
    actorName: "$_trash.actorName",
    snapshot: "$_trash.snapshot",
    bytes: { $bsonSize: "$$ROOT" }
  };
}
async function list(req, query = {}, own = false) {
  const all = await definitions(req, own);
  const selected = query.resource ? all.filter(item => item._id === query.resource) : all;
  if (query.q !== undefined && (typeof query.q !== "string" || query.q.length > 100))
    throw new AppError(400, "errors.validation");
  const search = (query.q || "").trim();
  const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = search
    ? {
        $or: [
          "actorName",
          "sourceId",
          "snapshot.title",
          "snapshot.name",
          "snapshot.key",
          "snapshot.kind",
          "snapshot.status"
        ].map(field => ({ [field]: { $regex: escaped, $options: "i" } }))
      }
    : {};
  const page = Math.min(100000, Math.max(1, Math.floor(Number(query.page) || 1)));
  const limit = Math.min(100, Math.max(1, Math.floor(Number(query.limit) || 10)));
  const resources = all.map(item => ({
    resource: item._id,
    label: item.label,
    available: providers.has(item._id),
    writable: allowed(item, req, true, own),
    purgeAllowed: item._id !== "core.users",
    retentionDays: item._id === "core.users" ? null : effectiveDays(item),
    retentionOverride: item.retentionDays ?? null,
    policyWritable:
      item._id !== "core.users" &&
      !own &&
      permissions.can(req.user, "retention.write") &&
      permissions.can(req.user, "trash.write") &&
      (!item.addon || permissions.can(req.user, "addons.manage")) &&
      allowed(item, req, true)
  }));
  if (!selected.length) return { items: [], total: 0, logicalBytes: 0, resources, page, limit };
  const stages = item => [
    { $match: { "_trash.id": { $exists: true }, ...ownerFilter(item, req) } },
    { $project: projection(item) },
    { $match: matches }
  ];
  const pipeline = [
    ...stages(selected[0]),
    ...selected.slice(1).map(item => ({ $unionWith: { coll: item.collectionName, pipeline: stages(item) } })),
    { $sort: { deletedAt: -1, id: 1 } },
    {
      $facet: {
        items: [{ $skip: (page - 1) * limit }, { $limit: limit }],
        count: [{ $group: { _id: null, total: { $sum: 1 }, logicalBytes: { $sum: "$bytes" } } }]
      }
    }
  ];
  const [result] = await mongoose.connection.db
    .collection(selected[0].collectionName)
    .aggregate(pipeline, { maxTimeMS: 5000 })
    .toArray();
  return {
    items: result.items,
    total: result.count[0]?.total || 0,
    logicalBytes: result.count[0]?.logicalBytes || 0,
    resources,
    page,
    limit
  };
}
async function act(req, resource, id, action, own = false) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new AppError(400, "errors.validation");
  const item = await Resource.findById(resource).lean();
  if (!item || !allowed(item, req, true, own)) throw new AppError(403, "errors.forbidden");
  if (resource === "core.users" && action !== "restore") throw new AppError(409, "errors.validation");
  if (action === "restore" && !providers.has(resource)) throw new AppError(409, "errors.validation");
  const collection = mongoose.connection.db.collection(item.collectionName);
  const filter = { "_trash.id": id, ...ownerFilter(item, req) };
  const result =
    action === "restore"
      ? await collection.updateOne(filter, {
          $unset: { _trash: "" },
          ...(resource === "core.cron-jobs"
            ? { $set: { archivedAt: null, enabled: false, nextRunAt: null, updatedAt: new Date() } }
            : resource === "core.webhooks"
              ? { $set: { enabled: false, updatedAt: new Date() } }
              : resource === "core.product-categories"
                ? { $set: { updatedAt: new Date() }, $inc: { revision: 1 } }
                : resource === "core.products"
                  ? { $set: { active: false, updatedAt: new Date() }, $inc: { revision: 1 } }
                  : resource === "core.users"
                    ? {
                        $set: {
                          archivedAt: null,
                          active: false,
                          status: "disabled",
                          role: "user",
                          "permissions.login": false,
                          "permissions.admin": [],
                          "permissions.roles": [],
                          updatedAt: new Date()
                        }
                      }
                    : {})
        })
      : await collection.deleteOne(filter);
  if (!(result.modifiedCount || result.deletedCount)) throw new AppError(404, "errors.not_found");
  await notify(resource, item, req, action, id);
}
// Explicit deletion handles, never a live query. Validate the entire batch before
// doing any work; stale handles and unavailable providers are reported individually.
async function batch(req, input) {
  if (!permissions.can(req.user, "trash.write")) throw new AppError(403, "errors.forbidden");
  const { action, items } = input || {};
  if (
    !["restore", "purge"].includes(action) ||
    !Array.isArray(items) ||
    !items.length ||
    items.length > 100 ||
    (action === "purge" && input.confirm !== "PURGE")
  )
    throw new AppError(400, "errors.validation");
  const unique = new Set();
  const definitionsById = new Map((await definitions(req)).map(item => [item._id, item]));
  for (const item of items) {
    if (
      !item ||
      typeof item.resource !== "string" ||
      typeof item.id !== "string" ||
      !/^[a-f0-9-]{36}$/.test(item.id) ||
      unique.has(item.resource + "/" + item.id)
    )
      throw new AppError(400, "errors.validation");
    unique.add(item.resource + "/" + item.id);
    const definition = definitionsById.get(item.resource);
    if (!definition || !allowed(definition, req, true)) throw new AppError(403, "errors.forbidden");
    if (action === "purge" && definition._id === "core.users") throw new AppError(409, "errors.validation");
  }
  const results = [];
  for (const { resource, id } of items) {
    try {
      await act(req, resource, id, action);
      results.push({ resource, id, ok: true });
    } catch (error) {
      results.push({ resource, id, ok: false, status: error.statusCode || 500 });
    }
  }
  return {
    succeeded: results.filter(item => item.ok).length,
    failed: results.filter(item => !item.ok).length,
    results
  };
}
const DAY = 86400000;
function effectiveDays(item) {
  return require("./retention").normalizeDays(item.retentionDays, require("./retention").days("trash"));
}
function resourceCutoff(item, before) {
  return new Date(before.getTime() + (require("./retention").days("trash") - effectiveDays(item)) * DAY);
}
async function policyRevision() {
  const items = await Resource.find({}).select("_id retentionDays").sort({ _id: 1 }).lean();
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(items.map(item => [item._id, item.retentionDays ?? null])))
    .digest("hex");
}
async function savePolicy(req, resource, value) {
  if (!permissions.can(req.user, "retention.write") || !permissions.can(req.user, "trash.write"))
    throw new AppError(403, "errors.forbidden");
  if (value !== null && (!Number.isInteger(value) || value < 1 || value > 3650))
    throw new AppError(400, "errors.validation");
  return require("./operationLock").run(
    "trash-policy",
    async () => {
      const item = await Resource.findById(resource).lean();
      if (item?._id === "core.users") throw new AppError(409, "errors.validation");
      if (!item || !allowed(item, req, true) || (item.addon && !permissions.can(req.user, "addons.manage")))
        throw new AppError(403, "errors.forbidden");
      await Resource.updateOne({ _id: resource }, { $set: { retentionDays: value } });
      await audit.record(req, { action: "trash.policy_update", resource, metadata: { retentionDays: value } });
      realtime.emitLocalPermission("trash.read", "core:trash", {});
      realtime.emitLocalPermission("retention.read", "retention:changed", { key: "trash" });
      return { resource, retentionOverride: value, retentionDays: effectiveDays({ retentionDays: value }) };
    },
    { key: "retention:trash" }
  );
}
async function estimate(before) {
  let candidateCount = 0;
  let estimatedBytes = 0;
  for (const item of await Resource.find({}).lean()) {
    if (item._id === "core.users") continue;
    const [result] = await mongoose.connection.db
      .collection(item.collectionName)
      .aggregate(
        [
          { $match: { "_trash.deletedAt": { $lt: resourceCutoff(item, before) } } },
          { $group: { _id: null, count: { $sum: 1 }, bytes: { $sum: { $bsonSize: "$$ROOT" } } } }
        ],
        { maxTimeMS: 5000 }
      )
      .toArray();
    candidateCount += result?.count || 0;
    estimatedBytes += result?.bytes || 0;
  }
  return { candidateCount, estimatedBytes };
}
async function purge(before, { assert = () => {} } = {}) {
  let deleted = 0;
  for (const item of await Resource.find({}).lean()) {
    if (item._id === "core.users") continue;
    const collection = mongoose.connection.db.collection(item.collectionName);
    const cutoff = resourceCutoff(item, before);
    let removed = 0;
    for (let batch = 0; batch < 20; batch++) {
      assert();
      const entries = await collection
        .find(
          { "_trash.deletedAt": { $lt: cutoff } },
          { projection: { "_trash.id": 1, ...(item.ownerField ? { [item.ownerField]: 1 } : {}) } }
        )
        .limit(500)
        .toArray();
      if (!entries.length) break;
      assert();
      const result = await collection.deleteMany({
        "_trash.id": { $in: entries.map(entry => entry._trash.id) },
        "_trash.deletedAt": { $lt: cutoff }
      });
      removed += result.deletedCount;
      if (result.deletedCount && item.ownerField)
        for (const owner of new Set(entries.map(entry => String(entry[item.ownerField]))))
          realtime.emitLocalUser(owner, "account:trash", {});
    }
    deleted += removed;
    if (removed) {
      await audit.record(null, { action: "trash.retention_purge", resource: item._id, metadata: { deleted: removed } });
      if (!item.ownerField) realtime.emitLocalPermission(item.readGrant, "core:trash", {});
    }
  }
  return { deleted, before, maxPerResource: 10000 };
}

module.exports = {
  init,
  register,
  release,
  activeFilter,
  ensureProvider,
  discard,
  list,
  act,
  batch,
  savePolicy,
  policyRevision,
  estimate,
  purge
};
