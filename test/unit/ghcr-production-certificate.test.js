"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const workflow = fs.readFileSync(path.join(root, ".github/workflows/ghcr-production-certificate.yml"), "utf8");
const deploy = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");

test("preactivation certificate stays read-only, exact-main and GitHub-hosted", () => {
  assert.match(workflow, /workflow_dispatch:\s*\n\s+inputs:/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /inputs\.sha == github\.sha/);
  assert.match(workflow, /permissions:\s*\n\s+contents: read\s*\n\s+actions: read/);
  assert.match(workflow, /runs-on: ubuntu-24\.04/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /ref: \$\{\{ inputs\.sha \}\}/);
  const verifier = workflow
    .split("\n  verify-independent-production-certificate:")[1]
    ?.split("\n  retain-evidence:")[0];
  assert.ok(verifier, "Missing isolated read-only certificate job");
  assert.doesNotMatch(verifier, /packages: write|actions: write|contents: write/);
  const executable = verifier
    .split("\n")
    .filter(line => !line.trimStart().startsWith("#"))
    .join("\n");
  assert.doesNotMatch(
    executable,
    /SERVER_SSH_KEY|SERVER_HOST|appleboy\/ssh-action|docker (?:pull|build|compose)|gh workflow run|deploy\.sh|quangit\.pro/i
  );
});

test("builder proof must pass before independent consumer accepts exact same digest and builder ID", () => {
  const builder = workflow.indexOf("id: builder");
  const independent = workflow.indexOf("id: independent");
  const certificate = workflow.indexOf("Export read-only preactivation evidence");
  assert.ok(builder >= 0 && independent > builder && certificate > independent);
  assert.match(workflow, /bash scripts\/ci\/ghcr-release-gate\.sh/);
  assert.match(workflow, /bash scripts\/ci\/ghcr-independent-production-gate\.sh/);
  assert.match(workflow, /GHCR_VERIFIED_DIGEST: \$\{\{ steps\.builder\.outputs\.digest \}\}/);
  assert.match(workflow, /GHCR_VERIFIED_BUILD_RUN_ID: \$\{\{ steps\.builder\.outputs\.build_run_id \}\}/);
  assert.match(workflow, /\[\[ "\$\{\{ steps\.builder\.outputs\.approved \}\}" == true \]\]/);
  assert.match(workflow, /production_activated:false/);
  assert.match(workflow, /private-release-evidence\.py publish --kind preactivation/);
});

test("existing production release workflow is NOT connected to registry candidate", () => {
  assert.doesNotMatch(
    deploy,
    /ghcr-production-certificate\.yml|bash scripts\/ci\/ghcr-independent-production-gate\.sh|GHCR_VERIFIED_DIGEST/
  );
  assert.match(deploy, /scripts\/ci-production-gate\.sh/);
  assert.match(deploy, /DEPLOY_SCRIPT=/);
});

test("CI-only evidence verifier does not trigger a production source rebuild", () => {
  const classifier = deploy.match(/grep -Ev '([^']+)' \|\| true/);
  assert.ok(classifier, "Expected cumulative production changed-file classification");
  const excluded = new RegExp(classifier[1]);
  assert.equal(excluded.test("scripts/ci/ghcr-independent-production-gate.sh"), true);
  assert.equal(excluded.test(".github/workflows/ghcr-production-certificate.yml"), true);
  assert.equal(excluded.test("test/unit/ghcr-production-certificate.test.js"), true);
  assert.equal(excluded.test("deploy.sh"), false);
  assert.equal(excluded.test("server.js"), false);
});

test("separate admission dispatcher has only Actions write, never SSH or production deploy", () => {
  const dispatcher = workflow.split("\n  dispatch-read-only-admission:")[1];
  assert.ok(dispatcher);
  assert.match(dispatcher, /needs: \[verify-independent-production-certificate, retain-evidence\]/);
  assert.match(dispatcher, /actions: write/);
  assert.match(dispatcher, /gh workflow run ghcr-production-admission\.yml/);
  assert.match(dispatcher, /-f certificate_run_id="\$CERTIFICATE_RUN_ID"/);
  assert.doesNotMatch(dispatcher, /SERVER_SSH_KEY|appleboy\/ssh-action|docker (?:pull|build|compose)|deploy\.sh/);
});
