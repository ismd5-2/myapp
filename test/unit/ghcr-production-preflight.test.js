"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const preflight = path.join(root, "scripts/ci/ghcr-production-preflight.sh");
const helper = path.join(root, "scripts/ci/ghcr-compose-override.sh");
const source = fs.readFileSync(preflight, "utf8");
const sha = "b8eed9f9ed3a18f30abdd937ce1e0485be9911ae";
const digest = "sha256:" + "a".repeat(64);
const image = "ghcr.io/isbase64/myapp@" + digest;

test("E3 production preflight parses and rejects malformed or missing inputs", () => {
  const syntax = spawnSync("bash", ["-n", preflight], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr);
  for (const args of [
    [],
    ["--sha", "bad", "--digest", digest],
    ["--sha", sha, "--digest", "sha256:bad"],
    ["--sha", sha, "--digest", digest, "--activate"],
    ["--sha", sha.toUpperCase(), "--digest", digest]
  ]) {
    const result = spawnSync("bash", [preflight, ...args], { encoding: "utf8" });
    assert.notEqual(result.status, 0, JSON.stringify(args));
  }
});

test("E3 audit is fail-closed and never mutates production or credentials", () => {
  assert.match(source, /interdata\.1701093923/);
  assert.match(source, /flock -n -s 9/);
  assert.match(source, /git merge-base --is-ancestor HEAD/);
  assert.match(source, /git rev-parse origin\/main/);
  assert.match(source, /git status --porcelain --untracked-files=no/);
  assert.match(source, /docker compose ps -q/);
  assert.match(source, /docker image inspect/);
  assert.match(source, /8388608/);
  assert.match(source, /1000/);
  assert.match(source, /git show "\$sha:docker-compose\.yml"/);
  assert.match(source, /git show "\$sha:scripts\/ci\/ghcr-compose-override\.sh"/);
  assert.match(source, /config --format json/);
  assert.match(source, /php -r/);
  assert.match(source, /array_key_exists\("build"/);
  assert.doesNotMatch(
    source,
    /(?:^|\n)\s*(?:docker\s+(?:pull|build|run|stop|rm|rmi|system\s+prune)|git\s+(?:reset|checkout|pull|fetch)|docker\s+compose\s+(?:up|down|build|run|pull)|ssh\b)/im
  );
  assert.doesNotMatch(source, /SERVER_SSH_KEY|GH_TOKEN|GITHUB_TOKEN|DOCKER_CONFIG|--password-stdin/);
});

test("E3 no-build plan overlays all three app services and leaves DB images in place", t => {
  const docker = spawnSync("docker", ["compose", "version"], { encoding: "utf8" });
  if (docker.status !== 0) return t.skip("Docker Compose unavailable");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-e3-preflight-"));
  try {
    const output = path.join(dir, "override.yml");
    const created = spawnSync("bash", [helper, "--sha", sha, "--digest", digest, "--output", output], {
      encoding: "utf8",
      env: { ...process.env, GITHUB_REPOSITORY: "isbase64/myapp" }
    });
    assert.equal(created.status, 0, created.stderr);
    const secrets = path.join(dir, ".env");
    fs.writeFileSync(
      secrets,
      "MONGO_URI=mongodb://mongodb:27017/test\nJWT_SECRET=ci-only\nTOTP_ENCRYPTION_KEY=" +
        "f".repeat(64) +
        "\nAPP_NAME=CI\nAPP_URL=http://localhost:3000\n"
    );
    const configured = spawnSync(
      "docker",
      [
        "compose",
        "--project-directory",
        root,
        "--env-file",
        secrets,
        "-f",
        path.join(root, "docker-compose.yml"),
        "-f",
        output,
        "config",
        "--format",
        "json"
      ],
      { encoding: "utf8", maxBuffer: 2 * 1024 * 1024 }
    );
    assert.equal(configured.status, 0, configured.stderr);
    const config = JSON.parse(configured.stdout);
    for (const service of ["app", "addon-permissions", "vps-manager"]) {
      assert.equal(config.services[service].image, image);
      assert.equal("build" in config.services[service], false);
    }
    assert.equal(config.services.mongodb.image, "mongo:8");
    assert.equal(config.services.redis.image, "redis:8-alpine");
    // Profiled tunnel may be omitted from the default Compose config.
    if (config.services["telemetry-tunnel"]) assert.equal("build" in config.services["telemetry-tunnel"], true);
    assert.equal(fs.statSync(output).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("E3 CI-only preflight cannot trigger a source build on VPS1", () => {
  const deploy = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  const classifier = deploy.match(/grep -Ev '([^']+)' \|\| true/);
  assert.ok(classifier, "Production cumulative file classifier required");
  const ignored = new RegExp(classifier[1]);
  assert.equal(ignored.test("scripts/ci/ghcr-production-preflight.sh"), true);
  assert.equal(ignored.test("test/unit/ghcr-production-preflight.test.js"), true);
  assert.equal(ignored.test("app.js"), false);
  assert.equal(ignored.test("deploy.sh"), false);
});
