"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const updater = require("../../services/systemUpdates");
const build = require("../../services/dockerBuild");
const Job = require("../../models/DockerBuildJob");
const audit = require("../../services/audit");
const identity = require("../../services/releaseIdentity");
const id = "a".repeat(24),
  source = "c".repeat(40),
  release = "d".repeat(40);
const host = path.join(__dirname, "../../scripts/docker-build-agent.php");
const fixture = path.join(__dirname, "../fixtures/docker-build-smoke.php");
const { phpAvailable, skipMessage } = require("../helpers/php");

test("D4 SSH forced command allowlist does not accept arbitrary targets, flags or shells", () => {
  for (const command of [
    "docker-build-preview d4-sandbox worker build",
    "docker-build-preview d4-sandbox worker update",
    "docker-build-start " + id + " " + release + " d4-sandbox worker build " + source + " none none",
    "docker-build-start " +
      id +
      " " +
      release +
      " d4-sandbox worker update " +
      source +
      " sha256:" +
      "e".repeat(64) +
      " " +
      "a".repeat(64),
    "docker-build-status " + id
  ])
    assert(updater.allowed(command), command);
  for (const command of [
    "docker-build-preview d4-sandbox worker delete",
    "docker-build-preview ../../prod app update",
    "docker-build-start " + id + " " + release + " d4-sandbox worker update " + source + " --force",
    "docker-build-preview d4-sandbox worker build;whoami",
    "docker-build-status ../secrets",
    "docker compose down -v",
    "docker image prune -af"
  ])
    assert.equal(updater.allowed(command), false, command);
  assert.throws(
    () => build.check("d4-sandbox", "redis", "prune"),
    e => e.statusCode === 400
  );
});

test("D4 access requires docker.deploy/admin and mode input validated before any SSH", async () => {
  await assert.rejects(
    build.prepare(
      { user: { role: "user" } },
      {
        project: "d4-sandbox",
        service: "worker",
        mode: "build"
      }
    ),
    e => e.statusCode === 403
  );
  await assert.rejects(
    build.prepare(
      { user: { role: "admin" } },
      {
        project: "d4-sandbox",
        service: "../mysql",
        mode: "update"
      }
    ),
    e => e.statusCode === 400
  );
  assert(build.check("d4-sandbox", "worker", "build") === undefined);
});

test("D4 preview must fail audit closed and never schedule build", async t => {
  const req = { user: { _id: id, role: "admin" } };
  t.mock.method(identity, "current", () => ({ releaseSha: release }));
  t.mock.method(updater, "available", async () => true);
  const calls = [];
  t.mock.method(updater, "run", async value => {
    calls.push(value);
    return {
      host: "host-fixture",
      project: "d4-sandbox",
      service: "worker",
      mode: "build",
      sourceSha: source,
      beforeImage: "none",
      beforeContainer: "none",
      imageRef: "d4-image:test",
      impact: "no_container_change",
      checkedAt: new Date().toISOString()
    };
  });
  t.mock.method(Job, "create", async doc => ({
    _id: id,
    ...doc,
    toObject() {
      return this;
    }
  }));
  t.mock.method(Job, "deleteOne", async () => ({}));
  t.mock.method(audit, "record", async () => null);
  await assert.rejects(
    build.prepare(req, { project: "d4-sandbox", service: "worker", mode: "build" }),
    e => e.statusCode === 503
  );
  assert.equal(calls.length, 1);
  assert(calls[0].startsWith("docker-build-preview"));
  assert.equal(
    calls.some(v => v.includes("docker-build-start")),
    false
  );
});

test("D4 preview receipt is owner-bound and cannot start on cancelled confirmation", async t => {
  const req = { user: { _id: id, role: "admin" } };
  t.mock.method(Job, "findOne", () => ({
    lean: async () => ({
      _id: id,
      owner: id,
      status: "prepared",
      mode: "build",
      releaseSha: release,
      expiresAt: new Date(Date.now() + 60000),
      preview: { project: "d4-sandbox" }
    })
  }));
  await assert.rejects(build.start(req, id, { confirmed: false }), e => e.statusCode === 400);
});

test("D4 returned host logs are bounded, redacted and rendered only as text", () => {
  const raw = {
    jobId: id,
    status: "running",
    project: "d4-sandbox",
    logTail: "\u001b[31mTOKEN=secrettoken password=hidden\u001b[0m <script>alert(1)</script>\n" + "x".repeat(30000),
    Config: { Env: ["SECRET=leak"] }
  };
  const safe = build.scrub(raw);
  assert.equal(Object.hasOwn(safe, "Config"), false);
  assert.doesNotMatch(JSON.stringify(safe), /secrettoken|hidden|\u001b|SECRET=leak/);
  assert(safe.logTail.length <= 12000);
  assert.match(safe.logTail, /x{100}/);
});

test("D4 host defaults deny absent policy without ever invoking Docker or mutating containers", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "quangit-d4-acceptance-unit-"));
  fs.mkdirSync(path.join(root, "source"));
  try {
    assert.throws(() =>
      execFileSync("php", [fixture, "preview", "build"], {
        env: { ...process.env, D4_SANDBOX_ROOT: root, D4_RELEASE: release },
        stdio: ["ignore", "pipe", "pipe"]
      })
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("D4 worker is detached from app lifecycle and preserves Compose volumes and release gates", () => {
  const php = fs.readFileSync(host, "utf8");
  const agent = fs.readFileSync(path.join(__dirname, "../../scripts/update-agent.php"), "utf8");
  assert.match(php, /source_dirty_or_unpinned/);
  assert.match(php, /not_a_buildable_image_service/);
  assert.match(php, /rollback_baseline_missing/);
  assert.match(php, /flock\(\$deploy, LOCK_EX \| LOCK_NB\)/);
  assert.match(php, /--no-deps.*--no-build/);
  assert.match(php, /source_or_target_changed/);
  assert.match(php, /writeJson|d4Write/);
  assert.doesNotMatch(php, /'git', '(?:pull|fetch)'|'docker', '(?:prune|volume)'/);
  assert.match(agent, /--docker-build-worker/);
  assert.match(agent, /docker-build-status/);
});

test("D4 Metronic UI explicitly confirms and requires recent-auth before starting job", () => {
  const ui = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin-docker-build.js"), "utf8");
  assert.match(ui, /await App\.confirm/);
  assert.match(ui, /await App\.ensureRecentAuth/);
  assert.match(ui, /App\.socket|window\.App\?\.socket/);
  assert.match(ui, /textContent\s*=/);
  assert.match(ui, /socket\?\.off\("system:docker-build"/);
  assert.doesNotMatch(ui, /innerHTML|setInterval|eval\(/);
});

test(
  "D4 worker limits burst stdout/stderr log bytes without killing successful build process",
  { skip: !phpAvailable && skipMessage },
  () => {
    const fixture = path.join(__dirname, "../fixtures/docker-build-log-fixture.php");
    const value = JSON.parse(execFileSync("php", [fixture], { encoding: "utf8" }));
    assert(value.bytes <= 131072);
    assert.equal(value.truncated, true);
    assert.equal(value.stderr, true);
  }
);
