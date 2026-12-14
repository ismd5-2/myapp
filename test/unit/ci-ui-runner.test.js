"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { selectBackend } = require("../../scripts/ci-admission-route.cjs");
const { reservedJob } = require("../../scripts/ci-admission-job.cjs");
const { selectedTests } = require("../../scripts/ci-ui-tests.js");
const sha = "a".repeat(40),
  base = "b".repeat(40),
  now = 1800000000;
const lease = {
  schema: 1,
  repository_id: 78102345,
  label: "ismd5-ui-isolated",
  pr: "7",
  sha,
  base_sha: base,
  run_id: "123",
  attempt: "2",
  runner_id: 26,
  issued_at: now - 1,
  expires_at: now + 600
};
const env = {
  ISOLATED: "true",
  DR_READY: "true",
  EXPECTED_HEAD: sha,
  EXPECTED_BASE: base,
  PR_NUMBER: "7",
  GITHUB_RUN_ID: "123",
  GITHUB_RUN_ATTEMPT: "2",
  ADMISSION_LEASE: JSON.stringify(lease)
};
test("UI requires a role-specific exact lease; an Admission lease or missing DR sign-off cannot route it", () => {
  assert.equal(selectBackend(env, now, "ui"), "isolated");
  assert.equal(selectBackend(env, now, "admission"), "hosted");
  assert.equal(selectBackend(env, now, "unknown"), "hosted");
  for (const patch of [
    { DR_READY: "false" },
    { ADMISSION_LEASE: "" },
    { GITHUB_RUN_ATTEMPT: "3" },
    { EXPECTED_BASE: sha }
  ])
    assert.equal(selectBackend({ ...env, ...patch }, now, "ui"), "hosted");
  assert.equal(
    selectBackend(
      { ...env, ADMISSION_LEASE: JSON.stringify({ ...lease, label: "ismd5-admission-isolated" }) },
      now,
      "ui"
    ),
    "hosted"
  );
});
test("actual UI job matches reserved runner and role, not the Admission job", () => {
  const e = { GITHUB_RUN_ID: "123", GITHUB_RUN_ATTEMPT: "2", EXPECTED_RUNNER_ID: "26", RUNNER_NAME: "qit-ui-test" };
  const job = {
    id: 7,
    name: "UI isolated lab checks",
    run_id: 123,
    run_attempt: 2,
    runner_id: 26,
    runner_name: e.RUNNER_NAME,
    status: "in_progress",
    labels: ["ismd5-ui-isolated"]
  };
  assert.equal(reservedJob(e, [{ total_count: 1, jobs: [job] }], "ui"), true);
  assert.equal(reservedJob(e, [{ total_count: 1, jobs: [job] }]), false);
  assert.equal(reservedJob(e, [{ total_count: 1, jobs: [{ ...job, runner_id: 25 }] }], "ui"), false);
  assert.equal(
    reservedJob(e, [{ total_count: 1, jobs: [{ ...job, labels: ["ismd5-admission-isolated"] }] }], "ui"),
    false
  );
});
test("UI preserves hosted DB coverage and runs only seven distinct browser files in isolated mode", () => {
  const all = {
    UI5_MEDIA: "true",
    UI6_ADMIN: "true",
    UI7_USER_ADDON: "true",
    UI8_POLISH: "true",
    UI9_REGRESSION: "true"
  };
  const lab = selectedTests(all, "lab");
  assert.equal(lab.length, 7);
  assert.ok(lab.every(f => f.startsWith("test/browser/")));
  const before = new Set([...selectedTests(all, "standalone"), ...selectedTests(all, "replica")]);
  const after = new Set([
    ...lab,
    ...selectedTests({ ...all, UI_LAB_PASSED: "true" }, "standalone"),
    ...selectedTests({ ...all, UI_LAB_PASSED: "true" }, "replica")
  ]);
  assert.deepEqual([...after].sort(), [...before].sort());
  const workflow = fs.readFileSync(path.join(__dirname, "../../.github/workflows/ui-ci.yml"), "utf8");
  assert.match(workflow, /ISMD5_UI_RUNNER_LEASE/);
  assert.match(workflow, /npm ci --offline/);
  assert.match(workflow, /cat \/etc\/ismd5-ci-ui-lock.sha256/);
  assert.match(workflow, /Verify reserved UI runner identity/);
  assert.match(workflow, /test ! -S \/var\/run\/docker.sock/);
});
