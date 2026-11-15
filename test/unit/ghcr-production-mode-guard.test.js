"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { phpAvailable, skipMessage } = require("../helpers/php");
const root = path.resolve(__dirname, "../..");
const guard = path.join(root, "scripts/ci/ghcr-production-mode-guard.sh");
const rollback = path.join(root, "scripts/ci/ghcr-local-rollback-override.sh");
const sha = "a".repeat(40);
const digest = "sha256:" + "b".repeat(64);
const appId = "sha256:" + "1".repeat(64);
const workerId = "sha256:" + "2".repeat(64);

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qit-e3b4b-mode-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const marker = path.join(dir, "marker.json");
  const script = path.join(dir, "guard.sh");
  const orig = fs.readFileSync(guard, "utf8");
  assert.match(orig, /state="\/www\/server\/app-update\/ghcr-production-mode\.json"/);
  fs.writeFileSync(
    script,
    orig.replace('state="/www/server/app-update/ghcr-production-mode.json"', 'state="' + marker + '"'),
    { mode: 0o700 }
  );
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const mockStat =
    '#!/bin/sh\nif [ "$1" = "-c" ] && [ "$2" = "%u:%a:%h" ]; then\n' +
    ' printf "%s\\n" "$' +
    '{MOCK_STAT_META:-0:600:1}"; exit 0;\n' +
    'fi\nexec /usr/bin/stat "$@"\n';
  fs.writeFileSync(path.join(bin, "stat"), mockStat, { mode: 0o755 });
  return {
    dir,
    marker,
    run(args = ["--source"], env = {}) {
      return spawnSync("bash", [script, ...args], {
        encoding: "utf8",
        env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH, ...env }
      });
    },
    write(data) {
      fs.writeFileSync(marker, JSON.stringify(data), { mode: 0o600 });
    }
  };
}
const valid = { schema_version: 1, mode: "ghcr", sha, digest, activation_complete: true };
test("guard syntax, fixed path, read-only and strict marker", () => {
  assert.equal(spawnSync("bash", ["-n", guard]).status, 0);
  const s = fs.readFileSync(guard, "utf8");
  assert.match(s, /0:600:1/);
  assert.match(s, /activation_complete/);
  assert.match(s, /php -r/);
  assert.doesNotMatch(s, /GHCR_MODE_STATE_FILE|--state-file|docker (?:build|pull|compose)|git reset|SERVER_SSH_KEY/);
});
test(
  "missing marker allows source mode, refuses GHCR and malformed arguments",
  { skip: !phpAvailable && skipMessage },
  t => {
    const f = fixture(t);
    assert.equal(f.run().status, 0);
    assert.notEqual(f.run(["--ghcr", sha, digest]).status, 0);
    assert.notEqual(f.run(["--activate"]).status, 0);
    assert.notEqual(f.run([]).status, 0);
  }
);
test(
  "valid GHCR marker denies source; requires same exact immutable identity",
  { skip: !phpAvailable && skipMessage },
  t => {
    const f = fixture(t);
    f.write(valid);
    assert.notEqual(f.run().status, 0);
    assert.equal(f.run(["--ghcr", sha, digest]).status, 0);
    assert.notEqual(f.run(["--ghcr", "f".repeat(40), digest]).status, 0);
    assert.notEqual(f.run(["--ghcr", sha, "sha256:" + "f".repeat(64)]).status, 0);
  }
);
test("invalid, symlinked, oversized and wrong-owner markers fail closed", { skip: !phpAvailable && skipMessage }, t => {
  const f = fixture(t);
  for (const bad of [
    {},
    { ...valid, activation_complete: false },
    { ...valid, mode: "source" },
    { ...valid, sha: "bad" },
    { ...valid, digest: "sha256:latest" }
  ]) {
    f.write(bad);
    assert.notEqual(f.run().status, 0);
    assert.notEqual(f.run(["--ghcr", sha, digest]).status, 0);
  }
  f.write(valid);
  for (const meta of ["1000:600:1", "0:644:1", "0:600:2"]) {
    assert.notEqual(f.run(["--ghcr", sha, digest], { MOCK_STAT_META: meta }).status, 0);
  }
  fs.writeFileSync(f.marker, "bad-json");
  assert.notEqual(f.run().status, 0);
  fs.writeFileSync(f.marker, "X".repeat(3000));
  assert.notEqual(f.run().status, 0);
  fs.rmSync(f.marker);
  const actual = path.join(f.dir, "real.json");
  fs.writeFileSync(actual, JSON.stringify(valid));
  fs.symlinkSync(actual, f.marker);
  assert.notEqual(f.run(["--source"]).status, 0);
  assert.notEqual(f.run(["--ghcr", sha, digest]).status, 0);
});
test("rollback overlay requires only local image IDs and does not overwrite files", t => {
  const f = fixture(t),
    out = path.join(f.dir, "rollback.yml");
  assert.equal(spawnSync("bash", ["-n", rollback]).status, 0);
  const args = ["--app-id", appId, "--worker-id", workerId, "--output", out];
  for (const x of [
    ["--app-id", "myapp:latest", "--worker-id", workerId, "--output", out],
    ["--app-id", appId, "--worker-id", "sha256:bad", "--output", out],
    ["--app-id", appId, "--worker-id", workerId, "--output", "relative.yml"]
  ])
    assert.notEqual(spawnSync("bash", [rollback, ...x]).status, 0);
  const ok = spawnSync("bash", [rollback, ...args], { encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(fs.statSync(out).mode & 0o777, 0o600);
  const body = fs.readFileSync(out, "utf8");
  assert.match(body, new RegExp(appId));
  assert.match(body, new RegExp(workerId));
  assert.equal((body.match(/build: !reset null/g) || []).length, 2);
  assert.equal((body.match(/pull_policy: never/g) || []).length, 3);
  assert.notEqual(spawnSync("bash", [rollback, ...args]).status, 0);
  assert.equal(fs.readFileSync(out, "utf8"), body);
});
test("real Docker Compose: local-ID rollback is no-build with unchanged DB and uploads", t => {
  if (spawnSync("docker", ["compose", "version"]).status !== 0) {
    t.skip("Docker unavailable");
    return;
  }
  const f = fixture(t),
    out = path.join(f.dir, "rollback.yml"),
    env = path.join(f.dir, ".env");
  assert.equal(spawnSync("bash", [rollback, "--app-id", appId, "--worker-id", workerId, "--output", out]).status, 0);
  fs.writeFileSync(
    env,
    [
      "MONGO_URI=mongodb://mongodb:27017/test?replicaSet=app-rs",
      "JWT_SECRET=ci-only",
      "TOTP_ENCRYPTION_KEY=ci-only",
      "APP_NAME=CI",
      "APP_URL=http://127.0.0.1:3000",
      "COMPOSE_PROJECT_NAME=quangitpro",
      "UPDATE_SSH_KEY_PATH=/tmp/fake-key",
      ""
    ].join("\n")
  );
  const config = files => {
    const args = [
      "compose",
      "--project-directory",
      root,
      "--env-file",
      env,
      ...files.flatMap(p => ["-f", p]),
      "config",
      "--format",
      "json"
    ];
    const r = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  const basePath = path.join(root, "docker-compose.yml");
  const b = config([basePath]),
    c = config([basePath, out]);
  for (const [svc, img] of Object.entries({ app: appId, "addon-permissions": appId, "vps-manager": workerId })) {
    assert.equal(c.services[svc].image, img);
    assert.equal("build" in c.services[svc], false);
    assert.deepEqual(c.services[svc].volumes, b.services[svc].volumes);
  }
  for (const svc of ["mongodb", "redis"]) assert.deepEqual(c.services[svc], b.services[svc]);
  assert.deepEqual(c.volumes, b.volumes);
  assert.deepEqual(c.services.app.ports, b.services.app.ports);
});
test("source-production dispatch checks guard before evaluating changed files", () => {
  const s = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  const shaGate = s.indexOf("Target is no longer the tip of main");
  const guardGate = s.indexOf('bash "$MODE_GUARD" --source');
  const changed = s.indexOf('PENDING_FILES="$(git diff');
  assert.ok(shaGate >= 0 && guardGate > shaGate && changed > guardGate);
  assert.match(s, /git show "\$QUANGIT_CI_VERIFIED_SHA:scripts\/ci\/ghcr-production-mode-guard\.sh"/);
  const m = s.match(/grep -Ev '([^']+)' \|\| true/);
  assert.ok(m);
  const filter = new RegExp(m[1]);
  for (const p of [
    "scripts/ci/ghcr-production-mode-guard.sh",
    "scripts/ci/ghcr-local-rollback-override.sh",
    "test/unit/ghcr-production-mode-guard.test.js"
  ])
    assert.equal(filter.test(p), true);
  assert.equal(filter.test("deploy.sh"), false);
});
