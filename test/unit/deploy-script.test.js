const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const deployPath = path.join(root, "deploy.sh");
const source = fs.readFileSync(deployPath, "utf8");

test("deploy script is valid bash and waits for MongoDB and Redis before starting app", () => {
  assert.doesNotThrow(() => execFileSync("bash", ["-n", deployPath]));
  assert.match(source, /ensure_mongodb\(\)/);
  assert.match(source, /wait_for_mongodb_once\(\)/);
  assert.match(source, /docker compose up -d "\$MONGO_SERVICE"/);
  assert.match(source, /docker compose restart "\$MONGO_SERVICE"/);
  assert.match(source, /mongo_diagnostics/);
  assert.match(source, /ensure_redis\(\)/);
  assert.match(source, /redis-cli ping/);

  const mongoStep = source.indexOf('echo "[6/8] Checking storage, MongoDB and Redis..."');
  const appStep = source.indexOf('echo "[7/8] Starting application..."');
  assert.ok(mongoStep >= 0 && appStep > mongoStep);
});

test("deploy accepts only a full target SHA from origin/main history", () => {
  assert.match(source, /TARGET_COMMIT=""/);
  assert.match(source, /\^\[0-9a-fA-F\]\{40\}\$/);
  assert.match(source, /git cat-file -e "\$TARGET_COMMIT\^\{commit\}"/);
  assert.match(source, /git merge-base --is-ancestor "\$TARGET_COMMIT" "origin\/\$BRANCH"/);
  assert.match(source, /git reset --hard "\$NEW_COMMIT"/);
});

function redisPreflight(services) {
  const worker = /^ensure_redis\(\) \{[\s\S]*?^\}/m.exec(source)?.[0];
  assert.ok(worker);
  return spawnSync(
    "bash",
    [
      "-c",
      `
set -Eeuo pipefail
REDIS_SERVICE=redis
REDIS_STARTED=0
docker() {
    case "$*" in
        'compose config --services') ${services} ;;
        'compose up -d redis') REDIS_STARTED=1 ;;
        'compose exec -T redis redis-cli ping') printf 'PONG\\n' ;;
        *) return 93 ;;
    esac
}
${worker}
ensure_redis
printf 'redis_started=%s\\n' "$REDIS_STARTED"
`
    ],
    { encoding: "utf8", timeout: 10000 }
  );
}

test("Redis preflight consumes all Compose output before checking an early Redis entry", () => {
  const result = redisPreflight(
    `printf 'mongodb\\nredis\\n'; for ((i=0;i<16384;i++)); do printf 'additional-service-%0100d\\n' "$i"; done`
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Redis is healthy\./);
  assert.match(result.stdout, /redis_started=1/);
  assert.doesNotMatch(result.stdout, /skipping/);
});

test("Redis preflight fails when Compose inventory fails instead of reporting Redis absent", () => {
  const result = redisPreflight("return 42");
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /Unable to inspect Compose services/);
  assert.doesNotMatch(result.stdout, /redis_started|skipping/);
});

test("Redis preflight retains support for legacy source with no Redis service", () => {
  const result = redisPreflight(`printf 'mongodb\\napp\\n'`);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Redis service is not defined/);
  assert.match(result.stdout, /redis_started=0/);
});

test("deploy pins checkout permissions and verifies tracked files before building", () => {
  assert.match(source, /umask 022/);
  assert.match(source, /normalize_source_permissions\(\)/);
  assert.match(source, /verify_source_permissions\(\)/);
  assert.match(source, /git ls-files -s -z/);
  const resetAt = source.indexOf('git reset --hard "$NEW_COMMIT"');
  const normalizeAt = source.indexOf("normalize_source_permissions", resetAt);
  const buildAt = source.indexOf('docker compose build "$SERVICE"');
  assert.ok(resetAt >= 0 && normalizeAt > resetAt && buildAt > normalizeAt);
});

test("rollback restores MongoDB health before starting the previous app", () => {
  const rollbackStart = source.indexOf("rollback() {");
  const rollbackEnd = source.indexOf("\n}\n\necho", rollbackStart);
  const rollback = source.slice(rollbackStart, rollbackEnd);

  assert.match(rollback, /git reset --hard "\$OLD_COMMIT"/);
  assert.match(rollback, /ensure_mongodb/);
  assert.match(rollback, /docker compose up -d --build "\$SERVICE"/);
  assert.ok(rollback.indexOf("ensure_mongodb") < rollback.indexOf('docker compose up -d --build "$SERVICE"'));
});

test("deploy preflight reserves capacity and leaves cleanup to exact-object previews", () => {
  assert.match(source, /ensure_storage\(\)/);
  assert.match(source, /capacity-reserve/);
  assert.match(source, /trap release_capacity EXIT/);
  assert.match(source, /capacity-release/);
  assert.doesNotMatch(source, /docker (?:image|builder|volume|system) prune/);
  assert.match(source, /MIN_DOCKER_FREE_KB=524288/);
  assert.doesNotMatch(source, /docker volume prune/);
  assert.ok(source.indexOf('echo "[1/8] Checking production storage..."') < source.indexOf("docker compose build"));
});

test("compose rotates Docker json logs for every project service", () => {
  const compose = fs.readFileSync(path.join(root, "docker-compose.yml"), "utf8");
  assert.match(compose, /x-default-logging:/);
  assert.match(compose, /max-size: "10m"/);
  assert.match(compose, /max-file: "3"/);
  const services = compose.slice(compose.indexOf("\nservices:"), compose.lastIndexOf("\nvolumes:"));
  const serviceCount = (services.match(/^  [a-z][a-z0-9-]*:$/gm) || []).length;
  const loggingCount = (services.match(/^    logging: \*default-logging$/gm) || []).length;
  assert.equal(loggingCount, serviceCount);
});
