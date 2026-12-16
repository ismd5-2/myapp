"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const Snapshot = require("../models/AdminAssistantSnapshot");
const CoreJob = require("../models/CoreJob");
const Addon = require("../models/Addon");
const ProviderSmoke = require("../models/ProviderSmoke");
const SystemCiLive = require("../models/SystemCiLive");
const config = require("./config");
const health = require("./health");
const backup = require("./backup");
const sanitize = require("./adminAssistantSanitize");
const profiles = require("./adminAssistantProfiles");
const audit = require("./audit");
const AppError = require("./appError");
const docs = Object.freeze([
  {
    id: "assistant",
    file: "docs/ADMIN_AI_ASSISTANT_V2.md",
    tags: "tro ly ai assistant model endpoint key cong cu tools"
  },
  {
    id: "deployment",
    file: "DEPLOYMENT.md",
    tags: "cai dat trien khai deploy backup sao luu khoi phuc restore database"
  },
  {
    id: "recovery",
    file: "docs/RECOVERY_CENTER.md",
    tags: "backup restore recovery rollback sao luu khoi phuc quay lui hang doi rpo rto"
  },
  {
    id: "docker",
    file: "docs/DOCKER_ADMIN_OPERATIONS.md",
    tags: "docker container restart agent lich su tai nguyen su co 502 503"
  },
  { id: "cache", file: "docs/CORE_CACHE.md", tags: "redis cache bo nho dem ket noi reconnect" },
  { id: "tts", file: "docs/ADDON_EXTERNAL_API.md", tags: "tts giong noi speech audio am thanh api" },
  { id: "addons", file: "docs/ADDONS.md", tags: "addon tien ich loi errors install version" },
  { id: "vps", file: "docs/VPS_LIFECYCLE_AUTOMATION.md", tags: "vps node mat ket noi fleet server" },
  { id: "ci", file: "docs/CI_POLICY.md", tags: "ci github test kiem thu phat hanh release" },
  { id: "email", file: "docs/ADMIN_EMAIL_BATCHES.md", tags: "smtp email mail gui thu outbox" },
  { id: "database", file: "docs/DATABASE_HEALTH.md", tags: "mongo database du lieu ket noi" },
  { id: "jobs", file: "docs/ADMIN_AI_ASSISTANT.md", tags: "job queue hang doi worker cong viec tac vu" }
]);
const workflowTopics = Object.freeze(["slow", "redis", "email", "tts", "addons", "vps"]);
const normalize = value =>
  String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
const topicWords = {
  slow: /cham|slow|latency|ram|cpu|disk|dung luong/,
  redis: /redis|cache|bo nho dem/,
  email: /smtp|email|mail|gui thu/,
  tts: /tts|giong noi|speech|am thanh/,
  addons: /addon|tien ich/,
  vps: /vps|node|fleet|mat ket noi/
};
let knowledge;
async function index(root = path.resolve(__dirname, "..")) {
  if (knowledge && root === path.resolve(__dirname, "..")) return knowledge;
  const entries = [];
  for (const doc of docs) {
    try {
      const file = path.join(root, doc.file),
        stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 256000) continue;
      const content = await fs.readFile(file, "utf8");
      const sourceHash = crypto.createHash("sha256").update(content).digest("hex");
      let position = 0;
      for (const chunk of content.split(/\n\s*\n/)) {
        const start = content.indexOf(chunk, position);
        const currentLine = content.slice(0, start).split("\n").length;
        position = start + chunk.length;
        for (let offset = 0; offset < chunk.length; offset += 1400) {
          const text = chunk.slice(offset, offset + 1400);
          if (text.trim())
            entries.push({
              ...doc,
              text,
              line: currentLine + chunk.slice(0, offset).split("\n").length - 1,
              sourceHash,
              tokens: normalize(text)
                .split(/[^a-z0-9]+/)
                .filter(Boolean)
            });
        }
      }
    } catch {
      /* Missing optional runbooks are omitted, never invented. */
    }
  }
  if (root === path.resolve(__dirname, "..")) knowledge = entries;
  return entries;
}
async function search(query, root) {
  if (typeof query !== "string" || query.length > 4000) throw new AppError(400, "admin_ai.invalid_message");
  const words = [
    ...new Set(
      normalize(query)
        .split(/[^a-z0-9]+/)
        .filter(
          word =>
            word.length > 1 && !["cach", "the", "how", "toi", "cho", "and", "what", "can", "ban", "la"].includes(word)
        )
    )
  ].slice(0, 30);
  if (!words.length) return [];
  const entries = await index(root),
    avg = entries.reduce((sum, item) => sum + item.tokens.length, 0) / Math.max(1, entries.length);
  const frequency = new Map(words.map(word => [word, entries.filter(item => item.tokens.includes(word)).length]));
  return entries
    .map(item => {
      let score = 0;
      const tags = normalize(item.tags).split(" ");
      for (const word of words) {
        const tf = item.tokens.filter(token => token === word).length;
        const idf = Math.log(1 + (entries.length - frequency.get(word) + 0.5) / (frequency.get(word) + 0.5));
        if (tf) score += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * item.tokens.length) / Math.max(1, avg)));
        if (tags.includes(word)) score += 0.6;
      }
      return { item, score };
    })
    .filter(entry => entry.score > 0.8)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map(({ item, score }) => ({
      id: item.id,
      file: item.file,
      line: item.line,
      sourceHash: item.sourceHash,
      excerpt: sanitize.redact(item.text),
      score: Math.round(score * 100) / 100,
      releaseSha: health.live().release?.releaseSha
    }));
}
function analyze(evidence) {
  const findings = [];
  const add = (id, level, field, value, action = null) =>
    findings.push({
      id,
      level,
      field,
      value,
      action,
      titleKey: "admin_ai.finding_" + id,
      hintKey: "admin_ai.hint_" + id,
      collectedAt: evidence.collectedAt
    });
  if (evidence.readiness?.ready === false) add("readiness", "critical", "readiness.ready", false);
  else if (evidence.readiness?.ready !== true) add("readiness", "unknown", "readiness.ready", null);
  const metrics = [
    ["disk", "usedPercent", 80, 95],
    ["cpu", "usagePercent", 80, 95],
    ["memory", "usedPercent", 80, 95],
    ["memory", "swapUsedPercent", 50, 90]
  ];
  for (const [group, name, warning, critical] of metrics) {
    const value = evidence.diagnostics?.[group]?.[name],
      id = name === "swapUsedPercent" ? "swap" : group;
    if (typeof value !== "number" || !Number.isFinite(value))
      add(id, "unknown", "diagnostics." + group + "." + name, null);
    else if (value >= warning)
      add(id, value >= critical ? "critical" : "warning", "diagnostics." + group + "." + name, value);
  }
  if (typeof evidence.inodes?.usedPercent === "number" && evidence.inodes.usedPercent >= 80)
    add(
      "inodes",
      evidence.inodes.usedPercent >= 95 ? "critical" : "warning",
      "inodes.usedPercent",
      evidence.inodes.usedPercent
    );
  for (const name of ["mongodb", "smtp", "socket"]) {
    const value = evidence.diagnostics?.[name]?.status;
    if (value && value !== "up")
      add(
        name,
        value === "down" ? "critical" : value === "warning" ? "warning" : "unknown",
        "diagnostics." + name + ".status",
        value
      );
  }
  const redis = evidence.redis?.cache;
  if (redis?.enabled && redis.connected === false)
    add("redis", "warning", "redis.cache.connected", false, "cache_reconnect");
  const errors = evidence.logs?.filter(item => item.level === "error").length || 0;
  if (errors) add("errors", "warning", "logs", errors);
  if (!findings.length) add("observed_normal", "normal", "readiness.ready", true);
  const order = { critical: 0, warning: 1, unknown: 2, info: 3, normal: 4 };
  return findings.sort((a, b) => order[a.level] - order[b.level]);
}
function groupErrors(logs = []) {
  const groups = new Map();
  for (const item of logs) {
    const key = [
      item.level,
      item.method || "",
      String(item.path || "").split("?")[0],
      item.statusCode || "",
      String(item.message || "").replace(/\b[0-9a-f]{24,40}\b|\b\d{3,}\b/gi, "#")
    ].join("|");
    const group = groups.get(key) || {
      level: item.level,
      method: item.method,
      path: String(item.path || "").split("?")[0],
      statusCode: item.statusCode,
      message: item.message,
      count: 0,
      latestAt: item.time,
      requestIds: []
    };
    group.count++;
    if (item.requestId && !group.requestIds.includes(item.requestId))
      group.requestIds.push(String(item.requestId).slice(0, 80));
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 20);
}
function compare(before, after) {
  const paths = [
    "readiness.ready",
    "diagnostics.disk.usedPercent",
    "diagnostics.cpu.usagePercent",
    "diagnostics.memory.usedPercent",
    "diagnostics.memory.swapUsedPercent",
    "diagnostics.mongodb.status",
    "diagnostics.smtp.status",
    "diagnostics.socket.status",
    "redis.cache.connected",
    "live.release.releaseSha",
    "inodes.usedPercent"
  ];
  const get = (item, field) => field.split(".").reduce((value, key) => value?.[key], item) ?? null;
  return paths
    .map(field => ({ field, before: get(before, field), after: get(after, field) }))
    .filter(item => item.before !== item.after)
    .map(item => ({
      ...item,
      delta:
        typeof item.before === "number" && typeof item.after === "number"
          ? Math.round((item.after - item.before) * 10) / 10
          : null
    }));
}
function workflows(query = "") {
  const normalized = normalize(query);
  return workflowTopics
    .filter(topic => !query || topicWords[topic].test(normalized))
    .map(topic => ({
      topic,
      titleKey: "admin_ai.workflow_" + topic,
      steps: [1, 2, 3, 4].map(step => ({
        instructionKey: "admin_ai.workflow_" + topic + "_" + step,
        verification: "pending"
      }))
    }));
}
async function operations() {
  const results = await Promise.allSettled([
    backup.page({ limit: 1 }),
    CoreJob.find({ status: { $in: ["failed", "retry"] } })
      .select("name status attempts updatedAt finishedAt -_id")
      .sort({ updatedAt: -1 })
      .limit(10)
      .maxTimeMS(3000)
      .lean(),
    Addon.find({})
      .select("manifest.name manifest.version enabled health.status updatedAt")
      .limit(30)
      .maxTimeMS(3000)
      .lean(),
    ProviderSmoke.find({ releaseSha: health.live().release?.releaseSha })
      .select("provider status releaseSha completedAt -_id")
      .sort({ completedAt: -1 })
      .limit(15)
      .maxTimeMS(3000)
      .lean(),
    SystemCiLive.find({ sha: health.live().release?.releaseSha, expiresAt: { $gt: new Date() } })
      .select("runId attempt phase receivedAt -_id")
      .sort({ receivedAt: -1 })
      .limit(5)
      .maxTimeMS(3000)
      .lean()
  ]);
  const [backups, jobs, addons, providersEvidence, ci] = results.map(result =>
    result.status === "fulfilled" ? result.value : null
  );
  const last = backups?.items?.[0],
    verification = config.get("backup_last_verification", null);
  return sanitize.safe({
    collectedAt: new Date().toISOString(),
    backup: last
      ? {
          id: last.id,
          createdAt: last.createdAt,
          sizeBytes: last.sizeBytes,
          verification:
            verification?.id === last.id ? { checkedAt: verification.checkedAt, success: verification.success } : null
        }
      : null,
    jobs,
    addons: addons?.map(item => ({
      id: item._id,
      name: item.manifest?.name,
      version: item.manifest?.version,
      enabled: item.enabled,
      status: item.health?.status,
      observedAt: item.updatedAt
    })),
    providers: providersEvidence,
    ci: { progress: ci, basis: "signed_progress_only" },
    release: health.live().release,
    unavailable: results
      .map((result, i) => (result.status === "rejected" ? ["backup", "jobs", "addons", "providers", "ci"][i] : null))
      .filter(Boolean)
  });
}
async function capture(req, evidence) {
  sanitize.assertAdmin(req);
  await profiles.refreshSecrets();
  try {
    const stat = await fs.statfs(process.cwd());
    evidence.inodes = { usedPercent: stat.files ? Math.round((1 - stat.ffree / stat.files) * 1000) / 10 : null };
  } catch {
    evidence.inodes = { usedPercent: null };
  }
  evidence.operations = await operations();
  evidence = JSON.parse(profiles.mask(JSON.stringify(sanitize.safe(evidence))));
  const findings = analyze(evidence);
  const entry = await audit.record(req, {
    action: "admin_ai.inspection",
    resource: "admin-assistant",
    metadata: { releaseSha: health.live().release?.releaseSha }
  });
  if (!entry) throw new AppError(503, "admin_ai.audit_unavailable");
  const row = await Snapshot.create({ owner: req.user._id, evidence, findings });
  const old = await Snapshot.find({ owner: req.user._id })
    .select("_id")
    .sort({ createdAt: -1, _id: -1 })
    .skip(100)
    .limit(100)
    .lean();
  if (old.length) await Snapshot.deleteMany({ owner: req.user._id, _id: { $in: old.map(item => item._id) } });
  const result = row.toObject();
  delete result.owner;
  result.groups = groupErrors(result.evidence.logs);
  require("./realtime").emitLocalUser(String(req.user._id), "admin:assistant:inspections", {});
  return result;
}
async function history(req) {
  sanitize.assertAdmin(req);
  return Snapshot.find({ owner: req.user._id, expiresAt: { $gt: new Date() } })
    .select("createdAt evidence.live.release findings")
    .sort({ createdAt: -1 })
    .limit(30)
    .lean();
}
async function find(req, id) {
  sanitize.assertAdmin(req);
  if (!/^[0-9a-f]{24}$/.test(String(id))) throw new AppError(404, "errors.not_found");
  const row = await Snapshot.findOne({ _id: id, owner: req.user._id, expiresAt: { $gt: new Date() } })
    .select("-owner")
    .lean();
  if (!row) throw new AppError(404, "errors.not_found");
  await profiles.refreshSecrets();
  row.groups = groupErrors(row.evidence.logs);
  return JSON.parse(profiles.mask(JSON.stringify(row)));
}
async function query(req, text, evidence) {
  sanitize.assertAdmin(req);
  if (typeof text !== "string" || !text.trim() || text.length > 4000)
    throw new AppError(400, "admin_ai.invalid_message");
  const normalized = normalize(text);
  const links = [];
  if (/sao luu|backup|restore|khoi phuc/.test(normalized))
    links.push({ titleKey: "admin_ai.nav_backup", href: "/admin?tab=backups" });
  if (/cache|redis/.test(normalized))
    links.push({ titleKey: "admin_ai.nav_cache", href: "/admin?tab=core&coreTab=cache" });
  if (/job|queue|hang doi/.test(normalized))
    links.push({ titleKey: "admin_ai.nav_jobs", href: "/admin?tab=tasks&taskTab=queue" });
  if (/log|loi|error/.test(normalized)) links.push({ titleKey: "admin_ai.nav_logs", href: "/admin?tab=logs" });
  if (/smtp|email|mail|gui thu/.test(normalized))
    links.push({ titleKey: "admin_ai.nav_email", href: "/admin?tab=outbox" });
  if (/addon|tien ich|tts/.test(normalized)) links.push({ titleKey: "admin_ai.nav_addons", href: "/admin?tab=addons" });
  if (/vps|node|fleet/.test(normalized))
    links.push({ titleKey: "admin_ai.nav_vps", href: "/admin?tab=core&coreTab=vpsCapacity" });
  const documents = await search(text);
  const findings = analyze(evidence);
  const flows = workflows(text);
  const t = key => (req.t ? req.t("admin_ai." + key) : key);
  const content = [
    t("builtin_answer"),
    ...findings.map(item => t("finding_" + item.id) + (item.value === null ? "" : ": " + String(item.value))),
    ...documents.slice(0, 3).map(doc => doc.file + ":" + doc.line + "\n" + doc.excerpt.slice(0, 800)),
    ...flows.flatMap(flow => [
      req.t?.(flow.titleKey) || flow.topic,
      ...flow.steps.map(step => req.t?.(step.instructionKey) || step.instructionKey)
    ])
  ].join("\n\n");
  return {
    mode: "builtin",
    content: sanitize.redact(content),
    documents,
    findings,
    workflows: flows,
    links,
    evidenceAt: evidence.collectedAt,
    proposals: [],
    usage: null
  };
}
module.exports = {
  docs,
  index,
  search,
  normalize,
  analyze,
  groupErrors,
  compare,
  workflows,
  operations,
  capture,
  history,
  find,
  query
};
