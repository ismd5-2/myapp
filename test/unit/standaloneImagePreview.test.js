"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const workflow = fs.readFileSync(
  path.resolve(__dirname, "../../.github/workflows/standalone-image-preview.yml"),
  "utf8"
);

test("Preview triggers only on push to the dedicated draft branch, never main", () => {
  assert.match(workflow, /^on:\n  push:\n    branches:\n      - ["']feat\/standalone-installer-core-dryrun["']/m);
  for (const trigger of ["workflow_dispatch", "workflow_run", "schedule", "pull_request", "pull_request_target"]) {
    assert.doesNotMatch(workflow, new RegExp(`^  ${trigger}:`, "m"));
  }
  assert.match(workflow, /^permissions:\n  contents: read\n  pull-requests: read\n/m);
  assert.doesNotMatch(
    workflow,
    /packages:\s*write|id-token:\s*write|attestations:\s*write|secrets\.|docker\/login-action|appleboy\/ssh-action/
  );
  assert.match(workflow, /push: false/);
  assert.match(workflow, /load: true/);
  assert.match(workflow, /provenance: false/);
});

test("Branch event fails closed unless PR 310 is still Draft at exact pushed SHA", () => {
  assert.match(workflow, /github\.event_name == 'push'/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/feat\/standalone-installer-core-dryrun'/);
  assert.match(workflow, /gh api "repos\/\$GITHUB_REPOSITORY\/pulls\/310"/);
  assert.match(workflow, /\.draft == true/);
  assert.match(workflow, /\.head\.sha == \$sha/);
  assert.match(workflow, /SOURCE_SHA: \$\{\{ github\.sha \}\}/);
  assert.match(workflow, /ref: \$\{\{ github\.sha \}\}/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /test "\$\(git rev-parse HEAD\)" = "\$SOURCE_SHA"/);
});

test("Preview Docker Buildx loads only to ephemeral runner and never publishes image or secrets", () => {
  assert.match(workflow, /BASE_IMAGE: docker\.io\/library\/node:22-alpine@sha256:[a-f0-9]{64}/);
  assert.match(workflow, /file: standalone-installer\/Dockerfile\.release/);
  assert.match(workflow, /RELEASE_SHA=\$\{\{ github\.sha \}\}/);
  assert.match(workflow, /no-cache: true/);
  assert.match(workflow, /platforms: linux\/amd64/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(workflow, /No registry login, image artifact, GitHub Release, SSH or production deploy/);
  assert.match(workflow, /tags: quangit-pr310-ci:\$\{\{ github.sha \}\}/);
  assert.match(workflow, /project=qit-pr310-runtime-ci/);
  assert.match(workflow, /QUANGIT_REAL_APP_MONGO_REDIS_LOCAL_READY_PASS/);
  assert.match(workflow, /assert c\['networks'\]\['frontend'\]==\{\}/);
  assert.doesNotMatch(workflow, /c\['networks'\]\['frontend'\]\['internal'\]\s*=/);
  assert.match(workflow, /bash standalone-installer\/ci_network_acceptance\.sh/);
  assert.doesNotMatch(workflow, /actions\/upload-artifact|docker\/login-action|packages:\s*write/);
});

test("Runtime acceptance tests Redis Pub/Sub and requires exact-SHA HTTP readiness", () => {
  assert.match(workflow, /node --test --test-concurrency=1 test\/unit\/standalone\*\.test\.js/);
  assert.match(workflow, /python3 -m unittest discover -s standalone-installer\/tests -p 'test_\*\.py'/);
  assert.match(workflow, /node \/app\/standalone-installer\/ci_redis_acceptance\.js/);
  assert.match(workflow, /if python3 standalone-installer\/runtime_probe\.py "\$app" --check; then/);
  assert.doesNotMatch(workflow, /if curl --fail/);
});

test("Hosted preview requires dependency audit and a separate synthetic restore drill", () => {
  assert.match(workflow, /npm audit --omit=dev --audit-level=moderate/);
  assert.match(workflow, /node --test \/app\/standalone-installer\/ci_dependency_acceptance\.js/);
  assert.match(
    workflow,
    /python3 standalone-installer\/ci_backup_acceptance\.py "\$RUNNER_TEMP\/qit-pr310-ci\/stage\/compose\.json"/
  );
  assert.ok(
    workflow.indexOf("QUANGIT_REAL_APP_MONGO_REDIS_LOCAL_READY_PASS") <
      workflow.indexOf("python3 standalone-installer/ci_backup_acceptance.py")
  );
});
