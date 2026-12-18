const test = require("node:test");
const assert = require("node:assert/strict");
const state = require("../../services/tasks/stateMachine");

test("UTC exposes exactly the 16 canonical statuses", () => {
  assert.equal(state.STATUSES.length, 16);
  assert.deepEqual(
    new Set(state.STATUSES),
    new Set([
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
    ])
  );
});

test("state machine accepts documented lifecycle edges and rejects terminal rewrites", () => {
  for (const [from, to] of [
    ["scheduled", "queued"],
    ["queued", "running"],
    ["queued", "success"],
    ["waiting", "cancelled"],
    ["running", "retrying"],
    ["running", "rolling_back"],
    ["rolling_back", "rolled_back"],
    ["unknown", "success"]
  ])
    assert.equal(state.assertTransition(from, to).changed, true);
  assert.throws(
    () => state.assertTransition("success", "failed"),
    error => error.code === "task_terminal_immutable"
  );
  assert.equal(
    state.assertTransition("success", "failed", { authoritativeCorrection: true, reason: "native verified" })
      .correction,
    true
  );
  assert.throws(
    () => state.assertTransition("blocked", "queued", { fromTerminal: true }),
    error => error.code === "task_terminal_immutable"
  );
  assert.throws(
    () => state.assertTransition("queued", "rolled_back"),
    error => error.code === "task_transition_invalid"
  );
});

test("native status mappings require result/conclusion instead of accepting generic completed", () => {
  assert.equal(state.mapCoreJob("completed"), "success");
  assert.equal(state.mapCoreJob("retry"), "retrying");
  assert.equal(state.mapCronRun("interrupted"), "interrupted");
  assert.equal(state.mapBackupHost("rejected"), "blocked");
  assert.equal(state.mapBackupHost("unknown-value"), "unknown");
  assert.equal(state.mapGitHubRun("completed", "failure"), "failed");
  assert.equal(state.mapGitHubRun("completed", "cancelled"), "cancelled");
  assert.equal(state.mapGitHubRun("completed", "neutral"), "success");
  assert.equal(state.mapGitHubRun("completed", "mystery"), "unknown");
  assert.equal(state.mapGitHubRun("in_progress", ""), "running");
});

test("a CoreJob can enter retry between consecutive observations of the queue", () => {
  const queued = state.mapCoreJob("queued");
  const retrying = state.mapCoreJob("retry");
  assert.equal(state.assertTransition(queued, retrying).changed, true);
  assert.equal(state.assertTransition(retrying, state.mapCoreJob("completed")).changed, true);
});

test("progress accepts reported percentages and only calculates ratios with a positive total", () => {
  assert.equal(state.normalizeProgress({ completed: 22 }).percent, null);
  assert.equal(state.normalizeProgress({ mode: "indeterminate", percent: 65 }).percent, null);
  assert.deepEqual(state.normalizeProgress({ percent: 100 }), {
    mode: "determinate",
    percent: 100,
    completed: null,
    total: null
  });
  assert.deepEqual(state.normalizeProgress({ completed: 2, total: 4 }), {
    mode: "determinate",
    percent: 50,
    completed: 2,
    total: 4
  });
  assert.equal(state.normalizeProgress({ completed: 99, total: 2 }).percent, 100);
  assert.equal(state.normalizeProgress({ completed: 0, total: 0 }).mode, "indeterminate");
});
