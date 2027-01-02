const editorPolicy = require("./adminEditorPolicy");
const crypto = require("node:crypto");
const mongoose = require("mongoose");
const Plan = require("../models/DataTransferPlan");
const Config = require("../models/Config");
const Role = require("../models/PermissionRole");
const Feature = require("../models/FeatureFlag");
const config = require("./config");
const permissions = require("./permissionEngine");
const features = require("./featureFlags");
const layout = require("./siteLayout");
const site = require("./siteSettings");
const siteTime = require("./siteTime");
const tasks = require("./systemTasks");
const audit = require("./audit");
const realtime = require("./realtime");
const events = require("./eventBus");
const userCache = require("./user");
const lock = require("./operationLock");
const AppError = require("./appError");
const User = require("../models/User");
const flagCsv = require("./featureFlagCsv");
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 500;
const DEFINITIONS = Object.freeze({
  configs: { label: "Safe configuration", grant: "settings" },
  roles: { label: "Custom roles", grant: "permissions" },
  features: { label: "Feature Flags", grant: "features" },
  site: { label: "Website settings", grant: "settings" },
  layout: { label: "Layout draft blocks", grant: "layout" }
});
const CONFIGS = Object.freeze({ site_keywords: "string", analytics_enabled: "boolean" });
const SITE_FIELDS = Object.freeze({
  appName: ["app_name", "string", 120],
  description: ["siteDescription", "string", 500],
  theme: ["site_theme", "string", 10],
  language: ["site_language", "string", 12],
  timeZone: ["site_time_zone", "string", 80],
  dateTimeFormat: ["site_date_time_format", "string", 32],
  announcementEnabled: ["site_announcement_enabled", "boolean"],
  announcementTitle: ["site_announcement_title", "string", 160],
  announcementContent: ["site_announcement_content", "string", 64000],
  announcementFormat: ["site_announcement_format", "string", 10]
});
function invalid(code = 400) {
  throw new AppError(code, "errors.validation");
}
function object(value, keys) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(key => !keys.includes(key))
  )
    invalid();
}
function text(value, max, required = false) {
  if (typeof value !== "string" || value.length > editorPolicy.cap(max) || (required && !value.trim())) invalid();
  return value.trim();
}
function array(value, max, check) {
  if (!Array.isArray(value) || value.length > editorPolicy.cap(max) || value.some(item => !check(item))) invalid();
  return [...new Set(value)].sort();
}
function hash(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function check(req, resources, write = false) {
  if (!permissions.can(req.user, "transfer." + (write ? "write" : "read"))) throw new AppError(403, "errors.forbidden");
  for (const resource of resources) {
    if (!Object.hasOwn(DEFINITIONS, resource)) invalid();
    if (!permissions.can(req.user, DEFINITIONS[resource].grant + (write ? ".write" : ".read")))
      throw new AppError(403, "errors.forbidden");
  }
}
function catalog(req) {
  check(req, []);
  return {
    maxBytes: editorPolicy.unlimited() ? 0 : MAX_BYTES,
    maxRows: editorPolicy.unlimited() ? 0 : MAX_ROWS,
    previewMinutes: 10,
    resources: Object.entries(DEFINITIONS)
      .filter(([, def]) => permissions.can(req.user, def.grant + ".read"))
      .map(([key, def]) => ({
        key,
        label: def.label,
        writable: permissions.can(req.user, "transfer.write") && permissions.can(req.user, def.grant + ".write")
      }))
  };
}
function normalize(resource, input) {
  if (resource === "configs") {
    object(input, ["key", "value"]);
    if (
      !Object.hasOwn(CONFIGS, input.key) ||
      typeof input.value !== CONFIGS[input.key] ||
      (typeof input.value === "string" && input.value.length > editorPolicy.cap(500))
    )
      invalid();
    return { key: input.key, value: input.value };
  }
  if (resource === "roles") {
    object(input, ["key", "name", "description", "grants"]);
    const key = text(input.key, 60, true).toLowerCase();
    if (!/^[a-z][a-z0-9_.-]{2,60}$/.test(key)) invalid();
    return {
      key,
      name: text(input.name, 120, true),
      description: text(input.description ?? "", 500),
      grants: permissions.normalize(array(input.grants, 100, item => typeof item === "string"))
    };
  }
  if (resource === "features") {
    object(input, ["key", "name", "description", "enabled", "rollout", "roles", "users"]);
    const key = text(input.key, 80, true).toLowerCase();
    if (
      !/^[a-z][a-z0-9_.-]{2,80}$/.test(key) ||
      typeof input.enabled !== "boolean" ||
      typeof input.rollout !== "number" ||
      !Number.isFinite(input.rollout) ||
      input.rollout < 0 ||
      input.rollout > 100
    )
      invalid();
    return {
      key,
      name: text(input.name, 140, true),
      description: text(input.description ?? "", 500),
      enabled: input.enabled,
      rollout: input.rollout,
      roles: array(input.roles, 50, item => typeof item === "string" && /^[a-z][a-z0-9_.-]{1,60}$/i.test(item)),
      users: array(input.users, 500, item => typeof item === "string" && /^[a-f0-9]{24}$/i.test(item))
    };
  }
  if (resource === "site") {
    object(input, ["key", ...Object.keys(SITE_FIELDS)]);
    if (input.key !== "site") invalid();
    const result = { key: "site" };
    for (const [field, [, type, max]] of Object.entries(SITE_FIELDS)) {
      // Old bundles predate site-wide time settings. Leave those keys untouched on import.
      if ((field === "timeZone" || field === "dateTimeFormat") && !Object.hasOwn(input, field)) continue;
      if (typeof input[field] !== type) invalid();
      result[field] = type === "string" ? text(input[field], max, field === "appName") : input[field];
    }
    if (result.timeZone !== undefined && !siteTime.validZone(result.timeZone)) invalid();
    if (result.dateTimeFormat !== undefined && !siteTime.formats.includes(result.dateTimeFormat)) invalid();
    if (!site.THEMES.includes(result.theme) || !site.LANGUAGES.includes(result.language)) invalid();
    return result;
  }
  if (resource === "layout") {
    object(input, ["key", ...layout.SLOTS]);
    if (input.key !== "site") invalid();
    const result = { key: "site" };
    for (const slot of layout.SLOTS) {
      object(input[slot], ["enabled", "html", "mode"]);
      if (input[slot].mode !== "safe") invalid();
      result[slot] = layout.section(input[slot]);
    }
    return result;
  }
  invalid();
}
function portable(resource, doc) {
  if (!doc) return null;
  if (resource === "roles")
    return { key: doc.key, name: doc.name, description: doc.description || "", grants: doc.grants };
  if (resource === "features")
    return {
      key: doc.key,
      name: doc.name,
      description: doc.description || "",
      enabled: doc.enabled,
      rollout: doc.rollout,
      roles: doc.roles,
      users: (doc.users || []).map(String)
    };
  // Configuration projections never expose arbitrary nested values.
  return { key: doc.key, value: ["string", "boolean"].includes(typeof doc.value) ? doc.value : "[unsupported value]" };
}
async function current(entry) {
  if (entry.resource === "layout") return layout.get();
  const model = entry.resource === "roles" ? Role : entry.resource === "features" ? Feature : Config;
  return model
    .findOne({ key: entry.key })
    .select(entry.resource === "features" ? "+_trash" : "")
    .lean();
}
function before(entry, doc) {
  if (entry.resource === "layout")
    return Object.fromEntries(
      layout.SLOTS.map(slot => [
        slot,
        { ...layout.section({ ...doc.draft[slot], mode: "safe" }), mode: doc.draft[slot].mode || "safe" }
      ])
    );
  return portable(entry.resource, doc);
}
function entriesFor(resource, value) {
  if (resource !== "site") return [{ resource, key: value.key, value }];
  const entries = Object.entries(SITE_FIELDS)
    .filter(([field]) => Object.hasOwn(value, field))
    .map(([field, [key]]) => ({
      resource,
      key,
      value: { key, value: value[field] }
    }));
  entries.push({ resource, key: "site_title", value: { key: "site_title", value: value.appName } });
  return entries;
}
function summary(entries) {
  return {
    total: entries.length,
    create: entries.filter(e => e.action === "create").length,
    update: entries.filter(e => e.action === "update").length,
    unchanged: entries.filter(e => e.action === "unchanged").length
  };
}
async function preview(req, bundle, csv = null) {
  object(bundle, ["format", "version", "resources", "exportedAt"]);
  if (
    bundle.format !== "core-data" ||
    bundle.version !== 1 ||
    Buffer.byteLength(JSON.stringify(bundle)) > editorPolicy.cap(MAX_BYTES)
  )
    invalid();
  object(bundle.resources, Object.keys(DEFINITIONS));
  const names = Object.keys(bundle.resources);
  if (!names.length) invalid();
  check(req, names, true);
  const entries = [],
    errors = csv ? csv.errors.map(row => ({ resource: "features", ...row })) : [],
    seen = new Set();
  let rows = 0;
  for (const resource of names) {
    const input = bundle.resources[resource];
    if (!Array.isArray(input) || (rows += input.length) > editorPolicy.cap(MAX_ROWS)) invalid();
    for (let index = 0; index < input.length; index++) {
      try {
        const value = normalize(resource, input[index]);
        for (const entry of entriesFor(resource, value)) {
          const identity = (["configs", "site"].includes(resource) ? "config" : resource) + ":" + entry.key;
          if (seen.has(identity)) invalid();
          seen.add(identity);
          const doc = await current(entry);
          if ((resource === "roles" && doc?.builtIn) || (resource === "features" && doc?._trash)) invalid(409);
          if (["configs", "site"].includes(resource) && doc && typeof doc.value !== typeof entry.value.value)
            invalid(409);
          const old = before(entry, doc);
          if (csv && old) {
            entry.value.roles = old.roles || [];
            entry.value.users = old.users || [];
          }
          const next =
            resource === "layout" ? Object.fromEntries(layout.SLOTS.map(slot => [slot, value[slot]])) : entry.value;
          entries.push({
            ...entry,
            baseline: hash(doc),
            documentId: doc?._id ? String(doc._id) : null,
            updatedAt: doc?.updatedAt || null,
            revision: doc?.revision || 0,
            before: old,
            after: next,
            action: !doc ? "create" : hash(old) === hash(next) ? "unchanged" : "update"
          });
        }
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        errors.push({
          resource,
          row: csv?.rows[index].row ?? index + 1,
          error: error.statusCode === 409 ? "protected" : "invalid"
        });
      }
    }
  }
  if (!rows || entries.length > editorPolicy.cap(MAX_ROWS)) invalid();
  if (errors.length) return { valid: false, errors, summary: summary(entries), items: [] };
  if ((await Plan.countDocuments({ actor: req.user._id, state: "preview", expiresAt: { $gt: new Date() } })) >= 5)
    invalid(429);
  const plan = await Plan.create({
    actor: req.user._id,
    entries,
    summary: summary(entries),
    expiresAt: new Date(Date.now() + 600000)
  });
  await audit.record(req, {
    action: "data_transfer.preview",
    resource: "data_transfer",
    target: plan._id,
    metadata: { rows: entries.length, resources: names.join(",") }
  });
  return {
    valid: true,
    id: String(plan._id),
    expiresAt: plan.expiresAt,
    summary: plan.summary,
    items: entries.map(({ resource, key, action, before, after }) => ({ resource, key, action, before, after }))
  };
}
async function previewCsv(req, source) {
  check(req, ["features"], true);
  const csv = flagCsv.parse(source, MAX_BYTES, MAX_ROWS);
  if (!csv.rows.length)
    return {
      valid: false,
      errors: csv.errors.map(row => ({ resource: "features", ...row })),
      summary: summary([]),
      items: []
    };
  return preview(
    req,
    { format: "core-data", version: 1, resources: { features: csv.rows.map(row => row.value) } },
    csv
  );
}
async function writeEntry(entry, actor) {
  if (entry.resource === "layout") {
    const state = await layout.get();
    await layout.mutate({ revision: entry.revision, draft: { ...state.draft, ...entry.after } }, actor, "save");
    return;
  }
  const model = entry.resource === "roles" ? Role : entry.resource === "features" ? Feature : Config;
  const value = ["configs", "site"].includes(entry.resource)
    ? {
        value: entry.value.value,
        type: typeof entry.value.value,
        ...(entry.documentId ? {} : { public: entry.key.startsWith("site_announcement_") })
      }
    : { ...entry.value, ...(entry.resource === "features" ? { updatedBy: actor } : {}) };
  if (!entry.documentId) {
    await model.create({
      key: entry.key,
      ...value,
      ...(entry.resource === "roles" ? { createdBy: actor } : {}),
      ...(entry.resource === "features" ? { revision: 1 } : {})
    });
    return;
  }
  const filter = {
    _id: entry.documentId,
    key: entry.key,
    updatedAt: entry.updatedAt ? new Date(entry.updatedAt) : { $exists: false }
  };
  Object.assign(filter, entry.before);
  const patch = { $set: value };
  if (entry.resource === "features") {
    filter._trash = { $exists: false };
    if (entry.revision === 0) filter.$or = [{ revision: 0 }, { revision: { $exists: false } }];
    else filter.revision = entry.revision;
    patch.$inc = { revision: 1 };
  }
  if (entry.resource === "roles") filter.builtIn = false;
  const result = await model.updateOne(filter, patch, { runValidators: true });
  if (result.matchedCount !== 1) invalid(409);
}
async function refresh(changed) {
  if (changed.some(e => ["configs", "site"].includes(e.resource))) {
    await config.refresh();
    realtime.emitLocalPermission("settings.read", "site:settings", site.get());
    if (changed.some(e => e.key.startsWith("site_announcement_")))
      await config.set("site_announcement_version", Date.now(), "number", "Announcement version", true);
  }
  if (changed.some(e => e.resource === "features")) {
    await features.reload();
    for (const entry of changed.filter(e => e.resource === "features"))
      await events.emit(
        "feature_flag.updated",
        { key: entry.key, enabled: entry.value.enabled },
        { source: "features" }
      );
  }
  if (changed.some(e => e.resource === "roles")) {
    await permissions.reload();
    userCache.clear();
    for (const entry of changed.filter(e => e.resource === "roles"))
      await events.emit("permission.role.updated", { key: entry.key }, { source: "permission" });
  }
}
async function init() {
  await Plan.updateMany(
    { state: "applying" },
    {
      $set: { state: "failed" },
      $unset: { entries: "" }
    }
  );
}
async function apply(req, id) {
  if (!mongoose.Types.ObjectId.isValid(id)) invalid();
  const plan = await Plan.findOne({ _id: id, actor: req.user._id, state: "preview", expiresAt: { $gt: new Date() } })
    .select("+entries")
    .lean();
  if (!plan) invalid(409);
  check(req, [...new Set(plan.entries.map(e => e.resource))], true);
  return lock.run("data_import", async lease => {
    // Validate every source before the first mutation; each write also compares its timestamp/revision.
    for (const entry of plan.entries) {
      lease.assert();
      if (hash(await current(entry)) !== entry.baseline) invalid(409);
    }
    const claimed = await Plan.updateOne(
      { _id: id, actor: req.user._id, state: "preview", expiresAt: { $gt: new Date() } },
      { $set: { state: "applying", expiresAt: new Date(Date.now() + 86400000) } }
    );
    if (!claimed.modifiedCount) invalid(409);
    const changed = [];
    let task;
    let processed = 0;
    try {
      task = await tasks.start({
        kind: "data_import",
        title: "Data import",
        actor: req.user._id,
        metadata: { plan: id, rows: plan.entries.length }
      });
      await Plan.updateOne({ _id: id }, { $set: { taskId: task.id } });
      const progress = { completed: 0, total: plan.entries.length, unit: "rows", stage: "data_importing" };
      await task.update(progress);
      for (const entry of plan.entries) {
        lease.assert();
        if (entry.action !== "unchanged") {
          // Recheck complete state as well as CAS: a soft-delete changes no updatedAt.
          if (hash(await current(entry)) !== entry.baseline) invalid(409);
          await writeEntry(entry, req.user._id);
          changed.push(entry);
          await Plan.updateOne({ _id: id }, { $set: { "summary.applied": changed.length } });
        }
        processed++;
        if (processed % 10 === 0 || processed === plan.entries.length)
          await task.update({ ...progress, completed: processed });
      }
      await task.update({ stage: "finalizing" });
      await refresh(changed);
      await Plan.updateOne(
        { _id: id },
        { $set: { state: "success", summary: { ...plan.summary, applied: changed.length } }, $unset: { entries: "" } }
      );
      await task.success("completed", { applied: changed.length });
      await audit.record(req, {
        action: "data_transfer.import",
        resource: "data_transfer",
        target: id,
        metadata: { applied: changed.length, task: task.id }
      });
      realtime.emitLocalUser(String(req.user._id), "account:data-transfer", {});
      return { id, state: "success", applied: changed.length, taskId: task.id };
    } catch (error) {
      await refresh(changed).catch(() => {});
      await Plan.updateOne(
        { _id: id },
        { $set: { state: "failed", summary: { ...plan.summary, applied: changed.length } }, $unset: { entries: "" } }
      ).catch(() => {});
      await task?.fail("Import stopped; applied " + changed.length + " entries").catch(() => {});
      await audit.record(req, {
        action: "data_transfer.import_failed",
        resource: "data_transfer",
        target: id,
        metadata: { applied: changed.length, task: task?.id || "" }
      });
      realtime.emitLocalUser(String(req.user._id), "account:data-transfer", {});
      // No source values or database error messages in task/log/API responses.
      invalid(409);
    }
  });
}
async function exportBundle(req, resources, filter) {
  if (!Array.isArray(resources) || !resources.length || new Set(resources).size !== resources.length) invalid();
  check(req, resources);
  if (filter !== undefined) {
    object(filter, ["q"]);
    if (resources.length !== 1 || resources[0] !== "features" || typeof filter.q !== "string" || filter.q.length > 100)
      invalid();
  }
  return tasks.run(
    { kind: "data_export", title: "Data export", actor: req.user._id, metadata: { resources: resources.join(",") } },
    async () => {
      const bundle = { format: "core-data", version: 1, exportedAt: new Date().toISOString(), resources: {} };
      let count = 0;
      for (const resource of resources) {
        let rows;
        if (resource === "roles")
          rows = (
            await Role.find({ builtIn: false })
              .sort({ key: 1 })
              .limit(editorPolicy.unlimited() ? 0 : MAX_ROWS + 1)
              .lean()
          ).map(doc => portable(resource, doc));
        else if (resource === "features" && filter) {
          rows = [];
          const fold = value => value.normalize("NFC").toLocaleLowerCase();
          const term = fold(filter.q.trim());
          const cursor = Feature.find({ _trash: { $exists: false } })
            .sort({ key: 1 })
            .lean()
            .cursor();
          for await (const doc of cursor) {
            if (!fold([doc.name, doc.key, doc.description, ...(doc.roles || [])].join(" ")).includes(term)) continue;
            rows.push(portable(resource, doc));
            if (rows.length > editorPolicy.cap(MAX_ROWS)) invalid(413);
          }
        } else if (resource === "features")
          rows = (
            await Feature.find({ _trash: { $exists: false } })
              .sort({ key: 1 })
              .limit(editorPolicy.unlimited() ? 0 : MAX_ROWS + 1)
              .lean()
          ).map(doc => portable(resource, doc));
        else if (resource === "configs")
          rows = (
            await Config.find({ key: { $in: Object.keys(CONFIGS) } })
              .sort({ key: 1 })
              .lean()
          ).map(doc => portable(resource, doc));
        else if (resource === "site") {
          const value = site.get();
          rows = [
            {
              key: "site",
              appName: value.appName,
              description: value.description,
              theme: value.theme,
              language: value.language,
              timeZone: value.timeZone,
              dateTimeFormat: value.dateTimeFormat,
              announcementEnabled: value.announcement.enabled,
              announcementTitle: value.announcement.title,
              announcementContent: value.announcement.content,
              announcementFormat: value.announcement.format
            }
          ];
        } else {
          const draft = (await layout.get()).draft;
          rows = [
            {
              key: "site",
              ...Object.fromEntries(layout.SLOTS.map(slot => [slot, layout.section({ ...draft[slot], mode: "safe" })]))
            }
          ];
        }
        if (
          (count += rows.length * (resource === "site" ? Object.keys(SITE_FIELDS).length + 1 : 1)) >
          editorPolicy.cap(MAX_ROWS)
        )
          invalid(413);
        bundle.resources[resource] = rows.map(row => normalize(resource, row));
      }
      if (Buffer.byteLength(JSON.stringify(bundle)) > editorPolicy.cap(MAX_BYTES)) invalid(413);
      if (filter) {
        const user = await User.findById(req.user._id).select("role permissions active status").lean();
        if (!user || user.active === false || user.status !== "active" || user.permissions?.login === false)
          throw new AppError(403, "errors.forbidden");
        check({ user }, resources);
      }
      await audit.record(req, {
        action: "data_transfer.export",
        resource: "data_transfer",
        metadata: { rows: count, resources: resources.join(",") }
      });
      return bundle;
    }
  );
}
async function history(req, query = {}) {
  check(req, []);
  const limit = Math.min(100, Math.max(1, Math.floor(Number(query.limit) || 10)));
  const page = Math.min(10000, Math.max(1, Math.floor(Number(query.page) || 1)));
  const filter = { actor: req.user._id, expiresAt: { $gt: new Date() } };
  const search = require("./tablePresentation").pattern(query.q);
  if (search) filter.$or = [{ state: search }, { taskId: search }];
  const [items, total] = await Promise.all([
    Plan.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select("_id state summary taskId createdAt expiresAt")
      .lean(),
    Plan.countDocuments(filter)
  ]);
  return { items, total, page, limit };
}
module.exports = { init, catalog, normalize, preview, previewCsv, apply, exportBundle, history, MAX_BYTES, MAX_ROWS };
