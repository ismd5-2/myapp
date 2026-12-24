"use strict";
// New recipes require their own operations generation and fresh source grants.
// Only counts and finite diagnosis codes can reach a language model.
const recipes = {
  infrastructure: ["vps_health", "docker_health"],
  data: ["database_health", "database_index_health", "redis_health"],
  resilience: ["backup_recovery_readiness"],
  devops: ["github_ci_status", "deployment_status", "migration_status"],
  security: ["security_overview", "permission_review"],
  performance: ["api_performance", "cache_statistics"],
  cost: ["ai_budget"],
  doctor: [
    "system_health",
    "task_summary",
    "vps_health",
    "backup_recovery_readiness",
    "database_health",
    "security_overview",
    "api_performance"
  ]
};
const advanced = kind => Object.hasOwn(recipes, kind);
function diagnose(tool, r, metrics, issues, findings) {
  const mark = (issue, impact = "review", certainty = "measured") => {
    if (!issues.includes(issue)) issues.push(issue);
    findings.push({ tool, issue, impact, certainty, observedAt: r.at || r.checkedAt || r.observedAt || null });
  };
  const unknown = () => mark("coverage", "review", "incomplete");
  switch (tool) {
    case "vps_health":
    case "docker_health":
      metrics[tool === "vps_health" ? "nodeFailures" : "containerFailures"] = r.failed;
      if (r.failed) mark("capacity", "service");
      if (r.stale || r.staleNodes || r.limited || !r.total) unknown();
      break;
    case "database_health":
      metrics.databaseAvailable = r.stale ? null : r.connected;
      if (r.stale || r.connected === null) unknown();
      else if (r.status !== "healthy") mark("database", "service");
      break;
    case "database_index_health":
      metrics.indexConflicts = r.conflicts;
      if (r.stale || r.conflicts === null) unknown();
      else if (r.conflicts || r.missing || r.ttlDrift) mark("database");
      break;
    case "redis_health":
      metrics.cacheConnected = r.connected;
      if (r.stale || r.configured === null) unknown();
      else if (r.configured && !r.connected) mark("database");
      break;
    case "backup_recovery_readiness":
      metrics.localVerified = r.local.matchesLatest;
      metrics.remoteVerified = r.offsite.matchesLatest;
      metrics.rtoMeasured = ["met", "exceeded"].includes(r.serviceRto);
      if (r.ready === null) unknown();
      else if (!r.ready) mark("recovery", "recovery", metrics.rtoMeasured ? "measured" : "incomplete");
      break;
    case "github_ci_status":
    case "deployment_status": {
      const row = r.items[0];
      metrics[tool === "github_ci_status" ? "ciFailed" : "deployFailed"] =
        row && !row.stale ? ["failed", "interrupted", "timed_out"].includes(row.status) : null;
      if (!row || row.stale) unknown();
      else if (["failed", "interrupted", "timed_out"].includes(row.status)) mark("release", "release");
      break;
    }
    case "migration_status":
      metrics.migrationFailures = r.failed + r.interrupted;
      if (metrics.migrationFailures) mark("release", "release");
      break;
    case "security_overview":
      metrics.criticalIncidents = r.critical;
      metrics.quarantinePending = r.pending;
      if (r.critical || r.pending) mark("security", "service");
      if (r.limited) unknown();
      break;
    case "permission_review":
      metrics.temporaryExpiry = r.expiring;
      if (r.expiring) mark("grants");
      break;
    case "api_performance":
      metrics.apiFailures = r.failures;
      metrics.apiP95 = r.p95Ms;
      if (!r.samples || r.p95Ms === null || r.limited) unknown();
      if (r.failures) mark("latency", "service");
      break;
    case "cache_statistics":
      metrics.cacheHit = r.hitRate;
      if (r.stale || r.hitRate === null) unknown();
      break;
    case "ai_budget": {
      const priced = r.items.filter(i => i.estimatedUsd !== null);
      metrics.estimatedUsd = priced.length ? priced.reduce((sum, i) => sum + i.estimatedUsd, 0) : null;
      metrics.unpriced = r.items.reduce((sum, i) => sum + i.unpriced, 0);
      metrics.nearBudget = r.items.filter(
        i => (i.requestLimit && i.requests >= 0.8 * i.requestLimit) || (i.tokenLimit && i.tokens >= 0.8 * i.tokenLimit)
      ).length;
      if (metrics.nearBudget) mark("budget", "cost");
      if (metrics.unpriced) unknown();
      break;
    }
  }
}
module.exports = { recipes, advanced, diagnose };
