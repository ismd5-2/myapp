"use strict";
// No execution adapter here. An accepted review is not proof of provider delivery.
// Native panels own fresh authentication, safety checks and execution receipts.
const { z } = require("zod");
const { ref, stale } = require("./metrics");
const id = z.string().regex(/^[a-f0-9]{24}$/),
  sha = z.string().regex(/^[a-f0-9]{40}$/),
  positive = z.number().int().positive().max(999999999999999);
const example = "0".repeat(16),
  run = { runId: positive, attempt: positive, sha },
  sample = { runId: 1, attempt: 1, sha: "0".repeat(40) };
const core = name => "/admin?tab=core&coreTab=" + name;
const actions = {};
function review(name, route, grants, fields, sample, inspect) {
  actions[name] = {
    route,
    grants,
    schema: z.strictObject(fields),
    sample,
    inspect,
    description:
      "Request owner review only for the fixed " +
      name.replaceAll("_", " ") +
      ". A reviewed ticket never executes a change. Use the authorized native panel."
  };
}
async function read(user, name, args = {}) {
  const { tools, allowed } = require("./observations");
  if (!allowed(user, name)) return null;
  const tool = tools[name];
  const result = await tool.read(user, tool.inputSchema.parse(args), Date.now());
  return result && tool.outputSchema.parse(result);
}
review(
  "cache_refresh_request",
  core("cache"),
  ["cache.read", "cache.write", "features.read"],
  { module: z.literal("features") },
  { module: "features" },
  async (u, p) => {
    const group = require("../cache").rebuildGroups(p.module)[0];
    return group?.reload ? { entries: group.entries, reload: true } : null;
  }
);
review(
  "webhook_retry_request",
  core("webhooks"),
  ["webhooks.read", "webhooks.write"],
  { deliveryId: id },
  { deliveryId: "0".repeat(24) },
  async (u, p) => {
    const row = await require("../../models/WebhookDelivery")
      .findOne({ _id: p.deliveryId, status: "failed", lastError: { $ne: "Webhook payload exceeds 8 KiB" } })
      .select("endpoint deliveryGeneration attempts updatedAt")
      .maxTimeMS(1200)
      .lean();
    if (!row) return null;
    const target = await require("../../models/WebhookEndpoint")
      .findOne({ _id: row.endpoint, enabled: true, _trash: { $exists: false } })
      .select("deliveryGeneration updatedAt")
      .lean();
    return target && (target.deliveryGeneration || 0) === (row.deliveryGeneration || 0)
      ? {
          attempts: row.attempts,
          revision: target.deliveryGeneration || 0,
          at: row.updatedAt.toISOString(),
          endpointAt: target.updatedAt.toISOString(),
          verifyDeduplication: true
        }
      : null;
  }
);
review(
  "job_action_request",
  "/admin?tab=tasks",
  ["tasks.read", "tasks.actions", "jobs.write", "storage.write"],
  { taskId: id, operation: z.enum(["cancel", "retry"]) },
  { taskId: "0".repeat(24), operation: "retry" },
  async (user, p) => {
    const row = await require("../tasks/readModel")
      .getVisibleTask({ user, id: p.taskId, includeActor: false })
      .catch(() => null);
    if (
      !row ||
      row.erasedAt ||
      row.kind !== "core.job" ||
      row.metadata?.nativeJobName !== "storage.copy" ||
      !require("../tasks/nativeActions").control(row, user)[p.operation]
    )
      return null;
    return { status: row.status, updatedAt: row.updatedAt.toISOString(), version: row.version || 0 };
  }
);
const backup = "/admin?tab=backups";
review(
  "backup_create_request",
  backup,
  ["backups.read", "backups.create", "system.read"],
  { store: z.literal("local") },
  { store: "local" },
  async () => {
    const r = require("../releaseIdentity").current();
    return sha.safeParse(r.releaseSha).success ? { sha: r.releaseSha } : null;
  }
);
for (const drill of [false, true]) {
  review(
    drill ? "recovery_drill_request" : "backup_check_request",
    backup,
    ["backups.read", "backups.verify"],
    { store: z.enum(["local", "offsite"]), point: ref, ...(drill ? { destination: z.literal("isolated") } : {}) },
    { store: "local", point: example, ...(drill ? { destination: "isolated" } : {}) },
    async (u, p) => {
      const preview = await read(u, "recovery_preview", { store: p.store });
      return preview?.latest === p.point && (!drill || preview.resources === true) ? preview : null;
    }
  );
}
review(
  "ssl_renewal_request",
  core("nginx"),
  ["nginx.read", "capacity.read", "nginx.config.write", "nginx.config.read"],
  { certificate: ref },
  { certificate: example },
  async (u, p) => {
    const r = await read(u, "ssl_certificates");
    const rows = r?.items.filter(i => i.ref === p.certificate && i.expiresAt);
    return rows?.length === 1 ? { expiresAt: rows[0].expiresAt, renewalActive: r.renewalActive } : null;
  }
);
review(
  "ci_retry_request",
  core("githubCenter"),
  ["updates.read", "updates.write"],
  { ...run, job: positive.max(20) },
  { ...sample, job: 1 },
  async (u, p) => {
    const data = await read(u, "github_ci_diagnostics", { runId: p.runId, attempt: p.attempt });
    const failure = data?.failures.find(r => r.job === p.job);
    return data?.bound && data.pullRequestCheck && data.sha === p.sha && failure
      ? { ...failure, repository: data.repository }
      : null;
  }
);
review(
  "container_restart_request",
  core("docker"),
  ["docker.read", "docker.operate", "loadbalancer.read"],
  { containerRef: ref },
  { containerRef: example },
  async (u, p) => {
    const r = await read(u, "docker_resource_usage");
    return r?.available && r.items.filter(i => i.ref === p.containerRef).length === 1
      ? { local: true, verifyHealth: true }
      : null;
  }
);
review(
  "maintenance_request",
  core("loadbalancer"),
  ["loadbalancer.read", "loadbalancer.write", "vps.inspect", "vps.configure"],
  { nodeRef: ref },
  { nodeRef: example },
  async (u, p) => {
    const r = await read(u, "vps_maintenance_preview", p);
    return r && !r.wouldDrainLast && !r.sourceStale ? r : null;
  }
);
review(
  "dns_change_request",
  core("cloudflare"),
  ["cloudflare.read", "cloudflare.dns.write"],
  {
    zoneRef: ref,
    recordRef: ref,
    version: ref,
    page: positive.max(100),
    ttl: z.union([1, 300, 600, 1800, 3600].map(n => z.literal(n)))
  },
  { zoneRef: example, recordRef: example, version: example, page: 1, ttl: 300 },
  async (u, p) => {
    const zones = await read(u, "cloudflare_zones");
    if (!zones?.items.some(i => i.ref === p.zoneRef && i.dnsEnabled)) return null;
    const r = await read(u, "dns_change_preview", p);
    return r?.state === "preview" ? r : null;
  }
);
review(
  "feature_change_request",
  core("features"),
  ["features.read", "features.write"],
  { flagRef: ref, revision: z.number().int().nonnegative(), enabled: z.boolean() },
  { flagRef: example, revision: 1, enabled: false },
  async (u, p) => {
    const r = await read(u, "feature_flag_status");
    const row = r?.items.find(i => i.ref === p.flagRef && i.revision === p.revision);
    return row && row.enabled !== p.enabled
      ? { current: row.enabled, proposed: p.enabled, rollout: row.rollout }
      : null;
  }
);
review(
  "release_request",
  "/admin?tab=updates",
  ["updates.read", "updates.write", "system.read", "migrations.read", "backups.read", "backups.verify"],
  { ...run, operation: z.enum(["rollback", "deployment"]) },
  { ...sample, operation: "rollback" },
  async (u, p) => {
    const data = await require("./evidence").production();
    if (
      !data ||
      data.runs.some(r => r.status !== "completed") ||
      stale(data.historyObservedAt * 1000, Date.now(), 45000)
    )
      return null;
    const record = data.runs.find(
      r =>
        r.repositoryId === data.repositoryId &&
        r.repository === data.repository &&
        r.runId === p.runId &&
        r.attempt === p.attempt &&
        r.sha === p.sha
    );
    if (!record) return null;
    const state = await read(u, "deployment_preflight");
    if (
      !state ||
      state.active !== false ||
      state.maintenance ||
      state.migrationBlock ||
      !state.recoveryReady ||
      !state.ready
    )
      return null;
    const check =
      p.operation === "rollback" ? await read(u, "rollback_preview", { runId: p.runId, attempt: p.attempt }) : null;
    if (p.operation === "rollback" && (check?.migration !== "compatible" || check.target !== p.sha)) return null;
    return {
      repository: data.repositoryId,
      baseline: check?.baseline || require("../releaseIdentity").current().releaseSha,
      needsPipelineVerification: true,
      restoresData: false
    };
  }
);
review(
  "task_reconciliation_request",
  "/admin?tab=tasks",
  ["updates.read", "tasks.read", "tasks.actions"],
  { taskId: id, runId: positive, attempt: positive },
  { taskId: "0".repeat(24), runId: 1, attempt: 1 },
  async (u, p) => {
    const result = await read(u, "task_reconciliation");
    if (
      !result ||
      result.taskId !== p.taskId ||
      result.runId !== p.runId ||
      result.attempt !== p.attempt ||
      result.source !== "jobs_finished"
    )
      return null;
    return {
      source: result.source,
      updatedAt: result.updatedAt,
      sha: result.sha,
      repository: result.repository,
      operation: "manual_review"
    };
  }
);
review(
  "support_triage_request",
  "/admin?tab=support",
  ["support.write"],
  { ticketId: id },
  { ticketId: "0".repeat(24) },
  async (u, p) => {
    const ticket = await require("../../models/SupportTicket")
      .findOne({ _id: p.ticketId, mergedInto: null, status: { $in: ["new", "working", "waiting"] } })
      .select("status priority updatedAt __v")
      .maxTimeMS(900)
      .lean();
    if (!ticket?.updatedAt) return null;
    return {
      status: ticket.status,
      priority: ticket.priority,
      version: ticket.__v || 0,
      updatedAt: ticket.updatedAt.toISOString(),
      operation: "manual_review"
    };
  }
);
module.exports = actions;
