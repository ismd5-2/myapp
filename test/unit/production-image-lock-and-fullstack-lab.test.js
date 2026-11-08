"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const cli = path.resolve(__dirname, "../../scripts/ci/production-oci-image-lock.py");
const fakeRelease = "f".repeat(40);
const digest = char => "sha256:" + char.repeat(64);

function fixtureLock() {
  function entry(registry, idchar, manifestchar, version) {
    return {
      oci_ref: registry + "@" + digest(manifestchar),
      oci_config_digest: digest(idchar),
      docker_image_id: digest(idchar),
      platform: "linux/amd64",
      runtime_version: version
    };
  }
  const app = entry("ghcr.io/example/quangit", "a", "b", fakeRelease);
  const mongo = entry("docker.io/library/mongo", "c", "d", "7.0.45");
  const redis = entry("docker.io/library/redis", "e", "f", "8.10.3");
  mongo.docker_image_id = digest("d");
  redis.docker_image_id = digest("f");
  return {
    schema_version: 2, release_sha: fakeRelease,
    images: {
      app, "vps-manager": structuredClone(app),
      mongodb: mongo,
      redis
    }
  };
}

function fixtureInventory(lock = fixtureLock()) {
  return Object.fromEntries(
    Object.entries(lock.images).map(([name, entry]) => [name, {
      image_id: entry.docker_image_id,
      descriptor_digest: ["mongodb","redis"].includes(name) ? entry.oci_ref.split("@")[1] : null,
      health: "healthy",
      runtime_version: entry.runtime_version,
      platform: entry.platform
    }])
  );
}

function harness(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit356c-image-lock-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "lock.json");
  const inventoryFile = path.join(dir, "inventory.json");
  function run(lock = fixtureLock(), inventory = null) {
    fs.writeFileSync(file, JSON.stringify(lock), { mode: 0o600 });
    if (inventory !== null) {
      fs.writeFileSync(inventoryFile, JSON.stringify(inventory), { mode: 0o600 });
    }
    const args = [cli, "--lock", file];
    if (inventory === null) args.push("--validate-only");
    else args.push("--fixture-inventory", inventoryFile);
    return spawnSync("python3", args, { encoding: "utf8", timeout: 7000 });
  }
  return { run };
}

test("a structurally valid lock with distinct OCI and config digests is accepted offline", t => {
  const f = harness(t), result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /registry NOT verified/);
});

test("image lock and healthy container inventory match offline", t => {
  const f = harness(t), lock = fixtureLock(), result = f.run(lock, fixtureInventory(lock));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /offline runtime identity fixture/);
});

test("OCI config digest must differ from OCI index digest", t => {
  const f = harness(t), lock = fixtureLock();
  lock.images.mongodb.oci_config_digest = lock.images.mongodb.oci_ref.split("@")[1];
  const r = f.run(lock);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /config digest cannot equal OCI/);
});

test("reject invalid/tag-only/missing image locks and unsanctioned DB majors", t => {
  const f = harness(t);
  const mutations = [
    ["floating tag", lock => lock.images.app.oci_ref = "ghcr.io/example/quangit:latest"],
    ["missing registry", lock => lock.images.mongodb.oci_ref = digest("a")],
    ["unexpected Mongo major", lock => lock.images.mongodb.runtime_version = "8.3.13"],
    ["invalid release", lock => lock.release_sha = "short"],
    ["mismatched worker image", lock => lock.images["vps-manager"].oci_config_digest = digest("9")],
    ["mismatched worker SHA", lock => lock.images["vps-manager"].runtime_version = "0".repeat(40)],
    ["missing service", lock => delete lock.images.redis],
    ["unknown service", lock => lock.images.smtp = structuredClone(lock.images.app)],
    ["unsupported platform", lock => lock.images.mongodb.platform = "windows/amd64"],
    ["missing config digest", lock => delete lock.images.redis.oci_config_digest],
    ["MongoDB and Redis same image ID", lock => lock.images.redis.docker_image_id = lock.images.mongodb.docker_image_id]
  ];
  for (const [name, mutate] of mutations) {
    const lock = fixtureLock();
    mutate(lock);
    const r = f.run(lock);
    assert.equal(r.status, 2, name + " must fail-closed");
    assert.match(r.stderr, /^BLOCKED:/, name);
  }
});

test("unhealthy or changed images are rejected during inventory checks", t => {
  const f = harness(t);
  const lock = fixtureLock();
  const changes = [
    ["unhealthy", i => { i.mongodb.health = "unhealthy"; }],
    ["image config changed", i => { i.app.image_id = digest("1"); }],
    ["runtime mongod mismatch", i => { i.mongodb.runtime_version = "8.0.34"; }],
    ["wrong platform", i => { i.redis.platform = "linux/arm64"; }],
    ["wrong containerd descriptor", i => { i.mongodb.descriptor_digest = digest("1"); }],
    ["missing worker", i => { delete i["vps-manager"]; }]
  ];
  for (const [label, modify] of changes) {
    const inventory = fixtureInventory(lock);
    modify(inventory);
    const result = f.run(lock, inventory);
    assert.equal(result.status, 2, label + " must be rejected");
    assert.match(result.stderr, /^BLOCKED:/);
  }
});

test("isolated rollout script has hard isolation, no published ports and safe scoped cleanup", () => {
  const script = fs.readFileSync(path.resolve(__dirname, "../../scripts/ci/isolated-fullstack-rollout-lab.sh"), "utf8");
  assert.match(script, /QIT_LAB_EXPECT_HOST/);
  assert.match(script, /"internal":True/);
  assert.match(script, /--pull never/);
  assert.match(script, /test ! -e "\$dir"/);
  assert.match(script, /"ports" not in x/);
  assert.match(script, /INTERNAL_NETWORK_NO_PUBLISHED_PORTS_PASS/);
  assert.match(script, /SYNTHETIC_UPLOAD_VOLUME_PERSISTENCE_PASS/);
  assert.match(script, /SYNTHETIC_DB_REDIS_PERSISTENCE_PASS/);
  assert.match(script, /LAB_FULL_STACK_APP_WORKER_MONGO_REDIS_ROLLOUT_ROLLBACK_PASS/);
  assert.match(script, /ISOLATED_STACK_CLEANUP_PASS/);
  assert.doesNotMatch(script, /docker system prune|docker compose down -v|--publish|-p 27017|quangit\.pro\/api/);
});

test("portable production Compose review example contains placeholders and no private runtime values", () => {
  const location = path.resolve(__dirname, "../../docs/examples/quangit-production-portable.review.json");
  const source = fs.readFileSync(location, "utf8");
  const j = JSON.parse(source);
  assert.equal(j.name, "quangitpro");
  assert.deepEqual(Object.keys(j.services).sort(), ["app","mongodb","redis","vps-manager"]);
  assert.equal(Object.values(j.services).reduce((n,x)=>n+Object.keys(x.environment||{}).length,0),137);
  for (const [name,service] of Object.entries(j.services)) {
    assert.match(service.image, /^\$\{QUANGIT_[A-Z_]+:\?required\}$/);
    for (const [key,value] of Object.entries(service.environment || {})) {
      assert.equal(value,"${"+key+":?required}",name+" "+key);
    }
  }
  assert.deepEqual(j.services.mongodb.ulimits.nofile,{soft:65536,hard:65536});
  assert.ok(j.volumes.mongodb_data && j.volumes.redis_data);
  for (const forbidden of ["-----BEGIN","Bearer ","103.173.226.136","54.251.95.15","/www/server/app-update/id_ed25519","/root/quangit-migration-"]) {
    assert.equal(source.includes(forbidden),false);
  }
});
