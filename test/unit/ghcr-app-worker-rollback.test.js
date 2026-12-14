"use strict";
const { isSourceExcluded } = require("../helpers/release-scope");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const script = path.join(root, "scripts/ci/ghcr-app-worker-rollback-lab.sh");
const source = fs.readFileSync(script, "utf8");
const sha = "a".repeat(40);
const digest = "sha256:" + "b".repeat(64);

test("worker rollback lab accepts only distinct canonical immutable revisions", () => {
  assert.equal(spawnSync("bash", ["-n", script]).status, 0);
  for (const args of [
    [],
    ["--old-sha", "invalid", "--old-digest", digest, "--new-sha", sha, "--new-digest", digest],
    ["--old-sha", sha, "--old-digest", digest, "--new-sha", sha, "--new-digest", digest]
  ]) {
    const outcome = spawnSync("bash", [script, ...args], { encoding: "utf8" });
    assert.notEqual(outcome.status, 0, JSON.stringify(args));
  }
  assert.match(source, /ismd5-builder required/);
  assert.match(source, /org\.opencontainers\.image\.revision/);
  assert.match(source, /org\.opencontainers\.image\.source/);
});

test("lab isolates App and VPS Manager from production and limits cleanup", () => {
  assert.match(source, /mktemp -d \/tmp\/qit-ghcr-wm/);
  assert.match(source, /tmpfs: \["\/data\/db:/);
  assert.match(source, /internal: true/);
  assert.match(source, /vps-manager:\s*\n\s+image: \$old/);
  assert.match(source, /command: \["node","scripts\/vps-fleet-worker\.js"\]/);
  assert.match(source, /scripts\/vps-worker-health\.js/);
  assert.match(source, /VPS_FLEET_PRIMARY=false/);
  assert.match(source, /BACKUP_OFFSITE_ENABLED=false/);
  assert.match(source, /no-new-privileges:true/);
  assert.match(source, /down --volumes --timeout 12/);
  assert.doesNotMatch(source, /SERVER_SSH_KEY|production\.env|\/www\/wwwroot|--privileged/);
  assert.doesNotMatch(
    source,
    /docker system prune|docker image prune|docker volume prune|docker compose build|docker buildx build/
  );
});

test("both services must use the same immutable digest before and after a compatible rollback", () => {
  const markers = [
    "Previous App and VPS Manager immutable image READY",
    "Different candidate App and VPS Manager digest READY",
    "INCOMPATIBLE_SCHEMA_BLOCKED",
    "Injected failed VPS Manager unexpectedly healthy",
    "Previous image migration audit blocked",
    "STAGE_E3B2_APP_MANAGER_CROSS_DIGEST_ROLLBACK_PASS"
  ];
  let start = -1;
  for (const marker of markers) {
    const i = source.indexOf(marker);
    assert.ok(i > start, "Missing or out-of-order marker " + marker);
    start = i;
  }
  assert.match(source, /\["app","vps-manager"\]\.every/);
  assert.match(source, /for svc in app vps-manager/);
  assert.match(source, /if ready && worker_ready; then healthy=true/);
  assert.match(source, /--no-build --pull never/);
  assert.match(source, /check-migration-rollback\.js/);
  assert.match(source, /sentinel\.countDocuments/);
});

test("actual Compose plans contain no builds, published ports or external networks", t => {
  if (spawnSync("docker", ["compose", "version"], { encoding: "utf8" }).status !== 0) {
    t.skip("Docker Compose is unavailable");
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-ghcr-wm-plan-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const match = source.match(/cat > "\$compose" <<EOF\n([\s\S]*?)\nEOF/);
  assert.ok(match, "Isolated Compose here-doc not found");
  const old = "ghcr.io/example-dev/widget@" + digest;
  const newer = "ghcr.io/example-dev/widget@sha256:" + "c".repeat(64);
  fs.writeFileSync(path.join(dir, "compose.yml"), match[1].replaceAll("$old", old));
  fs.writeFileSync(
    path.join(dir, "new.yml"),
    [
      "services:",
      "  app:",
      "    image: " + newer,
      "    pull_policy: never",
      "  vps-manager:",
      "    image: " + newer,
      "    pull_policy: never",
      ""
    ].join("\n")
  );
  fs.writeFileSync(path.join(dir, "lab.env"), "JWT_SECRET=ci-test-only\n");
  fs.writeFileSync(path.join(dir, "mongo-init.js"), "// disposable test only\n");
  for (const variant of ["old", "new"]) {
    const files = [path.join(dir, "compose.yml")];
    if (variant === "new") files.push(path.join(dir, "new.yml"));
    const run = spawnSync(
      "docker",
      ["compose", "-f", files[0], ...(files.length > 1 ? ["-f", files[1]] : []), "config", "--format", "json"],
      { encoding: "utf8", maxBuffer: 2 * 1024 * 1024 }
    );
    assert.equal(run.status, 0, run.stderr);
    const plan = JSON.parse(run.stdout);
    const expected = variant === "old" ? old : newer;
    for (const svc of ["app", "vps-manager"]) {
      assert.equal(plan.services[svc].image, expected);
      assert.equal("build" in plan.services[svc], false);
      assert.equal("ports" in plan.services[svc], false);
    }
    assert.ok(Object.values(plan.networks).every(n => n.internal === true));
    assert.ok(Object.values(plan.services).every(x => !("build" in x) && !("ports" in x)));
    assert.equal(plan.services.mongodb.image, "mongo:8");
    assert.equal(plan.services.redis.image, "redis:8-alpine");
  }
});

test("worker lab script is CI-only and cannot rebuild VPS1", () => {
  const deploy = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  assert.equal(isSourceExcluded("scripts/ci/ghcr-app-worker-rollback-lab.sh"), true);
  assert.equal(isSourceExcluded("docker-compose.yml"), false);
  assert.equal(isSourceExcluded("deploy.sh"), false);
});

test("worker recovery proof must precede release artifact and downstream consumer", () => {
  const builder = fs.readFileSync(path.join(root, ".github/workflows/portable-build-ghcr.yml"), "utf8");
  const gate = fs.readFileSync(path.join(root, "scripts/ci/ghcr-release-gate.sh"), "utf8");
  const e2 = builder.indexOf("Certify migration-safe cross-digest GHCR rollback");
  const worker = builder.indexOf("Certify App and VPS Manager cross-digest rollback");
  const artifact = builder.indexOf("Export verified GHCR release manifest");
  assert.ok(e2 >= 0 && worker > e2 && artifact > worker);
  assert.match(builder, /bash scripts\/ci\/ghcr-app-worker-rollback-lab\.sh/);
  assert.match(gate, /Certify App and VPS Manager cross-digest rollback/);
  assert.match(builder, /source scripts\/ci\/ghcr-rollback-source\.sh/);
  assert.match(
    fs.readFileSync(path.join(root, "scripts/ci/ghcr-rollback-source.sh"), "utf8"),
    /sha256:d22bb2c16e95bb0315206a08915401d0879de8806d7708b8098b78b651c89660/
  );
});
