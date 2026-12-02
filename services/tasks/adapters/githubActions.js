"use strict";
const ci = require("../../ciEconomy");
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
    capabilities: { cancel: false, retry: false, resume: false, viewLogs: false }
  };
}
async function scan({ mode = "active", cursor = "", limit = 100 } = {}) {
  if (cursor) return { items: [], done: true, available: true };
  try {
    const data = await ci.runs();
    if (mode === "recent" && process.env.CI_ECONOMY_AUTO_SAMPLE === "true") {
      await ci.collectRecent(data).catch(() => {});
    }
    const items = data.runs
      .filter(r => (mode === "recent" ? r.status === "completed" : r.status !== "completed"))
      .slice(0, Math.min(30, limit))
      .map(map);
    return { items, nextCursor: null, done: true, available: true };
  } catch {
    return { items: [], done: true, available: false, reason: "github_ci_metadata_unavailable" };
  }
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
  available: () => require("../../systemUpdates").hostAgentEnabled()
};
