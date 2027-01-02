"use strict";

const siteTime = require("./siteTime");
const Config = require("../models/Config");
const config = require("./config");
const AppError = require("./appError");

const key = "table_presentation";
const sizes = [10, 25, 50, 100];
const modes = ["page", "scroll"];
const presets = ["basic", "advanced"];
const defaults = { mode: "page", pageSize: 50, batchSize: 25, preset: "basic", userSize: true };
const definitions = {
  "admin.users": ["users", "users.read"],
  "admin.configs": ["website", "settings.read"],
  "admin.config-history": ["website", "settings.read"],
  "admin.jobs": ["operations", "jobs.read"],
  "admin.events": ["operations", "jobs.read"],
  "admin.system-logs": ["operations", "system.read"],
  "admin.system-log-comparison": ["operations", "system.read"],
  "admin.audit": ["operations", "audit.read"],
  "admin.audit-changes": ["operations", "audit.read"],
  "admin.incident-evidence": ["operations", "incidents.read"],
  "admin.incidents": ["operations", "incidents.read"],
  "admin.cron": ["operations", "cron.read"],
  "admin.cron-runs": ["operations", "cron.read"],
  "admin.email-logs": ["operations", "email.read"],
  "admin.wallets": ["users", "wallets.read"],
  "admin.packages": ["operations", "updates.read"],
  "admin.egress-profiles": ["operations", "secrets.read"],
  "admin.egress-events": ["operations", "secrets.read"],
  "admin.egress-groups": ["operations", "secrets.read"],
  "admin.egress-rules": ["operations", "secrets.read"],
  "admin.credentials": ["operations", "secrets.read"],
  "admin.local-backups": ["operations", "backups.read"],
  "admin.backup-recovery": ["operations", "backups.read"],
  "admin.wallet-history": ["users", "wallets.read"],
  "account.wallet-history": ["account", null],
  "account.realtime-apps": ["account", null],
  "admin.realtime-apps": ["operations", "api.read"],
  "admin.analytics-visitors": ["operations", "analytics.read"],
  "admin.analytics-visits": ["operations", "analytics.read"],
  "admin.support-tickets": ["operations", "support.write"],
  "account.support-tickets": ["account", null],
  "admin.database-collections": ["operations", "database.read"],
  "admin.database-health-collections": ["operations", "database.read"],
  "admin.database-health-indexes": ["operations", "database.read"],
  "admin.database-health-trend": ["operations", "database.read"],
  "admin.addon-compatibility": ["operations", "addons.manage"],
  "admin.data-transfer-history": ["operations", "transfer.read"],
  "admin.data-transfer-preview": ["operations", ["transfer.read", "transfer.write"]],
  "admin.api-keys": ["operations", "api.read"],
  "admin.email-batch-picker": ["operations", ["email.read", "email.write", "users.read"]],
  "admin.email-batch-recipients": ["operations", "email.read"],
  "admin.offsite-backups": ["operations", "backups.read"],
  "admin.nginx-history": ["operations", "nginx.read"],
  "admin.cloudflare-dns": ["operations", "cloudflare.read"],
  "admin.cloudflare-history": ["operations", "cloudflare.read"],
  "admin.keyring-history": ["operations", "secrets.read"],
  "admin.storage-namespaces": ["operations", "storage.read"],
  "admin.storage-classes": ["operations", "storage.read"],
  "admin.storage-plans": ["operations", "storage.read"],
  "admin.storage-provider-files": ["operations", "storage.read"],
  "admin.storage-local-files": ["operations", "storage.read"],
  "admin.core-cache-namespaces": ["operations", "cache.read"],
  "admin.redis-inventory": ["operations", "redis.read"],
  "admin.redis-audit": ["operations", "redis.read"],
  "admin.redis-backups": ["operations", "redis.inspect"],
  "admin.redis-jobs": ["operations", "jobs.read"],
  "admin.redis-keys": ["operations", "cache.read"],
  "admin.redis-value": ["operations", "cache.inspect"],
  "admin.redis-metric-history": ["operations", "cache.read"],
  "admin.vps-capacity-history": ["operations", "system.read"],
  "admin.vps-capacity-hosts": ["operations", "capacity.read"],
  "admin.vps-capacity-cleanup": ["operations", "capacity.write"],
  "admin.database-query-shapes": ["operations", "database.performance.read"],
  "admin.database-performance-history": ["operations", "database.performance.read"],
  "admin.source-branches": ["operations", "layout.code"],
  "admin.source-dependencies": ["operations", "layout.code"],
  "admin.api-catalog": ["operations", "api.read"],
  "admin.api-live": ["operations", "api.read"],
  "admin.api-history": ["operations", "api.read"],
  "admin.api-key-usage": ["operations", "api.read"],
  "admin.error-pages": ["website", "settings.read"],
  "admin.update-scope-files": ["operations", "updates.read"],
  "admin.update-versions": ["operations", "updates.read"],
  "admin.analytics-top-pages": ["operations", "analytics.read"],
  "admin.analytics-online": ["operations", "analytics.read"],
  "admin.docker-inventory": ["operations", "docker.read"],
  "admin.docker-operations": ["operations", "docker.operate"],
  "admin.docker-builds": ["operations", "docker.deploy"],
  "admin.tracing-alerts": ["operations", "system.read"],
  "admin.database-documents": ["operations", "database.documents.read"],
  "admin.database-profile": ["operations", "database.documents.read"],
  "admin.database-batch": ["operations", "database.documents.read"],
  "account.food-order-top-products": ["account", null],
  "account.qr-scan-daily": ["account", null],
  "account.qr-scan-history": ["account", null],
  "account.telegram-broadcast-results": ["account", null],
  "account.telegram-broadcast-chats": ["account", null],
  "account.telegram-known-chats": ["account", null],
  "account.telegram-updates": ["account", null],
  "account.telegram-deliveries": ["account", null],
  "account.banking-transactions": ["account", null],
  "account.osint-scan-history": ["account", null],
  "account.internet-http-status-results": ["account", null],
  "account.internet-port-checker-results": ["account", null],
  "account.login-history": ["account", null],
  "account.notification-preferences": ["account", null],
  "admin.webhook-endpoints": ["operations", "webhooks.read"],
  "admin.webhook-deliveries": ["operations", "webhooks.read"],
  "admin.seo-pages": ["website", "seo.read"],
  "admin.seo-gsc-summary": ["website", "seo.read"],
  "admin.seo-gsc-pages": ["website", "seo.read"],
  "admin.seo-gsc-queries": ["website", "seo.read"],
  "admin.shop-products": ["operations", "commerce.read"],
  "admin.database-indexes": ["operations", "database.index.read"],
  "admin.database-query": ["operations", "database.query.read"],
  "admin.database-index-usage": ["operations", "database.performance.read"],
  "admin.database-index-trends": ["operations", "database.performance.read"],
  "admin.database-approvals": ["operations", "database.governance.read"],
  "admin.database-governance-audit": ["operations", "database.governance.read"],
  "admin.update-test-registry": ["operations", "updates.read"],
  "admin.operation-related-audit": ["operations", "audit.read"],
  "admin.operation-related-attempt": ["operations", "incidents.read"],
  "admin.operation-related-task": ["operations", "system.read"],
  "admin.operation-related-repair": ["operations", "repair.read"],
  "admin.browser-local-storage": ["operations", "storage.read"],
  "admin.browser-session-storage": ["operations", "storage.read"],
  "admin.browser-cache-storage": ["operations", "storage.read"],
  "admin.browser-service-workers": ["operations", "storage.read"],
  "admin.browser-indexed-db": ["operations", "storage.read"],
  "admin.browser-diagnostics": ["operations", "storage.read"],
  "admin.management-nodes": ["operations", "modules.read"],
  "admin.management-runs": ["operations", "modules.read"],
  "admin.repair-history": ["operations", "repair.read"],
  "admin.security-quarantines": ["operations", "security.read"],
  "admin.url-blocklist": ["operations", "security.read"],
  "admin.security-events": ["operations", "security.read"],
  "admin.vps-nodes": ["operations", "loadbalancer.read"],
  "admin.vps-operations": ["operations", "loadbalancer.read"],
  "admin.vps-events": ["operations", "loadbalancer.read"],
  "admin.load-balancer-inventory": ["operations", "loadbalancer.read"],
  "admin.load-balancer-slots": ["operations", "loadbalancer.read"],
  "admin.load-balancer-machines": ["operations", "loadbalancer.read"],
  "admin.load-balancer-operations": ["operations", "loadbalancer.read"],
  "admin.core-trash": ["operations", "trash.read"],
  "admin.slo-groups": ["operations", "system.read"],
  "admin.slo-nodes": ["operations", "system.read"],
  "admin.android-automation-scripts": ["operations", "android.read"],
  "admin.android-automation-runs": ["operations", "android.read"],
  "admin.android-automation-batch-devices": ["operations", "android.read"],
  "admin.android-automation-batches": ["operations", "android.read"],
  "admin.android-automation-batch-details": ["operations", "android.read"],
  "admin.android-automation-packages": ["operations", "android.read"],
  "admin.android-automation-triggers": ["operations", "android.read"],
  "admin.android-network-history": ["operations", "android.read"],
  "admin.android-notification-history": ["operations", "android.read"],
  "admin.mika-runs": ["operations", "mika.read"],
  "admin.android-devices": ["operations", "android.read"],
  "admin.android-command-history": ["operations", "android.read"],
  "admin.fcm-devices": ["operations", "secrets.read"],
  "admin.fcm-logs": ["operations", "secrets.read"],
  "admin.core-roles": ["operations", "permissions.read"],
  "admin.core-modules": ["operations", "modules.read"],
  "admin.core-migrations": ["operations", "migrations.read"],
  "admin.core-features": ["operations", "features.read"],
  "admin.database-governance-backups": ["operations", ["database.governance.read", "backups.read"]]
};
const tables = Object.fromEntries(Object.entries(definitions).map(([id, [section]]) => [id, section]));
const sections = [...new Set(Object.values(tables))];
const variants = {
  "admin.cron": { presets: [...presets, "subtable"] },
  "admin.local-backups": { exportPage: true },
  "admin.database-collections": { sizes: [10, 25, 50] },
  "admin.redis-keys": { modes: ["scroll"], sizes: [10] },
  "admin.redis-value": { modes: ["scroll"], sizes: [1] },
  "admin.redis-metric-history": { sizes: [10, 25, 50] },
  "admin.vps-capacity-history": { sizes: [10, 25, 50] },
  "admin.database-performance-history": { sizes: [10, 25, 50] },
  "admin.offsite-backups": { modes: ["scroll"] },
  "admin.tracing-alerts": { sizes: [10, 25, 50] },
  "admin.database-documents": { sizes: [10, 20] },
  "admin.database-query": { sizes: [10, 20] },
  "admin.database-index-usage": { sizes: [10, 20] },
  "admin.android-automation-scripts": { sizes: [10, 20] },
  "admin.android-automation-runs": { sizes: [10, 20] },
  "admin.android-network-history": { sizes: [10, 20, 25, 50, 100] },
  "admin.android-notification-history": { sizes: [10, 20, 25, 50] },
  "admin.android-devices": { sizes: [10, 20, 25, 50, 100] },
  "admin.android-command-history": { sizes: [10, 20, 25, 50, 100] },
  "admin.database-approvals": { sizes: [10, 20] },
  "admin.database-governance-audit": { sizes: [10, 20] }
};
const fields = {
  mode: modes,
  pageSize: sizes,
  batchSize: sizes,
  preset: presets,
  userSize: [false, true]
};
const empty = () => ({ global: {}, sections: {}, tables: {} });
const invalid = () => new AppError(400, "errors.validation");
const conflict = () => new AppError(409, "table_presentation.conflict");

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function settings(value, table) {
  if (!object(value)) throw invalid();
  const variant = variants[table];
  const allowed = {
    ...fields,
    mode: variant?.modes || modes,
    preset: variant?.presets || presets,
    pageSize: variant?.sizes || sizes,
    batchSize: variant?.sizes || sizes,
    ...(variant?.exportPage ? { exportPage: [false, true] } : {})
  };
  return Object.fromEntries(
    Object.entries(value).map(([field, selection]) => {
      if (!Object.hasOwn(allowed, field) || !allowed[field].includes(selection)) throw invalid();
      return [field, selection];
    })
  );
}

function overrides(value, keys, byTable = false) {
  if (!object(value)) throw invalid();
  return Object.fromEntries(
    Object.entries(value).map(([name, selection]) => {
      if (!keys.includes(name)) throw invalid();
      return [name, settings(selection, byTable ? name : undefined)];
    })
  );
}

function normalize(value) {
  if (!object(value) || Object.keys(value).some(field => !Object.hasOwn(empty(), field))) throw invalid();
  return {
    global: settings(value.global ?? {}),
    sections: overrides(value.sections ?? {}, sections),
    tables: overrides(value.tables ?? {}, Object.keys(tables), true)
  };
}

function present(row) {
  let value = empty();
  try {
    value = normalize(row?.value ?? value);
  } catch {
    // A manually edited config falls back to safe defaults.
  }
  return { value, revision: row?.revision ?? 0 };
}

async function get(session = null) {
  return present(await Config.findOne({ key }).select("value revision -_id").session(session).lean());
}

async function update(input, { session = null, afterCommit } = {}) {
  if (!Number.isSafeInteger(input?.revision) || input.revision < 0) throw invalid();
  const value = normalize(input.value);
  const before = await get(session);
  if (before.revision !== input.revision) throw conflict();
  let row;
  try {
    row = await Config.findOneAndUpdate(
      { key, revision: before.revision },
      {
        $set: { value, type: "object", public: false, description: "DataTables display settings" },
        $inc: { revision: 1 }
      },
      { returnDocument: "after", upsert: before.revision === 0, runValidators: true, session }
    ).lean();
  } catch (error) {
    if (error?.code === 11000) throw conflict();
    throw error;
  }
  if (!row) throw conflict();
  if (afterCommit) afterCommit(() => config.refresh());
  else await config.refresh();
  return { before, after: present(row) };
}

function resolve(value, table) {
  if (!Object.hasOwn(tables, table)) throw invalid();
  const effective = { ...defaults, ...value.global, ...value.sections[tables[table]], ...value.tables[table] };
  const variant = variants[table];
  const allowed = variant?.sizes || sizes;
  const max = allowed.at(-1);
  return {
    ...effective,
    mode: variant?.modes?.includes(effective.mode) === false ? variant.modes[0] : effective.mode,
    pageSize: Math.min(effective.pageSize, max),
    batchSize: Math.min(effective.batchSize, max),
    sizes: allowed
  };
}

function offset(query, limit) {
  if (query.page === undefined) return null;
  if (query.cursor !== undefined || query.before !== undefined || !/^[1-9][0-9]{0,4}$/.test(query.page))
    throw invalid();
  if (typeof query.page !== "string" && typeof query.page !== "number") throw invalid();
  return (Number(query.page) - 1) * limit;
}

function dateRange(value) {
  if (value === undefined || value === "") return null;
  const start = siteTime.dayStart(value);
  if (!Number.isFinite(start)) throw invalid();
  const end = siteTime.dayStart(siteTime.addDays(value, 1));
  if (!(end > start)) throw invalid();
  return { $gte: new Date(start), $lt: new Date(end) };
}

function pattern(value) {
  if (value === undefined) return null;
  if (typeof value !== "string" || value.length > 100) throw invalid();
  const text = value.trim();
  return text ? new RegExp(require("./validation").escapeRegex(text), "i") : null;
}

async function mongoPage(model, filter, input, { limit, select, serialize = item => item, maxTimeMS, direction = -1 }) {
  const start = offset(input, limit);
  const rows = model.find(filter).sort({ _id: direction });
  if (select) rows.select(select);
  if (maxTimeMS) rows.maxTimeMS(maxTimeMS);
  if (start !== null) {
    const count = model.countDocuments(filter);
    if (maxTimeMS) count.maxTimeMS(maxTimeMS);
    const [items, total] = await Promise.all([rows.skip(start).limit(limit).lean(), count]);
    return { items: items.map(serialize), total };
  }
  const items = await rows.limit(limit + 1).lean();
  return {
    items: items.slice(0, limit).map(serialize),
    nextCursor: items.length > limit ? String(items[limit - 1]._id) : null
  };
}

function grant(table) {
  if (typeof table !== "string" || !Object.hasOwn(definitions, table)) throw invalid();
  return definitions[table][1];
}

module.exports = {
  get,
  update,
  resolve,
  normalize,
  grant,
  offset,
  pattern,
  dateRange,
  mongoPage,
  defaults,
  modes,
  presets,
  sizes,
  sections,
  tables,
  variants
};
