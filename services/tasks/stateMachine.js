"use strict";

const STATUSES = Object.freeze([
  "scheduled",
  "queued",
  "running",
  "waiting",
  "blocked",
  "retrying",
  "rolling_back",
  "success",
  "partial_success",
  "rolled_back",
  "failed",
  "timed_out",
  "interrupted",
  "cancelled",
  "unknown",
  "skipped"
]);
const TERMINAL = new Set(["success", "partial_success", "rolled_back", "failed", "cancelled", "skipped"]);
const OBSERVED_FINAL_STATES = ["success", "partial_success", "failed", "cancelled", "skipped"];
const TRANSITIONS = Object.freeze({
  // Reconciliation may observe a short-lived native task only after it has finished.
  scheduled: new Set(["queued", "blocked", ...OBSERVED_FINAL_STATES, "unknown"]),
  // Polling can miss a short running attempt and observe its scheduled retry.
  queued: new Set(["running", "retrying", "waiting", "blocked", "unknown", ...OBSERVED_FINAL_STATES]),
  running: new Set([
    "success",
    "partial_success",
    "failed",
    "retrying",
    "waiting",
    "blocked",
    "rolling_back",
    "interrupted",
    "unknown",
    "timed_out",
    "cancelled",
    "skipped",
    "rolled_back"
  ]),
  waiting: new Set(["queued", "running", "blocked", "unknown", ...OBSERVED_FINAL_STATES]),
  blocked: new Set(["queued", "running", "unknown", ...OBSERVED_FINAL_STATES]),
  retrying: new Set(["queued", "running", "unknown", ...OBSERVED_FINAL_STATES]),
  rolling_back: new Set(["rolled_back", "failed", "unknown", "interrupted"]),
  unknown: new Set([
    "scheduled",
    "queued",
    "running",
    "waiting",
    "blocked",
    "retrying",
    "rolling_back",
    "success",
    "partial_success",
    "rolled_back",
    "failed",
    "timed_out",
    "interrupted",
    "cancelled",
    "skipped"
  ]),
  interrupted: new Set([
    "queued",
    "running",
    "waiting",
    "blocked",
    "retrying",
    "rolling_back",
    "unknown",
    "success",
    "partial_success",
    "rolled_back",
    "failed",
    "timed_out",
    "cancelled"
  ]),
  timed_out: new Set(["running", "waiting", "unknown", "interrupted", "success", "failed", "rolled_back"]),
  success: new Set(),
  partial_success: new Set(),
  rolled_back: new Set(),
  failed: new Set(),
  cancelled: new Set(),
  skipped: new Set()
});

function isStatus(status) {
  return STATUSES.includes(status);
}
function isTerminal(status, override = undefined) {
  if (TERMINAL.has(status)) return true;
  if (typeof override === "boolean") return override;
  return false;
}
function assertTransition(
  from,
  to,
  { authoritativeCorrection = false, reason = "", fromTerminal = undefined, observedBackup = false } = {}
) {
  if (!isStatus(from) || !isStatus(to))
    throw Object.assign(new Error("task_status_invalid"), { code: "task_status_invalid" });
  if (from === to) return { changed: false, correction: false };
  const terminal = isTerminal(from, fromTerminal);
  if (terminal && !(authoritativeCorrection && reason))
    throw Object.assign(new Error("task_terminal_immutable"), { code: "task_terminal_immutable" });
  if (terminal && authoritativeCorrection) return { changed: true, correction: true };
  // The host journal may move through restore/rollback between observations.
  if (observedBackup && ["queued", "blocked", "running"].includes(from) && ["rolling_back", "rolled_back"].includes(to))
    return { changed: true, correction: false };
  if (observedBackup && from === "rolling_back" && to === "blocked") return { changed: true, correction: false };
  if (!TRANSITIONS[from]?.has(to))
    throw Object.assign(new Error("task_transition_invalid"), { code: "task_transition_invalid", from, to });
  return { changed: true, correction: false };
}

function mapCoreJob(status) {
  return (
    {
      queued: "queued",
      running: "running",
      retry: "retrying",
      completed: "success",
      failed: "failed",
      cancelled: "cancelled"
    }[status] || "unknown"
  );
}
function mapCronRun(status) {
  return { running: "running", success: "success", failed: "failed", interrupted: "interrupted" }[status] || "unknown";
}
function mapBackupHost(status) {
  return (
    { queued: "queued", running: "running", rejected: "blocked", success: "success", rolled_back: "rolled_back" }[
      status
    ] || "unknown"
  );
}
function mapGitHubRun(status, conclusion) {
  if (["queued", "requested", "waiting", "pending"].includes(status)) return "queued";
  if (status === "in_progress") return "running";
  if (status !== "completed") return "unknown";
  return (
    {
      success: "success",
      failure: "failed",
      timed_out: "timed_out",
      cancelled: "cancelled",
      action_required: "blocked",
      stale: "cancelled",
      skipped: "skipped",
      neutral: "success"
    }[conclusion] || "unknown"
  );
}

function normalizeProgress({ completed, total, percent, mode } = {}) {
  const numeric = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
  const totalValid = numeric(total) && Number(total) > 0;
  const safeTotal = numeric(total) && Number(total) >= 0 ? Math.min(Number.MAX_SAFE_INTEGER, Number(total)) : null;
  const safeCompleted = numeric(completed) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number(completed))) : null;
  // An explicit percentage already has a scale. Never treat a counter without a total as a percentage.
  if (mode !== "indeterminate" && total == null && completed == null && Number.isFinite(percent)) {
    return { mode: "determinate", percent: Math.max(0, Math.min(100, percent)), completed: null, total: null };
  }
  if (mode === "indeterminate" || !totalValid) {
    return { mode: "indeterminate", percent: null, completed: safeCompleted, total: safeTotal };
  }
  const denominator = safeTotal;
  if (numeric(completed)) {
    const boundedCompleted = Math.max(0, Math.min(denominator, Number(completed)));
    return {
      mode: "determinate",
      percent: Math.round((boundedCompleted / denominator) * 10000) / 100,
      completed: boundedCompleted,
      total: denominator
    };
  }
  if (numeric(percent)) {
    const value = Math.max(0, Math.min(100, Number(percent)));
    return { mode: "determinate", percent: value, completed: null, total: denominator };
  }
  return { mode: "indeterminate", percent: null, completed: null, total: denominator };
}

module.exports = {
  STATUSES,
  TERMINAL: [...TERMINAL],
  TRANSITIONS,
  isStatus,
  isTerminal,
  assertTransition,
  mapCoreJob,
  mapCronRun,
  mapBackupHost,
  mapGitHubRun,
  normalizeProgress
};
