"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const contract = path.join(root, "scripts/ci/ghcr-production-compose-contract.cjs");
const planner = path.join(root, "scripts/ci/ghcr-production-plan.sh");
const override = path.join(root, "scripts/ci/ghcr-compose-override.sh");
const sha = "a".repeat(40);
const digest = "sha256:" + "b".repeat(64);

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-e3b4-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const img = "ghcr.io/isbase64/myapp@" + digest;
  const base = {
    name: "quangitpro",
    services: {
      app: {
        image: "quangitpro-app",
        build: { context: root },
        volumes: [{ type: "volume", source: "quangitpro_uploads", target: "/app/public/uploads" }],
        ports: [{ host_ip: "127.0.0.1", published: "3000", target: 3000 }],
        environment: { JWT_SECRET: "SENSITIVE_DO_NOT_PRINT" }
      },
      "addon-permissions": {
        build: { context: root },
        volumes: [{ type: "volume", source: "quangitpro_uploads", target: "/app/public/uploads" }]
      },
      "vps-manager": {
        image: "quangitpro-app",
        volumes: [{ type: "bind", source: "/tmp/opaque", target: "/run/secrets/key", read_only: true }]
      },
      mongodb: {
        image: "mongo:8",
        volumes: [{ type: "volume", source: "quangitpro_db", target: "/data/db" }]
      },
      redis: { image: "redis:8-alpine", volumes: [{ type: "volume", source: "quangitpro_redis", target: "/data" }] },
      "telemetry-tunnel": { image: "busybox:latest", profiles: ["telemetry"] }
    },
    volumes: {
      quangitpro_db: { name: "quangitpro_db" },
      quangitpro_redis: { name: "quangitpro_redis" },
      quangitpro_uploads: { name: "quangitpro_uploads" }
    },
    networks: { default: { name: "quangitpro_default" } }
  };
  const next = structuredClone(base);
  for (const service of ["app", "addon-permissions", "vps-manager"]) {
    delete next.services[service].build;
    next.services[service].image = img;
  }
  const current = structuredClone(base);
  function write(filename, obj) {
    const file = path.join(dir, filename);
    fs.writeFileSync(file, JSON.stringify(obj), { mode: 0o600 });
    return file;
  }
  function run(edited, args = {}) {
    const files = {
      "--current": write("current.json", edited.current || current),
      "--base": write("base.json", edited.base || base),
      "--candidate": write("candidate.json", edited.candidate || next),
      "--sha": args.sha || sha,
      "--digest": args.digest || digest,
      "--repository": args.repository || "isbase64/myapp"
    };
    return spawnSync("node", [contract, ...Object.entries(files).flat()], { encoding: "utf8" });
  }
  return { base, next, current, run, dir };
}

test("E3B4 actual report is sanitized, no production changes or activation authorization", t => {
  const f = fixture(t);
  const r = f.run({});
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.stage, "E3B4");
  assert.equal(report.state, "plan_only");
  assert.equal(report.production_activated, false);
  assert.equal(report.activation_authorized, false);
  assert.equal(report.persistent_volumes_unchanged, true);
  assert.equal(report.live_database_definition_unchanged, true);
  assert.equal(report.source_builds_removed, true);
  assert.deepEqual(report.services, ["app", "addon-permissions", "vps-manager"]);
  assert.doesNotMatch(r.stdout + r.stderr, /SENSITIVE_DO_NOT_PRINT|\/tmp\/opaque|JWT_SECRET/);
});

test("E3B4 fail closes on unsafe Compose / mutable images / database drift", t => {
  const f = fixture(t);
  const cases = [
    [
      "untrusted image",
      x => {
        x.services.app.image = "ghcr.io/isbase64/myapp:latest";
      }
    ],
    [
      "build context restored",
      x => {
        x.services.app.build = { context: "." };
      }
    ],
    [
      "worker digest differs",
      x => {
        x.services["vps-manager"].image = "sha256:" + "c".repeat(64);
      }
    ],
    [
      "admin permission digest differs",
      x => {
        x.services["addon-permissions"].image = "quangitpro-app";
      }
    ],
    [
      "mongo version changed",
      x => {
        x.services.mongodb.image = "mongo:9";
      }
    ],
    [
      "MongoDB persistent volume changed",
      x => {
        x.services.mongodb.volumes[0].source = "quangitpro_new_db";
      }
    ],
    [
      "Redis persistent storage changed",
      x => {
        x.services.redis.volumes = [];
      }
    ],
    [
      "App persistent storage changed",
      x => {
        x.services.app.volumes = [];
      }
    ],
    [
      "Worker SSH bind changed",
      x => {
        x.services["vps-manager"].volumes = [];
      }
    ],
    [
      "New exposure",
      x => {
        x.services.app.ports[0].host_ip = "0.0.0.0";
      }
    ],
    [
      "Worker host port",
      x => {
        x.services["vps-manager"].ports = [{ target: 3000, published: 3300 }];
      }
    ],
    [
      "Missing service",
      x => {
        delete x.services.redis;
      }
    ],
    [
      "Added unrelated service",
      x => {
        x.services.evil = { image: "busybox:latest" };
      }
    ]
  ];
  for (const [name, mutate] of cases) {
    const next = structuredClone(f.next);
    mutate(next);
    const r = f.run({ candidate: next });
    assert.notEqual(r.status, 0, name);
    assert.match(r.stderr, /GHCR production plan BLOCKED:/, name);
    assert.doesNotMatch(r.stdout + r.stderr, /SENSITIVE_DO_NOT_PRINT|\/tmp\/opaque|JWT_SECRET/, name);
  }
  const current = structuredClone(f.current);
  current.services.mongodb.volumes[0].source = "different_existing_db";
  assert.notEqual(f.run({ current }).status, 0);
  assert.notEqual(f.run({}, { digest: "sha256:bad" }).status, 0);
});

test("E3B4 rejects topology or project name change without leaking secrets", t => {
  const f = fixture(t);
  const modified = structuredClone(f.next);
  modified.name = "quangit-new";
  assert.notEqual(f.run({ candidate: modified }).status, 0);
  modified.name = f.next.name;
  modified.volumes.quangitpro_db.name = "quangitpro_other_db";
  assert.notEqual(f.run({ candidate: modified }).status, 0);
});

test("production planner is syntax valid, read-only, capacity/Fleet guarded and no activate mode", () => {
  assert.equal(spawnSync("bash", ["-n", planner]).status, 0);
  const s = fs.readFileSync(planner, "utf8");
  assert.match(s, /ghcr-production-preflight\.sh/);
  assert.match(s, /E3A_capacity_or_environment_gate_failed/);
  assert.match(s, /vps-primary-agent\.php --gate/);
  assert.match(s, /flock -n -s 9/);
  assert.match(s, /git rev-parse origin\/main/);
  assert.match(s, /git status --porcelain --untracked-files=no/);
  assert.match(s, /--format '\{\{\.Image\}\}'/);
  assert.match(s, /ghcr-production-compose-contract\.cjs/);
  assert.doesNotMatch(
    s,
    /docker (?:pull|push|build|compose (?:up|down|restart|stop|run))\b|git (?:reset|checkout|pull|fetch)\b|capacity-reserve|--release begin/
  );
  for (const args of [
    [],
    ["--activate"],
    ["--sha", sha, "--digest", "sha256:BAD"],
    ["--sha", "bad", "--digest", digest]
  ]) {
    const r = spawnSync("bash", [planner, ...args], { encoding: "utf8" });
    assert.notEqual(r.status, 0);
  }
});

test("real repository Docker Compose overlay passes E3B4 data-plane contract with dummy lab env", t => {
  if (spawnSync("docker", ["compose", "version"], { encoding: "utf8" }).status !== 0) {
    t.skip("Docker Compose unavailable in this test runtime");
    return;
  }
  const f = fixture(t);
  const env = path.join(f.dir, "lab.env");
  const overlay = path.join(f.dir, "override.yml");
  fs.writeFileSync(
    env,
    [
      "MONGO_URI=mongodb://mongodb:27017/quangit?replicaSet=app-rs",
      "JWT_SECRET=not-real",
      "TOTP_ENCRYPTION_KEY=not-real",
      "APP_NAME=QuangIT Lab",
      "APP_URL=http://127.0.0.1:3000",
      "COMPOSE_PROJECT_NAME=quangitpro",
      "UPDATE_SSH_KEY_PATH=/tmp/pretend-only-not-a-real-key",
      ""
    ].join("\n")
  );
  const o = spawnSync("bash", [override, "--sha", sha, "--digest", digest, "--output", overlay], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_REPOSITORY: "isbase64/myapp" }
  });
  assert.equal(o.status, 0, o.stderr);
  const basePath = path.join(root, "docker-compose.yml");
  const config = (name, files) => {
    const args = [
      "compose",
      "--project-directory",
      root,
      "--env-file",
      env,
      ...files.flatMap(file => ["-f", file]),
      "config",
      "--format",
      "json"
    ];
    const r = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const current = config("current", [basePath]);
  const base = config("base", [basePath]);
  const next = config("candidate", [basePath, overlay]);
  const r = f.run({ current, base, candidate: next });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).database_services_preserved.length, 2);
});

test("E3B4 files are explicitly CI-only and cannot launch production deployment", () => {
  const deploy = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  const classifier = deploy.match(/grep -Ev '([^']+)' \|\| true/);
  assert.ok(classifier, "Missing actual checkout diff classifier");
  const ignored = new RegExp(classifier[1]);
  assert.equal(ignored.test("scripts/ci/ghcr-production-plan.sh"), true);
  assert.equal(ignored.test("scripts/ci/ghcr-production-compose-contract.cjs"), true);
  assert.equal(ignored.test("test/unit/ghcr-production-compose-contract.test.js"), true);
  assert.equal(ignored.test("deploy.sh"), false);
  assert.equal(ignored.test("docker-compose.yml"), false);
  assert.doesNotMatch(
    deploy,
    /bash scripts\/ci\/ghcr-production-plan\.sh|node scripts\/ci\/ghcr-production-compose-contract\.cjs/
  );
});
