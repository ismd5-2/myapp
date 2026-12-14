"use strict";
const { isSourceExcluded } = require("../helpers/release-scope");

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const file = path.join(root, "scripts/ci/ghcr-lab-deploy-rollback.sh");
const workflow = path.join(root, ".github/workflows/portable-build-ghcr.yml");
const digest = "sha256:" + "a".repeat(64);
const image = "ghcr.io/example-dev/widget@" + digest;
const read = p => fs.readFileSync(p, "utf8");

test("lab rollback script is valid bash and refuses to run outside trusted builder", () => {
  const syntax = spawnSync("bash", ["-n", file], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
  const invalid = spawnSync("bash", [file, "--digest", "sha256:invalid"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH }
  });
  assert.notEqual(invalid.status, 0);
  const untrusted = spawnSync("bash", [file, "--digest", digest], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_REPOSITORY: "fork/widget", GITHUB_REF: "refs/heads/main" }
  });
  assert.notEqual(untrusted.status, 0);
  const code = read(file);
  assert.match(code, /id -un.*ismd5-builder/);
  assert.match(code, /GITHUB_SHA.*TARGET_SHA/);
  assert.match(code, /GITHUB_REF.*refs\/heads\/main/);
  assert.doesNotMatch(code, /SERVER_SSH_KEY|production\.env|docker system prune|docker buildx build|--privileged/);
});

test("rollback labs share only the checksum list with the non-root image UID", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ghcr-manifest-permissions-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const lab of [
    "lab-deploy-rollback",
    "cross-digest-rollback",
    "app-worker-rollback-lab",
    "source-to-digest-cutover-lab"
  ]) {
    const script = read(path.join(root, "scripts/ci/ghcr-" + lab + ".sh"));
    const mount = script.search(/-v "\$manifest:\/tmp\/(migration|rollback)-manifest:ro"/);
    const protect = script.indexOf('chmod 0444 "$manifest"');
    assert.ok(protect > 0 && protect < mount, lab);
    assert.ok(script.slice(0, protect).includes('[[ -s "$manifest" ]]'), lab);
    assert.match(script, /chmod 0700 "\$temp"/);
    const manifest = path.join(dir, lab);
    const line = script.slice(protect).split("\n")[0];
    const run = spawnSync("bash", ["-eu", "-c", 'umask 077; echo fixture > "$manifest"; ' + line], {
      env: { PATH: process.env.PATH, manifest }
    });
    assert.equal(run.status, 0, lab);
    assert.equal(fs.statSync(manifest).mode & 0o777, 0o444);
    assert.equal(fs.statSync(dir).mode & 0o077, 0);
  }
});

test("isolated Compose lab has pinned image, no builds or ports and no external network", t => {
  const source = read(file);
  const start = 'cat > "$compose" <<EOF\n';
  assert.equal(source.split(start).length, 2);
  const compose = source.split(start)[1].split("\nEOF\n")[0].replaceAll("$image", image);
  const docker = spawnSync("docker", ["compose", "version"], { encoding: "utf8" });
  if (docker.status !== 0) {
    t.skip("Docker Compose not installed for YAML verification");
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-ghcr-stagec-yaml-"));
  try {
    fs.writeFileSync(path.join(dir, "compose.yml"), compose);
    fs.writeFileSync(path.join(dir, "lab.env"), "JWT_SECRET=test-only\n");
    fs.writeFileSync(path.join(dir, "mongo-init.js"), "// test only\n");
    const result = spawnSync("docker", ["compose", "-f", path.join(dir, "compose.yml"), "config", "--format", "json"], {
      encoding: "utf8"
    });
    assert.equal(result.status, 0, result.stderr);
    const config = JSON.parse(result.stdout);
    assert.equal(config.services.app.image, image);
    assert.deepEqual(Object.keys(config.services).sort(), ["app", "mongodb", "redis"]);
    assert.equal(config.services.mongodb.ulimits.nofile.soft, 65536);
    for (const svc of Object.values(config.services)) {
      assert.equal("build" in svc, false, "Stage C must never build source locally");
      assert.equal("ports" in svc, false, "Stage C must not expose host ports");
    }
    for (const network of Object.values(config.networks)) assert.equal(network.internal, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("real lab verifies readiness, actual digest and rollback WITHOUT building", () => {
  const s = read(file);
  assert.match(s, /docker pull --platform linux\/amd64 "\$image"/);
  assert.match(s, /org\.opencontainers\.image\.revision/);
  assert.match(s, /org\.opencontainers\.image\.source/);
  assert.match(s, /\/api\/system\/ready/);
  assert.match(s, /scripts\/check-migration-rollback\.js/);
  assert.match(s, /99999999_lab_incompatible/);
  assert.match(s, /Injected incompatible migration correctly BLOCKED rollback/);
  assert.match(s, /Injected bad candidate correctly failed readiness/);
  assert.match(s, /Build-free rollback PASS/);
  assert.match(s, /--no-build --pull never/);
  assert.match(s, /dc run --rm --no-deps --pull never -T/);
  assert.doesNotMatch(s, /dc run[^\\n]*--no-build/);
  assert.doesNotMatch(s, /docker compose build|docker build |--build\b|docker system prune/);
});

test("disposable project is run-scoped, checks resources and always cleans only itself", () => {
  const s = read(file);
  assert.match(s, /project="qitghcrlab/);
  assert.match(s, /COMPOSE_PROJECT_NAME|--project-name/);
  assert.match(s, /qit-ghcr-lab\.XXXXXXXX/);
  assert.match(s, /df -Pk \/var\/lib\/docker/);
  assert.match(s, /MemAvailable/);
  assert.match(s, /--volumes --timeout 12/);
  assert.match(s, /trap cleanup EXIT/);
  assert.match(s, /VPS_FLEET_PRIMARY=false/);
  assert.match(s, /BACKUP_OFFSITE_ENABLED=false/);
  assert.doesNotMatch(s, /www\/wwwroot|www\/server\/app-update|docker network prune|docker volume prune/);
});

test("GHCR build only runs Stage C after actual SHA/digest/cache proofs", () => {
  const workflowSource = read(workflow);
  const cache = workflowSource.indexOf("Verify private digest pull and clean-builder remote cache reuse");
  const drill = workflowSource.indexOf("Certify isolated GHCR application and build-free rollback");
  assert.ok(cache > 0 && drill > cache);
  assert.match(workflowSource, /bash scripts\/ci\/ghcr-lab-deploy-rollback\.sh --digest "\$IMAGE_DIGEST"/);
  assert.match(workflowSource, /packages: write/);
  assert.match(workflowSource, /ghcr_hosted_builder/);
  assert.match(workflowSource, /RUNNER_ENVIRONMENT" = github-hosted/);
  assert.doesNotMatch(workflowSource, /gh workflow run deploy\.yml/);
});

test("isolated GHCR lab helper cannot cause a VPS1 app rebuild", () => {
  const workflowSource = read(path.join(root, ".github/workflows/deploy.yml"));
  for (const file of [
    "scripts/ci/ghcr-lab-deploy-rollback.sh",
    "test/unit/ghcr-lab-deploy-rollback.test.js",
    ".github/workflows/portable-build-ghcr.yml",
    "docs/GHCR_LAB_DRILL.md"
  ]) {
    assert.equal(isSourceExcluded(file), true, file + " must be CI-only");
  }
  for (const file of ["deploy.sh", "docker-compose.yml", "app.js", "package-lock.json"]) {
    assert.equal(isSourceExcluded(file), false, file + " must trigger a real release");
  }
});

test("Compose one-off migration runner forbids builds without unsupported --no-build", t => {
  const runHelp = spawnSync("docker", ["compose", "run", "--help"], { encoding: "utf8" });
  if (runHelp.status !== 0) {
    t.skip("Docker Compose help unavailable on this host");
    return;
  }
  assert.match(runHelp.stdout, /--pull string/);
  const s = read(file);
  assert.match(s, /dc run --rm --no-deps --pull never -T/);
  assert.doesNotMatch(s, /dc run[^\\n]*--no-build/);
  assert.match(s, /pull_policy: never/);
});
