"use strict";

// These tests use only JSON fixtures. They never contact Docker or production.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const guard = path.resolve(__dirname, "../../scripts/ci/production-target-compose-guard.py");
const secret = "DO_NOT_LEAK_PRODUCTION_SECRET_5566";
const sensitivePath = "/root/private/ssh-key-placeholder";

function productionContract() {
  return {
    name: "quangitpro",
    services: {
      app: {
        image: "quangit-source:immutable",
        profiles: ["cutover"],
        environment: { PRIVATE_KEY: secret },
        volumes: [{ type: "bind", source: sensitivePath, target: "/run/secrets/system_update_key", read_only: true }],
        ports: [{ host_ip: "127.0.0.1", published: "3000", target: 3000 }],
        restart: "unless-stopped"
      },
      "vps-manager": {
        image: "quangit-source:immutable",
        profiles: ["worker"],
        environment: { PRIVATE_KEY: secret },
        volumes: [{ type: "bind", source: sensitivePath, target: "/run/secrets/system_update_key", read_only: true }],
        restart: "unless-stopped"
      },
      mongodb: {
        image: "quangit-mongo:7.0.45",
        volumes: [
          { type: "volume", source: "mongodb_data", target: "/data/db" },
          { type: "volume", source: "mongo_config_data", target: "/data/configdb" }
        ],
        ulimits: { nofile: { soft: 65536, hard: 65536 } },
        restart: "unless-stopped"
      },
      redis: {
        image: "quangit-redis:8.10.3",
        volumes: [{ type: "volume", source: "redis_data", target: "/data" }],
        restart: "unless-stopped"
      }
    },
    volumes: {
      mongodb_data: { name: "quangitpro_mongodb_data" },
      mongo_config_data: { name: "quangitpro_mongo_config_data" },
      redis_data: { name: "quangitpro_redis_data" }
    },
    networks: { default: { name: "quangitpro_default" } }
  };
}
const deepCopy = v => structuredClone(v);

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "quangit-target-guard-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const expected = productionContract();
  function run(candidate = expected, runtime = expected) {
    const source = path.join(dir, "candidate.json");
    const live = path.join(dir, "runtime.json");
    fs.writeFileSync(source, JSON.stringify(candidate), { mode: 0o600 });
    fs.writeFileSync(live, JSON.stringify(runtime), { mode: 0o600 });
    return spawnSync("python3", [guard, "--fixture-candidate", source, "--fixture-runtime", live], {
      encoding: "utf8",
      timeout: 5000
    });
  }
  return { expected, run };
}

test("identical fixture Compose contract passes without touching Docker", t => {
  const f = fixture(t),
    r = f.run();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /PASS:/);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(secret + "|" + sensitivePath));
});

test("critical production drift is rejected before deployment", t => {
  const f = fixture(t);
  const cases = [
    ["MongoDB image major version", c => (c.services.mongodb.image = "mongo:8")],
    ["MongoDB file-descriptor limit", c => (c.services.mongodb.ulimits.nofile.soft = 1024)],
    ["MongoDB file-descriptor limit removed", c => delete c.services.mongodb.ulimits],
    ["Redis persistent volume", c => (c.services.redis.volumes[0].source = "new_volume")],
    ["MongoDB config volume", c => c.services.mongodb.volumes.pop()],
    ["MongoDB mutable build", c => (c.services.mongodb.build = { context: "." })],
    ["application image change", c => (c.services.app.image = "quangit:latest")],
    ["application build enabled", c => (c.services.app.build = { context: "." })],
    ["VPS Manager image", c => (c.services["vps-manager"].image = "unverified-worker")],
    ["worker profile", c => delete c.services["vps-manager"].profiles],
    ["updater SSH mount", c => (c.services["vps-manager"].volumes[0].source = "/tmp/untrusted-key")],
    ["database port accidentally exposed", c => (c.services.mongodb.ports = [{ published: "27017", target: 27017 }])],
    ["database command changed", c => (c.services.mongodb.command = ["mongod", "--noauth"])],
    ["network changed", c => (c.networks.default.name = "bad-new-network")],
    ["project label changed", c => (c.name = "standalone")],
    ["missing service", c => delete c.services.redis],
    ["additional service", c => (c.services.unreviewed = { image: "busybox" })],
    ["environment values differ", c => (c.services.app.environment.PRIVATE_KEY = "changed-secret")]
  ];
  for (const [label, mutate] of cases) {
    const candidate = deepCopy(f.expected);
    mutate(candidate);
    const result = f.run(candidate);
    assert.equal(result.status, 2, label + " unexpectedly passed: " + result.stdout);
    assert.match(result.stderr, /BLOCKED:/, label);
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(secret + "|" + sensitivePath), label);
  }
});

test("even identical contracts without MongoDB nofile fail closed", t => {
  const f = fixture(t);
  const bad = deepCopy(f.expected);
  delete bad.services.mongodb.ulimits;
  const r = f.run(bad, deepCopy(bad));
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /nofile/);
});

test("fixture mode requires both files and refuses live app directory", t => {
  const r = spawnSync("python3", [guard, "--fixture-candidate", "x.json"], {
    encoding: "utf8",
    timeout: 5000
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /BLOCKED:/);
});

test("GitHub and direct deploy select CI-verified AWS source controller before mutation", () => {
  const root = path.resolve(__dirname, "../..");
  const workflow = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  const deploy = fs.readFileSync(path.join(root, "deploy.sh"), "utf8");
  const controller = fs.readFileSync(path.join(root, "scripts/ci/aws-source-release.py"), "utf8");
  assert.match(workflow, /git show.*QUANGIT_CI_VERIFIED_SHA:deploy\.sh/);
  assert.match(workflow, /git diff --quiet.*docker-compose\.yml/);
  assert.ok(workflow.indexOf("MODE_GUARD=") < workflow.indexOf("DEPLOY_SCRIPT="));
  assert.match(deploy, /git archive "\$AWS_TARGET"/);
  assert.match(deploy, /scripts\/ci\/production-target-compose-guard\.py ops\/production\/aws-source-compose\.json/);
  assert.match(deploy, /git archive "\$AWS_TARGET" scripts\/verify-release-ci\.php/);
  const privateVerification = deploy.indexOf('php /www/server/app-update/verify-release-ci.php "$AWS_TARGET"');
  const controllerArchive = deploy.search(/git archive "\$AWS_TARGET" \\\n\s+scripts\/ci\/aws-source-release\.py/);
  assert.ok(privateVerification >= 0 && privateVerification < controllerArchive);
  const publicVerification = controller.indexOf("runtime.stage_public_ci_verifier(cleanup)");
  assert.ok(publicVerification >= 0 && publicVerification < controller.indexOf("analysis = runtime.release_scope()"));
  assert.ok(deploy.indexOf("AWS_ARGS=(--target") < deploy.indexOf("exec 9>"));
  assert.ok(controller.lastIndexOf("runtime.preflight()") < controller.indexOf("analysis = runtime.release_scope()"));
  assert.ok(controller.indexOf("runtime.preflight()") < controller.indexOf("image = runtime.image()"));
  assert.match(controller, /guard\.verify_actual/);
  assert.match(controller, /unfinished_release_requires_recovery/);
  assert.doesNotMatch(workflow + deploy, /PRODUCTION_COMPOSE_GUARD_SKIP|ALLOW_UNSAFE_TARGET/);
});

test("live mode rejects a relative or absent checkout without touching Docker", () => {
  for (const bad of ["relative/path", "/nonexistent/quangit-never-present-path"]) {
    const r = spawnSync("python3", [guard, "--app-dir", bad], { encoding: "utf8", timeout: 5000 });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /invalid absolute production checkout/);
  }
});
