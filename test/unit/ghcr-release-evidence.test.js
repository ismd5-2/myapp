"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const workflow = fs.readFileSync(path.resolve(__dirname, "../../.github/workflows/ghcr-release-evidence.yml"), "utf8");

test("independent GHCR certificate only follows successful trusted completed build", () => {
  assert.match(workflow, /workflow_run:\s*\n\s+workflows: \["Portable Docker Build \(GHCR\)"\]/);
  assert.match(workflow, /types: \[completed\]/);
  assert.match(workflow, /github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(workflow, /github\.event\.workflow_run\.event == 'workflow_dispatch'/);
  assert.match(workflow, /github\.event\.workflow_run\.head_branch == 'main'/);
  assert.match(workflow, /head_repository\.full_name == 'ismd5\/myapp'/);
  assert.match(workflow, /permissions:\s*\n\s+contents: read\s*\n\s+actions: read/);
  assert.match(workflow, /runs-on: ubuntu-latest/);
});

test("consumer binds evidence to triggering run instead of latest matching SHA", () => {
  assert.match(workflow, /GHCR_GATE_EXPECTED_RUN_ID: \$\{\{ github\.event\.workflow_run\.id \}\}/);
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
  assert.doesNotMatch(workflow, /packages: write|contents: write|actions: write/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ github\.token \}\}/);
});
