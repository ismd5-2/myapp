"use strict";
const mongoose = require("mongoose");
const Config = require("../models/Config");
const Plan = require("../models/ConfigPlan");
const Change = require("../models/ConfigChange");
const config = require("./config");
const providers = require("./credentialProviders");
const registry = require("./configRegistry");
const audit = require("./audit");
const secret = require("./secretCrypto");
const permissions = require("./adminPermissions");
const AppError = require("./appError");
const validation = require("./validation");
const version = require("../package.json").version;
const allowedTypes = config.ALLOWED_TYPES;
const revision = item => Number(item?.revision) || 0;
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function authorize(req, write = false) {
  if (!permissions.can(req.user, write ? "settings.write" : "settings.read"))
    throw new AppError(403, "errors.forbidden");
}
function safe(item) {
  if (!item) return null;
  return config.maskConfig({
    key: item.key,
    value: item.value,
    type: item.type,
    description: item.description,
    public: item.public,
    revision: revision(item),
    updatedAt: item.updatedAt,
    updatedBy: item.updatedBy
  });
}
function id(value) {
  if (!/^[a-f0-9]{24}$/.test(value || "")) throw new AppError(400, "errors.invalid_id");
  return new mongoose.Types.ObjectId(value);
}

function pageOffset(query, limit) {
  if (query.page === undefined) return null;
  if (query.cursor) throw new AppError(400, "errors.validation");
  const page = validation.integer(query.page, { min: 1, fallback: 0 });
  const offset = (page - 1) * limit;
  if (!Number.isSafeInteger(offset) || offset < 0) throw new AppError(400, "errors.validation");
  return offset;
}

const configRow = item => ({ ...safe(item), meta: registry.publicDefinition(item.key), source: "db" });
const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

async function numberedConfigs(filter, defaults, includeStored, offset, limit, defaultCount) {
  const storedCount = includeStored ? await Config.countDocuments(filter) : 0;
  const total = storedCount + defaults.length;
  const recordsTotal = (await Config.countDocuments({})) + defaultCount;
  if (offset >= total) return { items: [], total, recordsTotal };
  if (!storedCount) return { items: defaults.sort(byKey).slice(offset, offset + limit), total, recordsTotal };

  // At most one virtual default per registry key can precede the requested row.
  // The previous stored key lets us count the skipped virtual rows exactly.
  const skipped = Math.min(storedCount, Math.max(0, offset - defaults.length));
  const rows = await Config.find(filter)
    .sort({ key: 1 })
    .skip(Math.max(0, skipped - 1))
    .limit(offset - skipped + limit + Number(skipped > 0))
    .lean();
  const previous = skipped > 0 ? rows.shift() : null;
  const remainingDefaults = previous ? defaults.filter(item => item.key > previous.key) : defaults;
  const start = Math.max(0, offset - skipped - (defaults.length - remainingDefaults.length));
  const combined = [...rows.map(configRow), ...remainingDefaults].sort(byKey);
  return { items: combined.slice(start, start + limit), total, recordsTotal };
}

async function list(req, query = {}) {
  authorize(req);
  const clauses = [];
  const q = String(query.q || "").trim();
  if (q.length > 200) throw new AppError(400, "errors.validation");
  if (q)
    clauses.push({
      $or: [
        { key: { $regex: escapeRegex(q), $options: "i" } },
        { description: { $regex: escapeRegex(q), $options: "i" } }
      ]
    });
  if (query.group) {
    if (!Object.hasOwn(registry.prefixes, query.group)) throw new AppError(400, "errors.validation");
    clauses.push({ key: { $regex: registry.prefixes[query.group] } });
  }
  if (query.type) {
    if (!allowedTypes.includes(query.type)) throw new AppError(400, "errors.validation");
    clauses.push({ type: query.type });
  }
  if (query.public !== undefined && query.public !== "") {
    if (!["true", "false"].includes(query.public)) throw new AppError(400, "errors.validation");
    clauses.push({ public: query.public === "true" });
  }
  for (const key of ["sensitive", "overrides"])
    if (query[key] !== undefined && query[key] !== "" && !["true", "false"].includes(query[key]))
      throw new AppError(400, "errors.validation");
  if (query.sensitive === "true" || query.sensitive === "false") {
    const sensitive = {
      $or: [
        { key: { $regex: config.SENSITIVE_KEY_PATTERN.source, $options: "i" } },
        { key: { $in: [...providers.keys, "storage_active_target"] } }
      ]
    };
    clauses.push(query.sensitive === "true" ? sensitive : { $nor: sensitive.$or });
  }
  if (query.cursor) {
    if (typeof query.cursor !== "string" || query.cursor.length > 200) throw new AppError(400, "errors.validation");
    clauses.push({ key: { $gt: query.cursor } });
  }
  const limit = validation.integer(query.limit, { min: 1, max: 100, fallback: 10 });
  const offset = pageOffset(query, limit);
  const filter = clauses.length ? { $and: clauses } : {};
  const includeStored = query.overrides !== "false";
  const stored = new Set(
    (
      await Config.find({ key: { $in: registry.keys } })
        .select("key")
        .lean()
    ).map(item => item.key)
  );
  const defaults =
    query.overrides === "true"
      ? []
      : registry.keys
          .filter(key => !stored.has(key))
          .map(key => {
            const meta = registry.publicDefinition(key),
              fallback = registry.fallback(key);
            return {
              ...safe({ key, value: fallback.value, type: meta.type, description: "", public: false }),
              meta,
              source: fallback.source,
              virtual: true
            };
          })
          .filter(
            item =>
              (!query.cursor || item.key > query.cursor) &&
              (!query.group || item.meta.group === query.group) &&
              (!query.type || item.type === query.type) &&
              query.public !== "true" &&
              (query.sensitive !== "true" || item.meta.sensitive) &&
              (query.sensitive !== "false" || !item.meta.sensitive) &&
              (!q || (item.key + " " + item.description).toLowerCase().includes(q.toLowerCase()))
          );
  if (offset !== null)
    return numberedConfigs(filter, defaults, includeStored, offset, limit, registry.keys.length - stored.size);
  const rows = includeStored
    ? await Config.find(filter)
        .sort({ key: 1 })
        .limit(limit + 1)
        .lean()
    : [];
  const combined = [...rows.map(configRow), ...defaults].sort(byKey);
  return { items: combined.slice(0, limit), nextCursor: combined.length > limit ? combined[limit - 1].key : null };
}
function catalog(req) {
  authorize(req);
  return {
    format: "app-config-v1",
    groups: Object.keys(registry.prefixes),
    prefixes: registry.prefixes,
    types: allowedTypes,
    sensitivePattern: config.SENSITIVE_KEY_PATTERN.source,
    sensitiveKeys: [...providers.keys, "storage_active_target"],
    keys: registry.keys.map(key => ({
      ...registry.publicDefinition(key),
      fallbackSource: registry.fallback(key).source
    }))
  };
}
function normalize(req, input, old) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AppError(400, "errors.validation");
  const key = String(input.key || "").trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,199}$/.test(key) || /^language_(?:[a-z]{2}|keys)$/.test(key))
    throw new AppError(400, "errors.validation");
  const meta = registry.definition(key);
  if (meta.manager) throw new AppError(409, "nc.config_managed");
  if (meta.grant && !permissions.can(req.user, meta.grant)) throw new AppError(403, "errors.forbidden");
  if (
    !Number.isSafeInteger(input.revision) ||
    input.revision !== revision(old) ||
    (input.updatedAt && new Date(input.updatedAt).getTime() !== new Date(old?.updatedAt || 0).getTime())
  )
    throw new AppError(409, "layout.conflict");
  if (!["set", "delete", "reset"].includes(input.operation || "set")) throw new AppError(400, "errors.validation");
  const operation = input.operation || "set";
  if (operation !== "set") return { key, operation, before: old || null, after: null };
  const type = input.type || meta.type || old?.type || "string";
  if (!allowedTypes.includes(type) || (meta.type && type !== meta.type)) throw new AppError(400, "config.invalid_type");
  let value;
  const secretAction = input.secretAction || (input.value !== undefined && input.value !== "" ? "replace" : "keep");
  if (meta.sensitive && secretAction === "keep") {
    value = providers.keys.has(key) ? providers.decode(old?.value) : (old?.value ?? "");
  } else if (meta.sensitive && input.secretAction === "clear") value = "";
  else value = config.normalizeValue(providers.keys.has(key) ? providers.decode(input.value) : input.value, type);
  if (meta.options && !meta.options.includes(value)) throw new AppError(400, "errors.validation");
  if (
    type === "number" &&
    (!Number.isFinite(value) ||
      (meta.type === "number" && !Number.isSafeInteger(value)) ||
      value < (meta.min ?? -Number.MAX_SAFE_INTEGER) ||
      value > (meta.max ?? Number.MAX_SAFE_INTEGER))
  )
    throw new AppError(400, "errors.validation");
  if (typeof value === "string" && meta.max && value.length > meta.max) throw new AppError(400, "errors.validation");
  const isPublic = input.public === true;
  if (isPublic && meta.sensitive) throw new AppError(400, "config.sensitive_not_public");
  return {
    key,
    operation,
    before: old || null,
    after: {
      key,
      value: providers.keys.has(key) ? providers.encode(value) : value,
      type,
      public: isPublic,
      description: String(input.description ?? old?.description ?? "").slice(0, 500)
    }
  };
}
async function preview(req, input) {
  authorize(req, true);
  const entries = input?.changes;
  if (
    !Array.isArray(entries) ||
    !entries.length ||
    entries.length > 100 ||
    new Set(entries.map(x => x?.key)).size !== entries.length
  )
    throw new AppError(400, "errors.validation");
  const rows = await Config.find({ key: { $in: entries.map(x => String(x?.key || "").trim()) } }).lean();
  const existing = new Map(rows.map(row => [row.key, row]));
  const changes = entries.map(entry => normalize(req, entry, existing.get(entry.key)));
  const next = key => {
    const changed = changes.find(change => change.key === key);
    const value = changed
      ? (changed.after?.value ?? registry.fallback(key).value)
      : config.get(key, registry.fallback(key).value);
    return providers.keys.has(key) ? providers.decode(value) : value;
  };
  if (
    next("smtp_host") &&
    changes.some(x => /^smtp_(host|port|secure|username|password|from_name|from_email)$/.test(x.key))
  ) {
    require("./email").validate({
      host: next("smtp_host"),
      port: next("smtp_port"),
      secure: next("smtp_secure"),
      username: next("smtp_username"),
      password: next("smtp_password"),
      fromName: next("smtp_from_name"),
      fromEmail: next("smtp_from_email")
    });
  }
  if (Number(next("backup_upload_idle_seconds")) > Number(next("backup_upload_lifetime_seconds")))
    throw new AppError(400, "errors.validation");
  const plan = await Plan.create({
    actor: req.user._id,
    version,
    encrypted: secret.encrypt(JSON.stringify(changes)),
    expiresAt: new Date(Date.now() + 300000),
    purgeAt: new Date(Date.now() + 86400000)
  });
  return {
    id: String(plan._id),
    expiresAt: plan.expiresAt,
    changes: changes.map(change => ({
      key: change.key,
      operation: change.operation,
      before: safe(change.before),
      after: safe(change.after),
      fallback: !change.after
        ? {
            ...registry.fallback(change.key),
            value: registry.definition(change.key).sensitive ? null : registry.fallback(change.key).value
          }
        : null
    }))
  };
}
async function apply(req, planId, input) {
  authorize(req, true);
  if (input?.confirmed !== true) throw new AppError(400, "errors.validation");
  const filter = { _id: id(planId), actor: req.user._id };
  const found = await Plan.findOne(filter).lean();
  if (!found) throw new AppError(404, "errors.not_found");
  if (found.status === "applied") return found.result;
  if (found.version !== version || found.expiresAt <= new Date()) throw new AppError(409, "layout.conflict");
  const proposed = JSON.parse(secret.decrypt(found.encrypted));
  if (proposed.some(item => item.key === "maintenance" && item.after?.value !== true))
    await require("./recoveryDispatch").assertReleased();
  return audit.transaction(
    req,
    result => ({
      action: "config.group_apply",
      resource: "config",
      target: planId,
      metadata: { keys: proposed.map(x => x.key), historyId: result.historyId }
    }),
    async options => {
      const currentPlan = await Plan.findOne(filter).session(options.session).lean();
      if (currentPlan.status === "applied") return currentPlan.result;
      if (currentPlan.expiresAt <= new Date()) throw new AppError(409, "layout.conflict");
      const committed = [];
      for (const change of proposed) {
        const current = await Config.findOne({ key: change.key }).session(options.session).lean();
        if (
          Boolean(current) !== Boolean(change.before) ||
          revision(current) !== revision(change.before) ||
          JSON.stringify(current?.value) !== JSON.stringify(change.before?.value) ||
          current?.public !== change.before?.public ||
          current?.type !== change.before?.type ||
          current?.description !== change.before?.description ||
          new Date(current?.updatedAt || 0).getTime() !== new Date(change.before?.updatedAt || 0).getTime()
        )
          throw new AppError(409, "layout.conflict");
        // Recheck current grants and schema even for a previously approved plan.
        normalize(
          req,
          {
            ...change.after,
            key: change.key,
            operation: change.operation,
            revision: revision(current),
            secretAction: "replace"
          },
          current
        );
        if (change.key === "telegram_bot_token" && change.after?.value) {
          const ownership = require("./telegramBot/ownership");
          const token = providers.decode(change.after.value);
          if (ownership.account(token)) await ownership.reserve("login", token, options.session);
        }
        if (!change.after) {
          if (current) await Config.deleteOne({ _id: current._id }, { session: options.session });
        } else {
          await Config.updateOne(
            { key: change.key },
            { $set: { ...change.after, revision: revision(current) + 1, updatedBy: req.user._id } },
            { session: options.session, upsert: true, runValidators: true }
          );
        }
        committed.push({ key: change.key, before: current, after: change.after });
      }
      const [history] = await Change.create(
        [
          {
            actor: req.user._id,
            note: String(input.note || "").slice(0, 500),
            keys: committed.map(x => x.key),
            environment: require("./releaseIdentity").current().environment,
            releaseSha: require("./releaseIdentity").current().releaseSha || "",
            encrypted: secret.encrypt(JSON.stringify(committed))
          }
        ],
        { session: options.session }
      );
      const result = { historyId: String(history._id), keys: committed.map(x => x.key), applied: true };
      const claimed = await Plan.updateOne(
        { ...filter, status: "preview" },
        { $set: { status: "applied", result } },
        { session: options.session }
      );
      if (claimed.modifiedCount !== 1) throw new AppError(409, "layout.conflict");
      options.afterCommit(async () => {
        await config.refresh();
        config.notifyCredentials(committed.map(x => x.key));
        require("./realtime").emitLocalPermission("settings.read", "admin:configs", { historyId: result.historyId });
      });
      return result;
    }
  );
}
async function history(req, query = {}) {
  authorize(req);
  const size = validation.integer(query.limit, { min: 1, max: 100, fallback: 10 });
  const offset = pageOffset(query, size);
  const q = validation.text(query.q, { max: 100 }) || "";
  const filter = {};
  if (q) {
    const pattern = { $regex: escapeRegex(q), $options: "i" };
    filter.$or = [{ keys: pattern }, { note: pattern }];
    if (/^[a-f0-9]{24}$/i.test(q)) filter.$or.push({ actor: new mongoose.Types.ObjectId(q) });
  }
  if (offset !== null) {
    const [items, recordsTotal, total] = await Promise.all([
      Change.find(filter).select("-encrypted").sort({ _id: -1 }).skip(offset).limit(size).lean(),
      Change.countDocuments({}),
      q ? Change.countDocuments(filter) : null
    ]);
    return { items, total: total ?? recordsTotal, recordsTotal };
  }
  if (query.cursor) filter._id = { $lt: id(query.cursor) };
  const rows = await Change.find(filter)
    .select("-encrypted")
    .sort({ _id: -1 })
    .limit(size + 1)
    .lean();
  return { items: rows.slice(0, size), nextCursor: rows.length > size ? String(rows[size - 1]._id) : null };
}
async function inspectHistory(req, historyId) {
  authorize(req);
  const change = await Change.findById(id(historyId)).lean();
  if (!change) throw new AppError(404, "errors.not_found");
  const source = JSON.parse(secret.decrypt(change.encrypted));
  return {
    environment: change.environment || "",
    releaseSha: change.releaseSha || "",
    note: change.note || "",
    changes: source.map(row => ({ key: row.key, before: safe(row.before), after: safe(row.after) }))
  };
}
async function restorePreview(req, historyId) {
  authorize(req, true);
  const change = await Change.findById(id(historyId)).lean();
  if (!change) throw new AppError(404, "errors.not_found");
  const source = JSON.parse(secret.decrypt(change.encrypted));
  const rows = await Config.find({ key: { $in: change.keys } }).lean(),
    current = new Map(rows.map(x => [x.key, x]));
  return preview(req, {
    changes: source.map(x => ({
      ...(x.before || {}),
      key: x.key,
      operation: x.before ? "set" : "delete",
      revision: revision(current.get(x.key)),
      updatedAt: current.get(x.key)?.updatedAt,
      secretAction: "replace"
    }))
  });
}
async function exportBundle(req) {
  authorize(req);
  const rows = await Config.find({}).sort({ key: 1 }).lean();
  return {
    format: "app-config-v1",
    items: rows.map(item => ({ ...safe(item), revision: undefined, updatedAt: undefined, updatedBy: undefined }))
  };
}
module.exports = { catalog, list, preview, apply, history, inspectHistory, restorePreview, exportBundle };
