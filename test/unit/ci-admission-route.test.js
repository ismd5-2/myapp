"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { selectBackend } = require("../../scripts/ci-admission-route.cjs");
const now = 1800000000;
const sha = "a".repeat(40);
const lease = {
  schema: 1,
  repository_id: 78102345,
  label: "ismd5-admission-isolated",
  pr: "7",
  sha,
  base_sha: "b".repeat(40),
  run_id: "123",
  attempt: "2",
  runner_id: 24,
  issued_at: now - 10,
  expires_at: now + 600
};
const env = {
  ISOLATED: "true",
  DR_READY: "true",
  EXPECTED_HEAD: sha,
  EXPECTED_BASE: "b".repeat(40),
  PR_NUMBER: "7",
  GITHUB_RUN_ID: "123",
  GITHUB_RUN_ATTEMPT: "2",
  ADMISSION_LEASE: JSON.stringify(lease)
};
test("only a current exact-run lease with DR and readiness can choose isolated admission", () => {
  assert.equal(selectBackend(env, now), "isolated");
  for (const patch of [
    { DR_READY: "false" },
    { ISOLATED: "false" },
    { ADMISSION_LEASE: "" },
    { ADMISSION_LEASE: "not-json" },
    { EXPECTED_HEAD: "b".repeat(40) },
    { PR_NUMBER: "8" },
    { GITHUB_RUN_ID: "124" },
    { GITHUB_RUN_ATTEMPT: "3" }
  ])
    assert.equal(selectBackend({ ...env, ...patch }, now), "hosted");
  for (const patch of [
    { schema: 2 },
    { repository_id: 1 },
    { label: "quangpro-ci" },
    { runner_id: 0 },
    { issued_at: now + 1 },
    { expires_at: now },
    { expires_at: now + 1801 },
    { attempt: 2 }
  ])
    assert.equal(selectBackend({ ...env, ADMISSION_LEASE: JSON.stringify({ ...lease, ...patch }) }, now), "hosted");
});
test("automatic CI routing cannot activate a retired Lab runner", () => {
  for (const file of ["ci.yml", "ui-ci.yml"]) {
    const s = fs.readFileSync(path.join(__dirname, "../../.github/workflows", file), "utf8");
    assert.match(s, /ISOLATED: "false"/);
    assert.match(s, /DR_READY: "false"/);
    assert.match(s, /ADMISSION_LEASE: ""/);
  }
  const full = fs.readFileSync(path.join(__dirname, "../../.github/workflows/full-ci.yml"), "utf8");
  assert.match(full, /options: \[hosted\]/);
  assert.doesNotMatch(full, /self-hosted/);
  const probe = fs.readFileSync(path.join(__dirname, "../../.github/workflows/admission-runner-probe.yml"), "utf8");
  assert.match(probe, /if: \$\{\{ false \}\}/);
});

test("actual isolated job must run on the reserved runner and exact attempt", () => {
  const { reservedJob } = require("../../scripts/ci-admission-job.cjs");
  const e = {
    GITHUB_RUN_ID: "123",
    GITHUB_RUN_ATTEMPT: "2",
    EXPECTED_RUNNER_ID: "24",
    RUNNER_NAME: "qit-admission-test"
  };
  const j = {
    id: 789,
    name: "Exact-head feature admission (isolated)",
    run_id: 123,
    run_attempt: 2,
    runner_id: 24,
    runner_name: "qit-admission-test",
    status: "in_progress",
    labels: ["ismd5-admission-isolated"]
  };
  assert.equal(reservedJob(e, [{ total_count: 1, jobs: [j] }]), true);
  for (const patch of [
    { runner_id: 25 },
    { run_attempt: 1 },
    { run_id: 124 },
    { runner_name: "other" },
    { status: "queued" },
    { labels: [] }
  ])
    assert.equal(reservedJob(e, [{ total_count: 1, jobs: [{ ...j, ...patch }] }]), false);
  assert.equal(reservedJob(e, [{ total_count: 2, jobs: [j] }]), false);
  assert.equal(reservedJob(e, [{ total_count: 2, jobs: [j, j] }]), false);
});

test("reservation planner rejects stale or ambiguous GitHub inventory", () => {
  const { spawnSync } = require("node:child_process");
  const result = spawnSync("python3", ["-B", path.join(__dirname, "../../scripts/ci-admission-reservation.test.py")], {
    encoding: "utf8",
    timeout: 20000
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
});
