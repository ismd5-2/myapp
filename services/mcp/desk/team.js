"use strict";
const { z } = require("zod");
const { createHash } = require("node:crypto");
const catalog = require("../catalog");
const doctor = require("../doctor");
const data = require("./sources");
const permissions = require("../../adminPermissions");
const AppError = require("../../appError");
// Only these combinations may be executed. Conditions apply to the immediate predecessor.
const roles = {
  overview: ["system_health", "task_summary", "backup_health"],
  investigate: ["release_incidents", "api_performance"],
  pipeline: ["ci_efficiency", "github_ci_status"],
  infrastructure: ["system_metrics", "vps_health", "docker_health"],
  transfer: ["backup_recovery_readiness", "database_health", "redis_health", "storage_usage"],
  finance: ["ai_budget"],
  mobile: ["mika_readiness", "notification_diagnostics"],
  push: ["notifyvn_health", "notification_diagnostics"],
  packages: [],
  publishing: ["seo_snapshot", "visitor_trends"],
  orders: ["menu_trends"],
  ledger: ["deposit_reconciliation"],
  support: ["support_queue", "translation_health"],
  code: [],
  addons: ["addon_compatibility"],
  security: ["security_overview", "permission_review"]
};
const extra = {
  investigate: "sentry",
  finance: "costs",
  transfer: "migration",
  packages: "packages",
  mobile: "telemetry",
  publishing: "analytics",
  code: "architecture"
};
const role = z.enum(Object.keys(roles));
const steps = z
  .array(z.strictObject({ role, when: z.enum(["always", "issue", "clear"]) }))
  .min(1)
  .max(5)
  .refine(rows => rows[0]?.when === "always" && new Set(rows.map(s => s.role)).size === rows.length);
function units(rows, includeImports = true) {
  return new Set(rows.flatMap(s => roles[s.role])).size + (includeImports ? rows.filter(s => extra[s.role]).length : 0);
}
const plan = z
  .strictObject({ steps, budget: z.number().int().min(1).max(16) })
  .refine(p => units(p.steps, false) <= p.budget);
const patterns = {
  overview:
    /\b(tong quan|tong hop|toan he thong|he thong|website|suc khoe|health|overall|daily|hang ngay|moi ngay|tac vu|tasks?)\b/,
  investigate: /\b(su co|loi|truy vet|trace|bug|errors?|incidents?|api|sentry)\b/,
  pipeline: /\b(ci|github|workflow|actions|kiem thu|pipeline|build)\b/,
  infrastructure: /\b(vps|ram|cpu|docker|ha tang|capacity|server)\b/,
  transfer:
    /\b(chuyen may|chuyen vps|sao luu|khoi phuc|dung luong|chuyen doi|cau hinh|migration|backup|storage|database|co so du lieu|redis|mongo(db)?)\b/,
  finance: /\b(chi phi|ngan sach|aws|hoa don|costs?|budget|billing)\b/,
  mobile: /\b(android|dien thoai|mika|pin|mobile|thiet bi)\b/,
  push: /\b(thong bao|notifyvn|fcm|notifications?|push)\b/,
  packages: /\b(apk|ban cai|goi cai|packages?)\b/,
  publishing: /\b(seo|luot truy cap|luu luong|analytics|traffic|visitors?)\b/,
  orders: /\b(don hang|dat mon|thuc don|doanh thu|menu|orders?|mon an)\b/,
  ledger: /\b(nap tien|doi soat|giao dich|deposits?|wallet|banking)\b/,
  support: /\b(ho tro|dich thuat|support|tickets?|translation)\b/,
  code: /\b(ma nguon|kien truc|thu vien|code|architecture|dependencies)\b/,
  addons: /\b(addons?|tien ich|extensions?)\b/,
  security: /\b(bao mat|quyen|security|permissions?)\b/
};
function suggest(text, available) {
  const prompt = text
    .toLowerCase()
    .replaceAll("đ", "d")
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "");
  const candidates = Object.keys(patterns)
    .filter(k => patterns[k].test(prompt))
    .sort((a, b) => prompt.search(patterns[a]) - prompt.search(patterns[b]));
  const selected = candidates.filter(k => available.includes(k)).slice(0, 5);
  const time = prompt.match(/(?:^|\s)([01]?\d|2[0-3])\s*(?:gio|h\b|am\b|pm\b|:00)/);
  let hour = time ? Number(time[1]) : null;
  if (hour !== null && hour < 12 && /(?:pm\b|(?:gio|h|:00)\s*(?:chieu|toi)\b)/.test(prompt.slice(time.index)))
    hour += 12;
  if (hour === 12 && /12\s*(?:am\b|(?:gio|h)\s*dem\b)/.test(prompt)) hour = 0;
  return {
    steps: selected.map(role => ({ role, when: "always" })),
    hour,
    omitted: candidates.length - selected.length,
    unsupported:
      /\b(xoa|restart|khoi dong lai|sua|deploy|merge|delete|remove|thanh toan|thuc thi|tat|bat lai|tu dong sua)\b/.test(
        prompt
      )
  };
}
function allowed(user, key) {
  return (
    Object.hasOwn(roles, key) &&
    permissions.can(user, "mcp.write") &&
    permissions.can(user, "system.write") &&
    (roles[key].length > 0 || user.role === "admin") &&
    roles[key].every(tool => catalog.permitted(user, tool))
  );
}
function signed(p, project, user) {
  const signature = createHash("sha256")
    .update(
      JSON.stringify(p.steps.map(s => [s.role, s.when, roles[s.role], user.role === "admin" ? extra[s.role] : null]))
    )
    .digest("hex");
  return { ...p, project, signature };
}
function permitted(user, config) {
  if (!config || !plan.safeParse({ steps: config.steps, budget: config.budget }).success) return false;
  return (
    units(config.steps, user.role === "admin") <= config.budget &&
    config.steps.every(s => allowed(user, s.role)) &&
    signed(config, config.project, user).signature === config.signature
  );
}
const tools = {
  release_incidents: ["active", "critical", "sameRelease", "otherRelease", "unknown", "new24h", "repeated"],
  api_performance: ["samples", "traced", "uniqueTraces"],
  ci_efficiency: ["sample", "retries", "failed", "hostedSeconds", "unknownSeconds", "retrySeconds", "scenarioSeconds"],
  notification_diagnostics: ["devices", "busy", "offline", "events", "delayed", "p95Ms", "clockUnknown"],
  notifyvn_health: ["enabled", "checkedOk"],
  storage_usage: ["files", "bytes", "trashItems", "trashBytes"],
  seo_snapshot: ["pages", "canonical", "affected", "regressions"],
  visitor_trends: ["sessions", "previous", "visitors", "registrations"],
  menu_trends: ["placed", "cancelled", "peakHour", "revenueVnd", "previousVnd"],
  deposit_reconciliation: ["sample", "matched", "missing", "duplicate", "mismatch", "bankVerified"]
};
function summarize(name, row, now) {
  const metrics = {},
    issues = [];
  const mark = k => {
    if (!issues.includes(k)) issues.push(k);
  };
  const missing = () => mark("coverage");
  if (!row) return { metrics, issues: ["coverage"], at: null };
  for (const key of tools[name] || []) metrics[key] = row[key] ?? null;
  let detail;
  switch (name) {
    case "system_health":
      metrics.ready = row.ready && !row.stale;
      if (!row.ready || row.stale) mark("readiness");
      break;
    case "task_summary":
      Object.assign(metrics, { active: row.active, failed24h: row.failed24h, stale: row.stale });
      if (row.failed24h) mark("failures");
      if (row.stale) mark("stale");
      break;
    case "backup_health":
      metrics.backups = row.total;
      if (row.olderThan24h || !row.total) mark("backup");
      break;
    case "release_incidents":
      if (row.active) mark("incidents");
      if (!row.hasRelease || row.unknown) missing();
      break;
    case "ci_efficiency":
      if (row.retries) mark("reruns");
      if (row.failed) mark("release");
      if (!row.sample || row.unknownSeconds) missing();
      break;
    case "notification_diagnostics":
      if (row.offline || row.delayed) mark("lag");
      if (!row.events || row.clockUnknown) missing();
      break;
    case "notifyvn_health":
      if (row.enabled && row.checkedOk === false) mark("lag");
      if (!row.enabled || row.checkedOk === null || !row.at || now - Date.parse(row.at) > data.day) missing();
      break;
    case "system_metrics": {
      const samples = row.items.filter(s => !s.stale);
      for (const k of ["cpuPct", "memoryUsedPct", "rssMb"]) {
        const values = samples.map(s => s[k]).filter(Number.isFinite);
        metrics[k] = values.length ? Math.max(...values) : null;
      }
      if (metrics.cpuPct >= 85 || metrics.memoryUsedPct >= 85) mark("pressure");
      if (samples.length !== row.items.length || metrics.cpuPct === null || metrics.memoryUsedPct === null) missing();
      break;
    }
    case "storage_usage":
      if (row.trashItems) mark("cleanup");
      if (row.partial) missing();
      break;
    case "seo_snapshot":
      if (row.affected) mark("metadata");
      if (!row.pages) missing();
      break;
    case "visitor_trends":
      if (!row.sessions && !row.previous) missing();
      else if (row.previous > 0 && row.sessions < row.previous * 0.8) mark("visits");
      break;
    case "menu_trends":
      if (!row.available || row.revenueVnd === null || row.previousVnd === null) missing();
      if (row.cancelled) mark("restaurant");
      detail = row.top;
      break;
    case "deposit_reconciliation":
      if (row.missing || row.duplicate || row.mismatch) mark("payment");
      if (!row.sample) missing();
      break;
    default:
      doctor.diagnose(name, row, metrics, issues, []);
  }
  if (row.limited || row.stale === true || (row.at && Date.parse(row.at) > now)) missing();
  return {
    metrics,
    issues: [...new Set(issues)],
    at: row.at || row.measuredAt || row.observedAt || null,
    ...(detail ? { detail } : {})
  };
}
function imported(slot, row, now) {
  const metrics = {},
    issues = [];
  let detail;
  if (!row) return { metrics, at: null, issues: ["coverage"], manual: true };
  const point = new Date(row.at),
    date = new Date(now);
  switch (slot) {
    case "costs": {
      const inputs = [row.aws, row.vps, row.r2, row.ai].filter(Number.isFinite);
      const same = point.toISOString().slice(0, 7) === date.toISOString().slice(0, 7);
      if (!same || !inputs.length) return { metrics, issues: ["coverage"], manual: true, at: row.at };
      const start = Date.UTC(point.getUTCFullYear(), point.getUTCMonth(), 1),
        end = Date.UTC(point.getUTCFullYear(), point.getUTCMonth() + 1, 1);
      const sum = inputs.reduce((a, b) => a + b, 0);
      const projected =
        point - start >= data.day ? Math.round(((sum * (end - start)) / (point - start)) * 100) / 100 : null;
      Object.assign(metrics, {
        spentUsd: Math.round(sum * 100) / 100,
        projectedUsd: projected,
        budgetUsd: row.budget,
        sources: inputs.length
      });
      if (inputs.length < 4 || projected === null || row.budget === null) issues.push("coverage");
      if (row.budget !== null && (sum > row.budget || projected > row.budget)) issues.push("costLimit");
      break;
    }
    case "packages": {
      const builds = [...row.builds].sort((a, b) => b.code - a.code);
      detail = builds.map(r => ({
        product: r.product,
        version: r.version,
        code: r.code,
        bytes: r.bytes,
        digest: r.digest,
        at: r.builtAt,
        match: r.expected === null ? null : r.expected === r.digest,
        latest: builds.find(b => b.product === r.product) === r
      }));
      metrics.packages = builds.length;
      metrics.unverified = detail.filter(r => r.match === null).length;
      metrics.different = detail.filter(r => r.match === false).length;
      if (metrics.different) issues.push("artifact");
      if (metrics.unverified) issues.push("coverage");
      break;
    }
    case "architecture":
      if (row.commit !== require("../../releaseIdentity").current().releaseSha) issues.push("sourceChanged");
      for (const k of ["modules", "duplicates", "unreferenced", "dependencies", "drift", "majorUpdates"])
        metrics[k] = row[k];
      if (row.drift || row.duplicates || row.unreferenced || row.majorUpdates) issues.push("architecture");
      if (row.majorUpdates === null) issues.push("coverage");
      break;
    case "migration":
      for (const k of [
        "requiredMb",
        "availableMb",
        "missingSettings",
        "changedSettings",
        "duplicateBytes",
        "latencyMs",
        "previousMs"
      ])
        metrics[k] = row[k];
      if (row.availableMb < row.requiredMb || row.missingSettings || row.changedSettings) issues.push("transfer");
      if (row.previousMs !== null && row.latencyMs > row.previousMs * 1.5) issues.push("latency");
      if (row.duplicateBytes) issues.push("cleanup");
      if (row.previousMs === null || row.latencyMs === null) issues.push("coverage");
      break;
    case "telemetry":
      Object.assign(metrics, { batteryPct: row.batteryPct, availableMb: row.availableMb, background: row.background });
      if (row.batteryPct <= 15 || !row.background || row.availableMb < 300) issues.push("phone");
      break;
    case "analytics":
      Object.assign(metrics, { sessions: row.sessions, previous: row.previous, conversions: row.conversions });
      if (row.previous > 0 && row.sessions < row.previous * 0.8) issues.push("visits");
      break;
    case "sentry":
      Object.assign(metrics, { issues: row.issues, errors: row.errors, slowRequests: row.slowRequests });
      if (row.errors || row.issues || row.slowRequests) issues.push("incidents");
      break;
    default:
      throw Error("source");
  }
  return { at: row.at, manual: true, issues, metrics, ...(detail ? { detail } : {}) };
}
function proceed(when, previous) {
  if (when === "always") return true;
  if (!previous || previous.skipped) return false;
  return when === "issue" ? previous.issues.length > 0 : previous.issues.length === 0 && previous.complete;
}
async function execute(user, config, guard, read = catalog.read) {
  if (!permitted(user, config)) throw new AppError(403, "errors.forbidden");
  const now = Date.now(),
    cache = new Map(),
    result = [];
  const slots = user.role === "admin" ? config.steps.map(s => extra[s.role]).filter(Boolean) : [];
  const check = async () => {
    guard.signal.throwIfAborted();
    await guard.check();
    guard.signal.throwIfAborted();
  };
  await check();
  await data.quota(user._id, units(config.steps, user.role === "admin"), now);
  const sources = slots.length ? await data.inputs(user._id, config.project, slots, now) : {};
  for (const step of config.steps) {
    const key = step.role;
    if (!proceed(step.when, result.at(-1))) {
      result.push({ role: key, skipped: true });
      continue;
    }
    const cards = [];
    for (const tool of roles[key]) {
      await check();
      if (!cache.has(tool)) {
        let row;
        try {
          row = await read(user, { owner: user._id, tool }, {}, () => now);
        } catch {
          row = null;
        }
        cache.set(tool, { tool, ...summarize(tool, row, now) });
      }
      cards.push(cache.get(tool));
    }
    const slot = extra[key];
    if (slot && user.role === "admin") cards.push({ tool: slot, ...imported(slot, sources[slot], now) });
    const issues = [...new Set(cards.flatMap(c => c.issues))];
    result.push({
      role: key,
      cards,
      issues,
      complete: !issues.includes("coverage") && !issues.includes("sourceChanged")
    });
  }
  await check();
  const issues = [...new Set(result.flatMap(r => r.issues || []))];
  // Only counts of participating specialists and finite finding codes enter prioritization.
  return { steps: result, metrics: { checks: cache.size, reviewCount: issues.length }, issues };
}
module.exports = {
  roles,
  extra,
  allowed,
  permitted,
  plan,
  steps,
  signed,
  units,
  suggest,
  execute,
  summarize,
  imported,
  proceed
};
