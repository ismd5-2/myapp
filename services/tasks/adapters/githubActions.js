"use strict";
const ci = require("../../ciEconomy");
const SystemTask = require("../../../models/SystemTask");
const trackedStatuses = ["queued", "running", "waiting", "blocked", "retrying"];
const rerunConclusions = ["failure", "timed_out", "cancelled"];
const exactPageSize = 4;
const checkInterval = 120000;
function identity(sourceId) {
  const [repo, id, attempt, extra] = String(sourceId || "").split(":");
  return repo === String(ci.REPO_ID) &&
    /^[1-9]\d{0,14}$/.test(id || "") &&
    /^[1-9]\d{0,3}$/.test(attempt || "") &&
    extra === undefined
    ? { id: Number(id), attempt: Number(attempt) }
    : null;
}
function map(run) {
  if (!ci.validRun(run)) throw Error("ci_run_invalid");
  const terminal = run.status === "completed";
  const status = terminal
    ? {
        success: "success",
        failure: "failed",
        timed_out: "failed",
        cancelled: "cancelled",
        skipped: "skipped",
        neutral: "skipped",
        action_required: "failed",
        startup_failure: "failed",
        stale: "failed"
      }[run.conclusion] || "unknown"
    : {
        queued: "queued",
        requested: "queued",
        pending: "waiting",
        waiting: "waiting",
        in_progress: "running"
      }[run.status] || "unknown";
  const id = String(run.id) + ":" + run.attempt;
  return {
    kind: "github.workflow.run",
    title: "GitHub Actions: " + run.path.split("/").at(-1),
    source: "github",
    sourceNamespace: "github-actions",
    sourceId: String(ci.REPO_ID) + ":" + id,
    nativeStatus: terminal ? String(run.conclusion || "unknown") : run.status,
    status,
    isTerminal: terminal,
    sourceVersion: Date.parse(run.updatedAt) * 4 + (terminal ? 3 : status === "running" ? 2 : 1),
    occurredAt: run.updatedAt,
    queuedAt: run.createdAt,
    startedAt: run.startedAt || null,
    finishedAt: terminal ? run.updatedAt : null,
    stage: run.status,
    outcome: terminal ? String(run.conclusion || "unknown") : "",
    message: "",
    errorMessage: "",
    errorCode:
      status === "failed"
        ? run.conclusion === "timed_out"
          ? "github_workflow_timed_out"
          : "github_workflow_failed"
        : "",
    attempt: run.attempt,
    maxAttempts: run.attempt,
    engine: "github-actions",
    resource: { type: "github-workflow-run", id, scope: String(ci.REPO_ID) },
    metadata: { repositoryId: ci.REPO_ID, runId: run.id, runAttempt: run.attempt, workflow: run.path, sha: run.sha },
    capabilities: {
      cancel: run.controllable === true && trackedStatuses.includes(status),
      retry: run.controllable === true && terminal && rerunConclusions.includes(run.conclusion),
      resume: false,
      viewLogs: false
    }
  };
}
async function trackedPage({ cursor, excluded, limit }) {
  if (cursor && !identity(cursor)) throw Error("reconcile_cursor_invalid");
  const rows = await SystemTask.find({
    sourceNamespace: "github-actions",
    kind: "github.workflow.run",
    archivedAt: null,
    _trash: { $exists: false },
    ...(cursor && { sourceId: { $gt: cursor } }),
    $or: [
      {
        sourceId: { $nin: excluded },
        status: { $in: trackedStatuses },
        isTerminal: { $ne: true },
        $or: [{ lastSeenAt: null }, { lastSeenAt: { $lt: new Date(Date.now() - checkInterval) } }]
      },
      { githubRerunWatchUntil: { $gt: new Date() }, githubRerunSuperseded: { $ne: true } }
    ]
  })
    .select("sourceId metadata.sha githubRerunWatchUntil")
    .sort({ sourceId: 1 })
    .limit(limit)
    .maxTimeMS(3000)
    .lean();
  const items = [];
  for (const row of rows) {
    const watch = row.githubRerunWatchUntil && new Date(row.githubRerunWatchUntil).getTime() > Date.now();
    const prior = watch && identity(row.sourceId);
    const next = prior && prior.attempt < 9999 ? String(ci.REPO_ID) + ":" + prior.id + ":" + (prior.attempt + 1) : "";
    const item = await get(next || row.sourceId);
    if (item && item.status !== "unknown" && (!row.metadata?.sha || row.metadata.sha === item.metadata.sha)) {
      if (next) item.rerunOf = row.sourceId;
      items.push(item);
    }
  }
  return {
    items,
    nextCursor: rows.length === limit ? rows.at(-1).sourceId : null
  };
}
async function scan({ mode = "active", cursor = "", limit = 100 } = {}) {
  try {
    const data = await ci.runs();
    if (mode === "recent" && process.env.CI_ECONOMY_AUTO_SAMPLE === "true") {
      await ci.collectRecent(data).catch(() => {});
    }
    const recent = data.runs
      .filter(r => (mode === "recent" ? r.status === "completed" : r.status !== "completed"))
      .slice(0, Math.min(30, limit))
      .map(map);
    if (mode === "recent") return { items: recent, nextCursor: null, done: true, available: true };
    // The GitHub run list is a discovery window. An older active row can
    // only be closed by looking up the exact run and attempt recorded here.
    const page = await trackedPage({
      cursor,
      excluded: data.runs.map(run => String(ci.REPO_ID) + ":" + run.id + ":" + run.attempt),
      limit: Math.min(exactPageSize, limit)
    });
    return {
      items: cursor ? page.items : [...recent, ...page.items],
      nextCursor: page.nextCursor,
      done: !page.nextCursor,
      available: true
    };
  } catch {
    return { items: [], done: true, available: false, reason: "github_ci_metadata_unavailable" };
  }
}
async function afterApply(task, observation, assert) {
  if (observation.rerunOf) {
    assert();
    const previous = await SystemTask.findOneAndUpdate(
      {
        sourceNamespace: "github-actions",
        sourceId: observation.rerunOf,
        "metadata.sha": observation.metadata.sha,
        githubRerunWatchUntil: { $gt: new Date() }
      },
      { $set: { githubRerunSuperseded: true, githubRerunWatchUntil: null } },
      { projection: { _id: 1 } }
    ).lean();
    if (previous) await require("../../systemTasks").notify({ taskId: previous._id, change: "progress" });
  }
  if (task.sourceVersion !== observation.sourceVersion || task.status !== observation.status) return;
  const sameCapabilities =
    Boolean(task.capabilities?.cancel) === observation.capabilities.cancel &&
    Boolean(task.capabilities?.retry) === observation.capabilities.retry;
  if (
    sameCapabilities &&
    (task.isTerminal || (task.lastSeenAt && Date.now() - new Date(task.lastSeenAt).getTime() < checkInterval))
  )
    return;
  assert();
  const now = new Date();
  const result = await SystemTask.updateOne(
    {
      _id: task._id,
      sourceNamespace: "github-actions",
      sourceId: observation.sourceId,
      sourceVersion: observation.sourceVersion,
      status: observation.status,
      version: task.version ?? null,
      archivedAt: null,
      _trash: { $exists: false }
    },
    {
      $set: {
        capabilities: observation.capabilities,
        lastReconciledAt: now,
        lastSeenAt: now
      }
    }
  );
  if (result.modifiedCount) await require("../../systemTasks").notify({ taskId: task._id, change: "progress" });
}
async function get(sourceId) {
  const run = identity(sourceId);
  const exact = run ? await ci.exactRun(run.id, run.attempt) : null;
  return exact ? map(exact) : null;
}
async function jobProgress(task) {
  const run = identity(task.sourceId);
  if (task.sourceNamespace !== "github-actions" || !run) return null;
  const data = await ci.jobs({ ...run, status: task.isTerminal ? "completed" : task.status });
  return {
    seen: data.jobs.length,
    completed: data.jobs.filter(job => job?.status === "completed").length,
    running: data.jobs
      .flatMap((job, index) =>
        job?.status === "in_progress"
          ? [
              {
                job: index + 1,
                step: Number.isSafeInteger(job.activeStep) && job.activeStep > 0 ? job.activeStep : null
              }
            ]
          : []
      )
      .slice(0, 5),
    completeList: data.truncated === false && task.isTerminal === true
  };
}
module.exports = {
  id: "github-actions",
  kinds: ["github.workflow.run"],
  map,
  jobProgress,
  scan,
  get,
  identity,
  afterApply,
  available: () => require("../../systemUpdates").hostAgentEnabled()
};
