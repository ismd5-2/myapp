"use strict";
const { isSourceExcluded } = require("../helpers/release-scope");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const script = path.resolve(__dirname, "../../scripts/ci/ghcr-cross-digest-rollback.sh");
const source = fs.readFileSync(script, "utf8");

test("Stage E2 script is valid Bash and rejects unsafe, identical or missing input", () => {
  const syntax = spawnSync("bash", ["-n", script], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
  for (const args of [
    [],
    ["--old-sha", "bad", "--old-digest", "bad", "--new-sha", "bad", "--new-digest", "bad"],
    [
      "--old-sha",
      "a".repeat(40),
      "--old-digest",
      "sha256:" + "b".repeat(64),
      "--new-sha",
      "a".repeat(40),
      "--new-digest",
      "sha256:" + "b".repeat(64)
    ]
  ]) {
    const result = spawnSync("bash", [script, ...args], { encoding: "utf8" });
    assert.notEqual(result.status, 0);
  }
  assert.match(source, /id -un.*ismd5-builder/);
  assert.match(source, /GITHUB_REF.*refs\/heads\/main/);
  assert.match(source, /GITHUB_SHA.*new_sha/);
  assert.match(source, /org\.opencontainers\.image\.revision/);
  assert.match(source, /org\.opencontainers\.image\.source/);
});

test("distinct-image lab keeps its network internal and retains real database only inside project", () => {
  assert.match(source, /mktemp -d \/tmp\/qit-ghcr-e2/);
  assert.match(source, /tmpfs: \["\/data\/db:/);
  assert.match(source, /internal: true/);
  assert.match(source, /docker compose -p "\$project"/);
  assert.match(source, /down --volumes --timeout 12/);
  assert.match(source, /VPS_FLEET_PRIMARY=false/);
  assert.match(source, /BACKUP_OFFSITE_ENABLED=false/);
  assert.match(source, /no-new-privileges:true/);
  assert.doesNotMatch(source, /SERVER_SSH_KEY|production\.env|www\/wwwroot|--privileged/);
  assert.doesNotMatch(
    source,
    /docker system prune|docker image prune|docker volume prune|docker compose build|docker buildx build/
  );
});

test("migration rejection precedes an older-image no-build restoration and validates state", () => {
  const markers = [
    "Different candidate digest READY",
    "99999999_e2_incompatible",
    "INCOMPATIBLE_SCHEMA_BLOCKED",
    "CURRENT_SCHEMA_VALIDATED",
    "Injected candidate did not fail readiness",
    "LAB_CHECKPOINT_RESTORED",
    "Previous image migration audit blocked",
    "STAGE_E2_CROSS_DIGEST_ROLLBACK_PASS"
  ];
  let previous = 0;
  for (const marker of markers) {
    const position = source.indexOf(marker);
    assert.ok(position > previous, "Missing or out-of-order: " + marker);
    previous = position;
  }
  assert.match(source, /--no-build --pull never/);
  assert.match(source, /check-migration-rollback\.js/);
  assert.match(source, /rollback.*sentinel|sentinel.*countDocuments/s);
  assert.match(source, /assert_image "\$old"/);
  assert.match(source, /assert_image "\$new"/);
  assert.match(source, /\/api\/system\/ready/);
});

test("Stage E2 is required before release evidence and cannot rebuild production", () => {
  const root = path.resolve(__dirname, "../..");
  const workflow = fs.readFileSync(path.join(root, ".github/workflows/portable-build-ghcr.yml"), "utf8");
  const gate = fs.readFileSync(path.join(root, "scripts/ci/ghcr-release-gate.sh"), "utf8");
  const stageD = workflow.indexOf("Certify ephemeral GHCR private pull and no-build overlay");
  const stageE2 = workflow.indexOf("Certify migration-safe cross-digest GHCR rollback");
  const artifact = workflow.indexOf("Export verified GHCR release manifest");
  assert.ok(stageE2 > stageD && artifact > stageE2);
  assert.match(workflow, /bash scripts\/ci\/ghcr-cross-digest-rollback\.sh/);
  assert.match(workflow, /source scripts\/ci\/ghcr-rollback-source\.sh/);
  assert.match(
    fs.readFileSync(path.join(root, "scripts/ci/ghcr-rollback-source.sh"), "utf8"),
    /sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660/
  );
  assert.match(gate, /Certify migration-safe cross-digest GHCR rollback/);
  assert.equal(isSourceExcluded("scripts/ci/ghcr-cross-digest-rollback.sh"), true);
  assert.equal(isSourceExcluded("app.js"), false);
  assert.equal(isSourceExcluded("docker-compose.yml"), false);
});

test("cross-digest recovery checks a quiesced checkpoint before allowing old schema", () => {
  const root = path.resolve(__dirname, "../..");
  for (const name of [
    "ghcr-cross-digest-rollback.sh",
    "ghcr-app-worker-rollback-lab.sh",
    "ghcr-source-to-digest-cutover-lab.sh"
  ]) {
    const text = fs.readFileSync(path.join(root, "scripts/ci", name), "utf8");
    assert.match(text, /dc stop app(?: vps-manager)? >/);
    assert.match(text, /mongodump --quiet --db ghcr_(?:e2|wm|src) --archive --gzip/);
    assert.match(text, /sha256sum --check --status/);
    assert.match(text, /NEW_MIGRATIONS_BLOCK_CODE_ONLY_ROLLBACK/);
    assert.match(text, /migrationCompatibility.*evaluate/);
    const restored = text.indexOf("LAB_CHECKPOINT_RESTORED"),
      audit = text.indexOf("Previous image migration audit blocked");
    assert.ok(restored > text.indexOf("CURRENT_SCHEMA_VALIDATED") && audit > restored);
    assert.match(text, /mongorestore --quiet --archive --gzip --nsInclude 'ghcr_(?:e2|wm|src)\.\*'/);
  }
});
