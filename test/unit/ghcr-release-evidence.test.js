"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const workflow = fs.readFileSync(path.join(root, ".github/workflows/ghcr-release-evidence.yml"), "utf8");
const builder = fs.readFileSync(path.join(root, ".github/workflows/portable-build-ghcr.yml"), "utf8");

test("consumer only accepts trusted explicit exact-main dispatch", () => {
  assert.match(workflow, /workflow_dispatch:\s*\n\s+inputs:/);
  assert.match(workflow, /build_run_id:\s*\n\s+description:/);
  assert.doesNotMatch(workflow, /^  workflow_run:/m);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /inputs\.sha == github\.sha/);
  assert.match(workflow, /github\.actor == 'github-actions\[bot\]'/);
  assert.match(workflow, /permissions:\s*\n\s+contents: read\s*\n\s+actions: read/);
  assert.match(workflow, /runs-on: ubuntu-24\.04/);
});

test("hosted dispatcher only runs after successful authenticated build", () => {
  const dispatch = builder.split("\n  dispatch-independent-evidence:")[1];
  assert.ok(dispatch, "Missing independent postbuild dispatcher");
  assert.match(dispatch, /needs: \[verify-release, build, retain-evidence\]/);
  assert.match(dispatch, /needs\.build\.result == 'success'/);
  assert.match(dispatch, /inputs\.sha == github\.sha/);
  assert.match(dispatch, /runs-on: ubuntu-24\.04/);
  assert.match(dispatch, /actions: write/);
  assert.match(dispatch, /gh workflow run ghcr-release-evidence\.yml/);
  assert.match(dispatch, /-f sha="\$TARGET_SHA" -f build_run_id="\$GITHUB_RUN_ID"/);
  const privilegedBuilder = builder.split("\n  build:")[1].split("\n  retain-evidence:")[0];
  assert.doesNotMatch(privilegedBuilder, /actions: write/);
  assert.match(privilegedBuilder, /packages: write/);
});

test("consumer binds artifact to exact dispatcher-provided build ID", () => {
  assert.match(workflow, /GHCR_GATE_EXPECTED_RUN_ID: \$\{\{ inputs\.build_run_id \}\}/);
  assert.match(workflow, /GHCR_GATE_POLL_ATTEMPTS: "1"/);
  assert.match(workflow, /GHCR_GATE_POLL_INTERVAL_SEC: "0"/);
  assert.match(workflow, /bash scripts\/ci\/ghcr-release-gate\.sh/);
  assert.match(workflow, /\[\[ "\$APPROVED_BUILD_RUN_ID" == "\$EXPECTED_BUILD_RUN_ID" \]\]/);
  assert.match(workflow, /\[\[ "\$APPROVED" == true && "\$APPROVED_SHA" == "\$EXPECTED_SHA" \]\]/);
  assert.match(workflow, /quangit-ghcr-independent/);
});

test("consumer cannot build, deploy or access production secrets", () => {
  const executable = workflow
    .split("\n")
    .filter(line => !line.trimStart().startsWith("#"))
    .join("\n");
  assert.doesNotMatch(
    executable,
    /deploy\.yml|deploy\.sh|SERVER_SSH_KEY|(?:^|\n)\s*(?:docker\s+(?:pull|build|compose)\b|ssh\b)/im
  );
  const verifyJob = workflow.split("\n  verify-release-proof:")[1]?.split("\n  retain-evidence:")[0];
  assert.ok(verifyJob, "Independent verifier must remain isolated");
  assert.doesNotMatch(verifyJob, /packages: write|contents: write|actions: write/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ github\.token \}\}/);
});

test("production certificate dispatch waits for verified hosted consumer and has no production access", () => {
  const dispatcher = workflow.split("\n  dispatch-production-certificate:")[1];
  assert.ok(dispatcher, "Separate hosted post-verification dispatcher required");
  assert.match(dispatcher, /needs: \[verify-release-proof, retain-evidence\]/);
  assert.match(dispatcher, /needs\.verify-release-proof\.result == 'success'/);
  assert.match(dispatcher, /inputs\.sha == github\.sha/);
  assert.match(dispatcher, /runs-on: ubuntu-24\.04/);
  assert.match(dispatcher, /actions: write/);
  assert.match(dispatcher, /gh workflow run ghcr-production-certificate\.yml/);
  assert.doesNotMatch(dispatcher, /SERVER_SSH_KEY|appleboy\/ssh-action|docker (?:pull|build|compose)/);
});
