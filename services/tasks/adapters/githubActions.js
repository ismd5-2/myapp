"use strict";
const ci = require("../../ciEconomy");
const SystemTask = require("../../../models/SystemTask");
const { createHash } = require("node:crypto");
const { safeText } = require("../redaction");
const { normalizeProgress } = require("../stateMachine");
const trackedStatuses = ["queued", "running", "waiting", "blocked", "retrying"];
const rerunConclusions = ["failure", "timed_out", "cancelled"];
const detailedWorkflows = new Set([
  "ci.yml",
  "full-ci.yml",
  "quangpro-lab-ci.yml",
  "portable-build-ghcr.yml",
  "ci-selected.yml"
]);
const failedConclusions = new Set(["failure", "timed_out", "startup_failure", "action_required", "stale"]);
const neutralConclusions = new Set(["skipped", "neutral"]);
const exactPageSize = 4;
const checkInterval = 120000;
const hasDetails = path => detailedWorkflows.has(path?.split("/").at(-1));
function identity(sourceId) {
  const [repo, id, attempt, extra] = String(sourceId || "").split(":");
  return /^[1-9]\d{0,15}$/.test(repo) &&
    Number.isSafeInteger(Number(repo)) &&
    /^[1-9]\d{0,14}$/.test(id || "") &&
    /^[1-9]\d{0,3}$/.test(attempt || "") &&
    extra === undefined
    ? { repositoryId: Number(repo), id: Number(id), attempt: Number(attempt) }
    : null;
}
function map(run) {
  if (!ci.validRun(run) || !Number.isSafeInteger(run.repositoryId) || run.repositoryId < 1)
    throw Error("ci_run_invalid");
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
    title:
      "GitHub Actions: " +
      run.path.split("/").at(-1) +
      (run.path === ".github/workflows/ci-selected.yml" && /^[a-f0-9]{24}$/.test(run.selectionId || "")
        ? " · " + run.selectionId
        : ""),
    source: "github",
    sourceNamespace: "github-actions",
    sourceId: String(run.repositoryId) + ":" + id,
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
    resource: { type: "github-workflow-run", id, scope: String(run.repositoryId) },
    metadata: {
      repositoryId: run.repositoryId,
      runId: run.id,
      runAttempt: run.attempt,
      workflow: run.path,
      sha: run.sha
    },
    capabilities: {
      cancel: run.controllable === true && trackedStatuses.includes(status),
      retry: run.controllable === true && terminal && rerunConclusions.includes(run.conclusion),
      resume: false,
      viewLogs: false
    }
  };
}
async function trackedPage({ cursor, excluded, limit, repositoryId }) {
  if (cursor && !identity(cursor)) throw Error("reconcile_cursor_invalid");
  if (cursor && identity(cursor).repositoryId !== repositoryId) cursor = "";
  const rows = await SystemTask.find({
    "metadata.repositoryId": repositoryId,
    sourceNamespace: "github-actions",
    kind: "github.workflow.run",
    archivedAt: null,
    deletedAt: null,
    erasedAt: null,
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
    .select("sourceId sourceVersion metadata.sha metadata.workflow githubRerunWatchUntil")
    .sort({ sourceId: 1 })
    .limit(limit)
    .maxTimeMS(3000)
    .lean();
  const items = [];
  for (const row of rows) {
    const watch = row.githubRerunWatchUntil && new Date(row.githubRerunWatchUntil).getTime() > Date.now();
    const prior = watch && identity(row.sourceId);
    const next = prior && prior.attempt < 9999 ? String(repositoryId) + ":" + prior.id + ":" + (prior.attempt + 1) : "";
    const item = await get(next || row.sourceId);
    if (item && item.status !== "unknown" && (!row.metadata?.sha || row.metadata.sha === item.metadata.sha)) {
      // During a rerun GitHub can briefly reuse the old attempt number with a
      // newer queued timestamp. Only exact, matching attempts may repair it.
      if (!next && item.isTerminal && item.sourceVersion < row.sourceVersion) {
        const current = identity(row.sourceId);
        if (
          !current ||
          current.attempt >= 9999 ||
          row.metadata?.sha !== item.metadata.sha ||
          row.metadata.workflow !== item.metadata.workflow
        )
          continue;
        const successor = await get(repositoryId + ":" + current.id + ":" + (current.attempt + 1));
        if (
          !successor ||
          successor.status === "unknown" ||
          successor.metadata.sha !== item.metadata.sha ||
          successor.metadata.workflow !== item.metadata.workflow
        )
          continue;
        item.sourceVersion = row.sourceVersion + 1;
        item.capabilities.retry = false;
        successor.rerunOf = row.sourceId;
        items.push(successor);
      }
      if (next) item.rerunOf = row.sourceId;
      item.checkJobs = hasDetails(item.metadata.workflow) && item.status !== "queued";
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
    ci.sourceKey(data);
    if (mode === "recent" && process.env.CI_ECONOMY_AUTO_SAMPLE === "true") {
      await ci.collectRecent(data).catch(() => {});
    }
    let progressBudget = mode === "active" ? 5 : 3;
    const recent = data.runs
      .filter(r => (mode === "recent" ? r.status === "completed" : r.status !== "completed"))
      .slice(0, Math.min(30, limit))
      .map(run => ({
        ...map(run),
        checkJobs: hasDetails(run.path) && run.status !== "queued" && progressBudget-- > 0
      }));
    if (mode === "recent") {
      await ci.assertCurrent(data);
      return { items: recent, nextCursor: null, done: true, available: true };
    }
    // The GitHub run list is a discovery window. An older active row can
    // only be closed by looking up the exact run and attempt recorded here.
    const page = await trackedPage({
      repositoryId: data.repositoryId,
      cursor,
      excluded: data.runs.map(run => String(data.repositoryId) + ":" + run.id + ":" + run.attempt),
      limit: Math.min(exactPageSize, limit)
    });
    await ci.assertCurrent(data);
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
        githubRerunSuperseded: { $ne: true },
        deletedAt: null,
        erasedAt: null,
        archivedAt: null,
        _trash: { $exists: false }
      },
      { $set: { githubRerunSuperseded: true, githubRerunWatchUntil: null } },
      { projection: { _id: 1 } }
    ).lean();
    if (previous) await require("../../systemTasks").notify({ taskId: previous._id, change: "progress" });
  }
  if (task.sourceVersion !== observation.sourceVersion || task.status !== observation.status) return;
  const native =
    observation.checkJobs && (!task.isTerminal || !task.metadata?.ciSnapshot)
      ? await jobProgress(task, { includeErrors: false }).catch(() => null)
      : null;
  const fingerprint = native?.jobs?.length && createHash("sha256").update(JSON.stringify(native.jobs)).digest("hex");
  const progressChanged = fingerprint && fingerprint !== task.metadata?.ciSnapshot;
  const sameCapabilities =
    Boolean(task.capabilities?.cancel) === observation.capabilities.cancel &&
    Boolean(task.capabilities?.retry) === observation.capabilities.retry;
  if (
    sameCapabilities &&
    !progressChanged &&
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
        lastSeenAt: now,
        ...(progressChanged && {
          progress: native.progress.percent,
          progressMode: native.progress.mode,
          progressCompleted: native.progress.completed,
          progressTotal: native.progress.total,
          progressUnit: native.unit,
          "metadata.ciSnapshot": fingerprint,
          "metadata.ciCurrentStep": native.currentStep,
          "metadata.ciEstimatedAt": native.estimatedAt,
          ...(native.startedAt && { startedAt: new Date(native.startedAt) })
        })
      }
    }
  );
  if (result.modifiedCount) await require("../../systemTasks").notify({ taskId: task._id, change: "progress" });
}
async function get(sourceId) {
  const run = identity(sourceId);
  const exact = run ? await ci.exactRun(run.id, run.attempt, undefined, run.repositoryId) : null;
  return exact ? map(exact) : null;
}
function stageStatus(row) {
  if (row.status === "in_progress") return "running";
  if (row.status !== "completed") return "queued";
  if (failedConclusions.has(row.conclusion)) return "failed";
  if (neutralConclusions.has(row.conclusion)) return "skipped";
  if (row.conclusion === "success" || row.conclusion === "cancelled") return row.conclusion;
  return "unknown";
}
function validDate(value) {
  return Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
}
function timeline(task, data, includeErrors, now = Date.now()) {
  const terminal = data.status === "completed" || task.isTerminal === true;
  const jobs = data.jobs.slice(0, 12).map(row => ({
    id: Number(row.id),
    name: safeText(row.name, 110),
    status: stageStatus(row),
    startedAt: validDate(row.startedAt),
    finishedAt: validDate(row.finishedAt),
    steps: (row.steps || []).slice(0, 32).map(step => ({
      number: step.number,
      name: safeText(step.name, 110),
      status: stageStatus(step),
      startedAt: validDate(step.startedAt),
      finishedAt: validDate(step.finishedAt)
    })),
    errors: includeErrors ? (row.errors || []).slice(0, 3).map(message => safeText(message, 1000)) : []
  }));
  const truncated = Boolean(data.truncated || data.detailsTruncated || data.jobs.some(job => job.stepsTruncated));
  const relevantJobs = jobs.filter(job => job.status !== "skipped");
  const useSteps = relevantJobs.length > 0 && relevantJobs.every(job => job.steps.length);
  const units = useSteps
    ? relevantJobs.flatMap(job => job.steps).filter(step => step.status !== "skipped")
    : relevantJobs;
  const completed = units.filter(unit => ["success", "failed"].includes(unit.status));
  const progress = normalizeProgress({ completed: completed.length, total: truncated ? null : units.length });
  const finishedSteps = relevantJobs
    .flatMap(job => job.steps)
    .filter(step => ["success", "failed"].includes(step.status));
  if (!useSteps && progress.percent !== null) {
    const partial = relevantJobs
      .filter(job => job.status === "running")
      .reduce((sum, job) => {
        const steps = job.steps.filter(step => step.status !== "skipped");
        return sum + (steps.length ? steps.filter(step => step.status === "success").length / steps.length : 0);
      }, 0);
    progress.percent = Math.round((10000 * (completed.length + partial)) / units.length) / 100;
  }
  // A final job can run cleanup after all visible steps finish, or GitHub can materialize more jobs.
  if (!terminal && progress.percent === 100) progress.percent = 99;
  const currentJob = jobs.find(job => job.status === "running") || jobs.find(job => job.status === "failed");
  const active = currentJob?.steps.find(step => step.status === currentJob.status);
  const currentStep = [currentJob?.name, active?.name].filter(Boolean).join(" · ");
  const startedAt =
    terminal || task.status === "running" || data.status === "in_progress"
      ? relevantJobs
          .filter(job => job.status !== "queued")
          .map(job => job.startedAt)
          .filter(Boolean)
          .sort()[0] || validDate(data.startedAt)
      : null;
  const ended = Math.max(
    ...[...completed, ...finishedSteps].map(unit => Date.parse(unit.finishedAt)).filter(Number.isFinite)
  );
  const started = Date.parse(startedAt);
  const projected = started + ((ended - started) * 100) / progress.percent;
  const estimatedAt =
    !terminal &&
    !truncated &&
    Math.max(completed.length, finishedSteps.length) >= 3 &&
    ended - started >= 30000 &&
    projected > now &&
    projected - now < 86400000
      ? new Date(projected).toISOString()
      : null;
  const repository = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(data.repository || "") ? data.repository : null;
  return {
    jobs,
    truncated,
    startedAt,
    currentStep,
    estimatedAt,
    progress,
    unit: useSteps ? "steps" : "jobs",
    repository
  };
}
async function jobProgress(task, { includeErrors = true } = {}) {
  const run = identity(task.sourceId);
  if (task.sourceNamespace !== "github-actions" || !run || task.metadata?.repositoryId !== run.repositoryId)
    return null;
  const data = await ci.jobs({ ...run, status: task.isTerminal ? "completed" : task.status });
  if (data.detailed) {
    if (!task.metadata?.sha || data.sha !== task.metadata.sha) throw Error("ci_jobs_sha_mismatch");
    return timeline(task, data, includeErrors);
  }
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
