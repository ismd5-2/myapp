"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const generator = path.resolve(__dirname, "../../scripts/ci/production-compose-template.py");
const forbiddenSecret = "ALWAYS_REDACT_REAL_JWT_SECRET_356B";
const fakeMongoInit = "/root/hidden-production-snapshot/mongo-init.js";

function currentRuntime() {
  return {
    name: "quangitpro",
    services: {
      app: {
        image: "quangit-migration-app:test",
        command: ["node", "server.js"],
        environment: {
          JWT_SECRET: forbiddenSecret,
          UPDATE_SSH_PRIVATE_KEY: "/run/secrets/system_update_key",
          TRACING_ENABLED: "false"
        },
        volumes: [
          "addons_data:/app/addon-data",
          "/www/wwwroot/quangit.pro/error-pages:/app/nginx-error-pages:ro",
          "/www/wwwroot/quangit.pro/locales/runtime:/app/locales/runtime",
          "/www/server/app-update/id_ed25519:/run/secrets/system_update_key:ro"
        ],
        profiles: ["cutover"],
        ports: ["127.0.0.1:3000:3000"]
      },
      "vps-manager": {
        image: "quangit-migration-app:test",
        environment: { JWT_SECRET: forbiddenSecret },
        volumes: ["/www/server/app-update/id_ed25519:/run/secrets/system_update_key:ro"],
        profiles: ["worker"]
      },
      mongodb: {
        image: "quangit-migration-mongo:test",
        volumes: [
          "mongodb_data:/data/db",
          "mongo_config_data:/data/configdb",
          fakeMongoInit + ":/opt/app/mongo-init.js:ro"
        ],
        ulimits: { nofile: { soft: 65536, hard: 65536 } }
      },
      redis: {
        image: "quangit-migration-redis:test",
        volumes: ["redis_data:/data"]
      }
    },
    volumes: {
      addons_data: { name: "quangitpro_addons_data" },
      mongodb_data: { name: "quangitpro_mongodb_data" },
      mongo_config_data: { name: "quangitpro_mongo_config_data" },
      redis_data: { name: "quangitpro_redis_data" }
    }
  };
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit356b-contract-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const src = path.join(dir, "source.json");
  const dest = path.join(dir, "generated.review.json");
  const run = (source = currentRuntime()) => {
    fs.writeFileSync(src, JSON.stringify(source), { mode: 0o600 });
    const r = spawnSync("python3", [generator, "--input", src, "--output", dest], {
      encoding: "utf8", timeout: 8000
    });
    return { ...r, dest };
  };
  return { dir, src, dest, run };
}

test("generates a secret-free Compose blueprint preserving the runtime data plane", t => {
  const f = fixture(t), r = f.run();
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(fs.readFileSync(r.dest, "utf8"));
  assert.equal(result.name, "quangitpro");
  assert.deepEqual(result.services.mongodb.ulimits, { nofile: { soft: 65536, hard: 65536 } });
  assert.deepEqual(result.services.mongodb.volumes.slice(0, 2),
    ["mongodb_data:/data/db", "mongo_config_data:/data/configdb"]);
  assert.equal(result.services.app.environment.JWT_SECRET, "${JWT_SECRET:?required}");
  assert.equal(result.services.app.image, "${QUANGIT_APP_IMAGE:?required}");
  assert.equal(result.services["vps-manager"].image, result.services.app.image);
  assert.equal(result.services.mongodb.image, "${QUANGIT_MONGO_IMAGE:?required}");
  assert.equal(result.services.redis.image, "${QUANGIT_REDIS_IMAGE:?required}");
  assert.equal(result.services.app.volumes[1],
    "${QUANGIT_APP_ROOT:?required}/error-pages:/app/nginx-error-pages:ro");
  assert.equal(result.services.app.volumes[3],
    "${QUANGIT_UPDATE_KEY_FILE:?required}:/run/secrets/system_update_key:ro");
  assert.equal(result.services.mongodb.volumes[2],
    "${QUANGIT_MONGO_INIT_FILE:?required}:/opt/app/mongo-init.js:ro");
  const source = fs.readFileSync(r.dest, "utf8");
  for (const sensitive of [forbiddenSecret, fakeMongoInit, "/www/server/app-update/id_ed25519"]) {
    assert.doesNotMatch(source, new RegExp(sensitive.replaceAll(".", "\\.")));
  }
  assert.match(r.stdout, /NOT AUTHORIZED FOR DEPLOY/);
});

test("fails closed on unsafe runtime topology, mounts, service fields and missing limits", t => {
  const changes = [
    ["weak MongoDB nofile", x => { x.services.mongodb.ulimits.nofile.hard = 1024; }],
    ["missing MongoDB limit", x => { delete x.services.mongodb.ulimits; }],
    ["missing Redis", x => { delete x.services.redis; }],
    ["unexpected addon", x => { x.services.extra = { image: "x" }; }],
    ["unexpected Docker root", x => { x.name = "wrongproject"; }],
    ["unexpected top-level field", x => { x.networks = { default: {} }; }],
    ["unsafe bind target", x => { x.services.app.volumes.push("/root/any:/etc/passwd:ro"); }],
    ["untracked volume", x => { x.services.redis.volumes = ["lost_data:/data"]; }],
    ["source worker image differs", x => { x.services["vps-manager"].image = "different"; }],
    ["unknown privileged service option", x => { x.services.app.privileged = true; }],
    ["missing app image", x => { x.services.app.image = ""; x.services["vps-manager"].image = ""; }],
    ["SSH bind inadvertently writable", x => { x.services.app.volumes[3] = "/www/server/app-update/id_ed25519:/run/secrets/system_update_key"; }],
    ["sensitive environment leaked into command", x => { x.services.app.command.push(forbiddenSecret); }]
  ];
  for (const [label, modify] of changes) {
    awaitCheck();
    function awaitCheck() {
      const f = fixture(t);
      const x = currentRuntime();
      modify(x);
      const r = f.run(x);
      assert.equal(r.status, 2, label + " should block");
      assert.match(r.stderr, /BLOCKED:/, label);
      assert.equal(fs.existsSync(r.dest), false, label);
      assert.doesNotMatch(r.stderr + r.stdout, new RegExp(forbiddenSecret), label);
    }
  }
});

test("refuses overwrite of an existing artifact without modifying it", t => {
  const f = fixture(t);
  const r1 = f.run();
  assert.equal(r1.status, 0, r1.stderr);
  const original = fs.readFileSync(f.dest, "utf8");
  const r2 = f.run();
  assert.equal(r2.status, 2, r2.stderr);
  assert.equal(fs.readFileSync(f.dest, "utf8"), original);
});

test("MongoDB lab script is isolated, synthetic and never raises the FCV", () => {
  const script = fs.readFileSync(
    path.resolve(__dirname, "../../scripts/ci/mongo-7-to-8-lab.sh"), "utf8"
  );
  assert.match(script, /--network none/);
  assert.match(script, /--ulimit nofile=65536:65536/);
  assert.match(script, /const docs=Array\.from\(\{length:1000\}/);
  assert.match(script, /mongodump --quiet --db qit356b/);
  assert.match(script, /mongorestore --quiet --archive --gzip/);
  assert.match(script, /FCV_STILL_7_0_NO_POINT_OF_NO_RETURN/);
  assert.doesNotMatch(script, /setFeatureCompatibilityVersion/);
  assert.ok(script.indexOf("trap cleanup EXIT") > script.indexOf("test ! -e \"$log\""));
  assert.match(script, /LAB_CLEANUP_INCOMPLETE/);
  assert.doesNotMatch(script, /docker system prune|docker compose down|--publish|-p 27017/);
});
