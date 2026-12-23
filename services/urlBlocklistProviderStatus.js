const automation = require("./urlBlocklistAutomation");
const edge = require("./urlBlocklistEdge");

function publicDelivery(row, revision, { nginxVerification, zoneId } = {}) {
  if (!row) return null;
  let state = row.state === "configured" && row.verified !== revision ? "pending" : row.state;
  let error = row.error || "";
  if (nginxVerification?.state === "drift") {
    state = "drift";
    error = "nginx_live_drift";
  } else if (state === "configured" && nginxVerification?.state === "unavailable") {
    state = "awaiting_verification";
    error = "nginx_live_unavailable";
  } else if (row.layer === "cloudflare" && state === "configured") {
    if (zoneId && row.target !== zoneId) {
      state = "drift";
      error = "zone_changed";
    } else if (edge.readbackStale(row.checkedAt)) {
      state = "awaiting_verification";
      error = "edge_readback_stale";
    }
  }
  const configured = state === "configured" && !row.pending;
  const knownEmpty =
    row.layer === "nginx"
      ? row.observed?.hasRules === false
      : Array.isArray(row.observed?.rules) && row.observed.rules.length === 0;
  return {
    host: row.site,
    target: row.target,
    desired: revision,
    verified: row.verified,
    checkedAt: row.checkedAt,
    retryAt: row.retryAt,
    taskId: row.taskId,
    state,
    error,
    ...(nginxVerification ? { nginxVerification } : {}),
    pending: Boolean(row.pending),
    configEmpty: configured && knownEmpty,
    previousActive: row.verified !== revision && Boolean(row.observed?.hasRules || row.observed?.rules?.length)
  };
}

function observedProviders(host, revision, deliveries, intents = [], tasks = [], nginxEvidence = new Map()) {
  const status = edge.status(host);
  const matching = deliveries.filter(row => row.site === host);
  const desired = intents.filter(intent => intent.host === host);
  const revisionFor = row =>
    desired.find(item => item.layer === row.layer && item.target === row.target)?.revision ?? revision;
  const cloud = matching.find(row => row.layer === "cloudflare");
  const cloudIntent = desired.find(item => item.layer === "cloudflare");
  if (cloud)
    status.cloudflare = {
      ...status.cloudflare,
      ...publicDelivery(cloud, revisionFor(cloud), { zoneId: status.cloudflare.zone }),
      zone: cloud.target
    };
  else if (cloudIntent)
    status.cloudflare = { ...status.cloudflare, state: "pending", error: "", desired: cloudIntent.revision };
  status.nginx.nodes = matching
    .filter(row => row.layer === "nginx")
    .map(row => publicDelivery(row, revisionFor(row), { nginxVerification: nginxEvidence.get(row._id) }));
  for (const intent of desired.filter(item => item.layer === "nginx")) {
    if (!status.nginx.nodes.some(row => row.target === intent.target))
      status.nginx.nodes.push({ state: "pending", target: intent.target, desired: intent.revision });
  }
  for (const intent of desired) {
    const job = tasks.find(item => item.dedupeKey === automation.jobKey(intent));
    const item =
      intent.layer === "cloudflare"
        ? status.cloudflare
        : status.nginx.nodes.find(node => node.target === intent.target);
    if (!job || !item || item.verified === intent.revision) continue;
    item.job = { status: job.status, attempts: job.attempts, maxAttempts: job.maxAttempts, leaseUntil: job.leaseUntil };
    if (["failed", "cancelled"].includes(job.status) && item.state === "pending") item.state = "failed";
    if (job.status === "retry" && !item.retryAt) item.retryAt = job.runAt;
    if (!item.error && typeof job.lastError === "string" && job.lastError.startsWith("url_blocklist."))
      item.error = job.lastError.slice("url_blocklist.".length);
  }
  return status;
}

module.exports = { publicDelivery, observedProviders };
