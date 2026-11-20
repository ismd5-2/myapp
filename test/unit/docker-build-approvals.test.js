"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const updater = require("../../services/systemUpdates");
const build = require("../../services/dockerBuild");
const identity = require("../../services/releaseIdentity");
const audit = require("../../services/audit");
const locks = require("../../services/operationLock");

const sha = "d".repeat(40);
const fixture = path.join(__dirname, "../fixtures/docker-build-smoke.php");
const { phpAvailable, skipMessage } = require("../helpers/php");

function sandbox(fn) {
  const root = path.join(
    os.tmpdir(),
    "quangit-d4-acceptance-approval-" + require("node:crypto").randomBytes(8).toString("hex")
  );
  fs.mkdirSync(root);
  const source = path.join(root, "source");
  const bin = path.join(root, "bin");
  fs.mkdirSync(source);
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(source, "compose.yml"),
    "services:\n  worker:\n    build: .\n    image: qa-worker:smoke\n    healthcheck:\n      test: ['CMD', 'true']\n"
  );
  fs.writeFileSync(path.join(source, "Dockerfile"), "FROM scratch\n");
  for (const args of [
    ["init", "-q"],
    ["config", "user.email", "qa@example.invalid"],
    ["config", "user.name", "QA"],
    ["add", "."],
    ["commit", "-qm", "test source"]
  ])
    execFileSync("git", args, { cwd: source });
  const mock = {
    services: {
      worker: { build: { context: source }, image: "qa-worker:smoke", healthcheck: { test: ["CMD", "true"] } }
    }
  };
  fs.writeFileSync(
    path.join(bin, "docker"),
    "#!/bin/sh\n" +
      'if [ "$1" = "compose" ]; then printf "%s\\n" ' +
      "'" +
      JSON.stringify(mock) +
      "'" +
      "; exit 0; fi\n" +
      "echo DISALLOWED_DOCKER_COMMAND >&2; exit 12\n",
    { mode: 0o755 }
  );
  const run = (...args) =>
    JSON.parse(
      execFileSync("php", [fixture, ...args], {
        env: { ...process.env, D4_SANDBOX_ROOT: root, D4_RELEASE: sha, PATH: bin + ":" + process.env.PATH },
        encoding: "utf8"
      })
    );
  try {
    fn({ run, root, source });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("D4 forced command approval allows only typed project/service/mode/release/action", () => {
  assert(updater.allowed("docker-build-approval d4-sandbox worker build " + sha + " grant"));
  assert(updater.allowed("docker-build-approval d4-sandbox worker update " + sha + " revoke"));
  for (const cmd of [
    "docker-build-approval d4-sandbox worker build " + sha + " grant;id",
    "docker-build-approval ../prod app update " + sha + " grant",
    "docker-build-approval d4-sandbox worker prune " + sha + " grant",
    "docker-build-approval d4-sandbox worker build " + sha + " remove"
  ])
    assert.equal(updater.allowed(cmd), false);
});

test(
  "D4 host persists verified Git/Compose approval without Docker changes; revoke is scoped",
  { skip: !phpAvailable && skipMessage },
  () => {
    sandbox(({ run, root }) => {
      assert.throws(() => run("policy", "build"), /Command failed/);
      assert.equal(run("approval", "build", "grant").status, "approved");
      assert.equal(run("policy", "build").imageRef, "qa-worker:smoke");
      assert.throws(() => run("policy", "update"), /Command failed/);
      assert.equal(run("approval", "update", "grant").status, "approved");
      assert.equal(run("policy", "update").service, "worker");
      const config = path.join(root, "state/docker-build/approvals.json");
      assert.equal(fs.statSync(config).mode & 0o777, 0o600);
      assert.equal(JSON.parse(fs.readFileSync(config, "utf8")).targets.length, 1);
      assert.equal(run("approval", "update", "revoke").status, "revoked");
      assert.equal(run("policy", "build").project, "d4-sandbox");
      assert.throws(() => run("policy", "update"), /Command failed/);
      assert.equal(run("approval", "build", "revoke").status, "revoked");
      assert.throws(() => run("policy", "build"), /Command failed/);
    });
  }
);

test(
  "D4 managed approvals refuse invalid source, manual policy override, dirty code and image change",
  { skip: !phpAvailable && skipMessage },
  () => {
    sandbox(({ run, root, source }) => {
      const policy = path.join(root, "state/docker-build/policy.json");
      fs.mkdirSync(path.dirname(policy), { recursive: true });
      fs.writeFileSync(policy, JSON.stringify({ targets: [] }));
      assert.throws(() => run("approval", "build", "grant"), /Command failed/);
      fs.unlinkSync(policy);
      fs.writeFileSync(path.join(source, "dirty.txt"), "not committed");
      assert.throws(() => run("approval", "build", "grant"), /Command failed/);
      fs.unlinkSync(path.join(source, "dirty.txt"));
      assert.equal(run("approval", "build", "grant").status, "approved");
      const approved = JSON.parse(fs.readFileSync(path.join(root, "state/docker-build/approvals.json"), "utf8"));
      assert.equal(approved.targets[0].allowUpdate, false);
    });
  }
);

test("D4 approval API is admin-only, requires affirmative confirmation and audit before host", async t => {
  await assert.rejects(
    build.approval(
      { user: { role: "user" } },
      { project: "d4-sandbox", service: "worker", mode: "build", action: "grant", confirmed: true }
    ),
    error => error.statusCode === 403
  );
  const req = { user: { _id: "a".repeat(24), role: "admin" } };
  await assert.rejects(
    build.approval(req, { project: "d4-sandbox", service: "worker", mode: "build", action: "grant", confirmed: false }),
    error => error.statusCode === 400
  );
  t.mock.method(identity, "current", () => ({ releaseSha: sha }));
  t.mock.method(updater, "available", async () => true);
  t.mock.method(locks, "run", async (_name, fn) => fn({ assert() {} }));
  const called = [];
  t.mock.method(updater, "run", async cmd => {
    called.push(cmd);
    return { status: "approved", host: "sandbox", project: "d4-sandbox", service: "worker", mode: "build" };
  });
  t.mock.method(audit, "record", async () => null);
  const body = { project: "d4-sandbox", service: "worker", mode: "build", action: "grant", confirmed: true };
  await assert.rejects(build.approval(req, body), e => e.statusCode === 503);
  assert.deepEqual(called, []);
  audit.record.mock.mockImplementation(async () => ({ _id: "a".repeat(24) }));
  assert.equal((await build.approval(req, body)).status, "approved");
  assert.deepEqual(called, ["docker-build-approval d4-sandbox worker build " + sha + " grant"]);
});

test("D4 admin UI uses recent auth, confirmation and preserves production release gate", () => {
  const router = fs.readFileSync(path.join(__dirname, "../../routers/dockerInventory.js"), "utf8");
  const ui = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin-docker-build.js"), "utf8");
  const inventory = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin-docker.js"), "utf8");
  assert.match(router, /"\/build\/approval",\s*recentAuth/);
  assert.match(ui, /async function approval/);
  assert.match(ui, /await App\.confirm/);
  assert.match(ui, /await App\.ensureRecentAuth/);
  assert.match(ui, /confirmed: true/);
  assert.match(inventory, /item\.project !== "quangitpro"/);
  assert.match(inventory, /docker_build\.approve_build/);
  assert.match(inventory, /docker_build\.revoke_update/);
});
