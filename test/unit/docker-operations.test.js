"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const updater = require("../../services/systemUpdates");
const service = require("../../services/dockerOperations");
const operations = require("../../models/DockerOperation");
const audit = require("../../services/audit");
const release = require("../../services/releaseIdentity");
const locks = require("../../services/operationLock");
const id = "a".repeat(64),
  requestId = "b".repeat(24),
  sha = "c".repeat(40);
const fixture = path.join(__dirname, "../fixtures/docker-operation-fixture.php");
const { phpAvailable, skipMessage } = require("../helpers/php");

function sandbox(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "d3-operation-"));
  fs.writeFileSync(path.join(dir, "state"), "exited");
  fs.writeFileSync(path.join(dir, "counter"), "0");
  const policy = {
    targets: [
      {
        containerId: id,
        name: "d3-worker",
        project: "d3-sandbox",
        service: "worker",
        actions: ["start", "stop", "restart"]
      }
    ]
  };
  fs.writeFileSync(path.join(dir, "policy.json"), JSON.stringify(policy));
  const run = (...args) =>
    JSON.parse(
      execFileSync("php", [fixture, ...args], {
        env: { ...process.env, D3_FIXTURE_DIR: dir },
        encoding: "utf8"
      })
    );
  try {
    return fn({ run, dir, policy });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
test("D3 allowlist SSH accepts only immutable target/receipt/actions", { skip: !phpAvailable && skipMessage }, () => {
  for (const value of [
    "docker-operation-preview " + id + " start",
    "docker-operation-execute " + requestId + " " + sha + " " + id + " restart",
    "docker-operation-receipt " + requestId
  ])
    assert(updater.allowed(value));
  for (const value of [
    "docker-operation-preview a restart",
    "docker-operation-preview " + id + " prune",
    "docker-operation-execute " + requestId + " " + sha + " " + id + " stop;id",
    "docker rm -f " + id,
    "docker-operation-receipt ../../etc/passwd"
  ])
    assert.equal(updater.allowed(value), false);
  assert.throws(() => service.valid(id, "prune"));
});

test(
  "D3 auto-discovers ordinary Compose services, explicit policy remains restrictive",
  { skip: !phpAvailable && skipMessage },
  () => {
    sandbox(({ run, dir, policy }) => {
      assert.equal(run("preview", "start").policy, "explicit");
      fs.unlinkSync(path.join(dir, "policy.json"));
      assert.equal(run("preview", "start").policy, "automatic");
      fs.writeFileSync(path.join(dir, "policy.json"), JSON.stringify({ ...policy, targets: [] }));
      assert.throws(() => run("preview", "start"));
    });
  }
);

test(
  "D3 critical targets remain denied until one-time approval; revoke and one-shot fail closed",
  { skip: !phpAvailable && skipMessage },
  () => {
    sandbox(({ run, dir }) => {
      fs.unlinkSync(path.join(dir, "policy.json"));
      fs.writeFileSync(path.join(dir, "project"), "quangitpro");
      assert.throws(() => run("preview", "start"), /critical_target_blocked/);
      assert.equal(run("approval", "grant").status, "approved");
      const preview = run("preview", "start");
      assert.equal(preview.critical, true);
      assert.equal(preview.policy, "approved");
      assert.equal(run("approval", "grant").status, "approved");
      const approvals = JSON.parse(fs.readFileSync(path.join(dir, "approvals.json"), "utf8"));
      assert.equal(approvals.targets.length, 1, "idempotent grant");
      assert.equal(approvals.targets[0].project, "quangitpro");
      fs.writeFileSync(path.join(dir, "id"), "f".repeat(64));
      assert.equal(run("preview", "start").policy, "approved", "approval survives immutable container ID change");
      assert.equal(run("approval", "revoke").status, "revoked");
      assert.throws(() => run("preview", "start"), /critical_target_blocked/);
      fs.writeFileSync(path.join(dir, "one-shot"), "");
      assert.throws(() => run("approval", "grant"), /one_shot_blocked/);
      fs.unlinkSync(path.join(dir, "one-shot"));
      fs.unlinkSync(path.join(dir, "project"));
      fs.writeFileSync(path.join(dir, "service"), "app");
      assert.throws(() => run("preview", "start"), /critical_target_blocked/);
      fs.writeFileSync(path.join(dir, "service"), "worker");
      fs.writeFileSync(path.join(dir, "project"), "");
      assert.throws(() => run("preview", "start"), /operation_not_allowlisted/);
    });
  }
);

test("D3 approvals require admin, audit, host SHA and fixed SSH command; no Docker command in approval", async t => {
  const user = { _id: requestId, role: "admin" };
  const req = { user };
  await assert.rejects(
    service.approval({ user: { role: "user" } }, { containerId: id, mode: "grant", confirmed: true }),
    error => error.statusCode === 403
  );
  await assert.rejects(
    service.approval(req, { containerId: id, mode: "remove", confirmed: true }),
    error => error.statusCode === 400
  );
  const approved = "docker-operation-approval " + id + " " + sha + " grant";
  assert.equal(updater.allowed(approved), true);
  assert.equal(updater.allowed("docker-operation-approval " + id + " " + sha + " revoke"), true);
  assert.equal(updater.allowed(approved + ";exit"), false);
  assert.equal(updater.allowed("docker-operation-approval " + id + " " + sha + " update"), false);
  t.mock.method(release, "current", () => ({ releaseSha: sha }));
  t.mock.method(updater, "available", async () => true);
  t.mock.method(locks, "run", async (_name, fn) => fn({ assert() {} }));
  const commands = [];
  t.mock.method(updater, "run", async command => {
    commands.push(command);
    return { status: "approved", host: "fixture", project: "quangitpro", service: "app" };
  });
  t.mock.method(audit, "record", async () => null);
  await assert.rejects(
    service.approval(req, { containerId: id, mode: "grant", confirmed: true }),
    error => error.statusCode === 503
  );
  assert.deepEqual(commands, [], "audit fails closed before contacting host");
  audit.record.mock.mockImplementation(async () => ({ _id: requestId }));
  const result = await service.approval(req, { containerId: id, mode: "grant", confirmed: true });
  assert.equal(result.status, "approved");
  assert.deepEqual(commands, [approved]);
});

test(
  "D3 policy approval endpoint requires recent-auth; UI uses the shared Metronic confirmation",
  { skip: !phpAvailable && skipMessage },
  () => {
    const routes = fs.readFileSync(path.join(__dirname, "../../routers/dockerInventory.js"), "utf8");
    const frontend = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin-docker-operations.js"), "utf8");
    const inventory = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin-docker.js"), "utf8");
    assert.match(routes, /"\/operations\/approval",\s*recentAuth/);
    assert.match(frontend, /await App\.confirm/);
    assert.match(frontend, /await App\.ensureRecentAuth/);
    assert.match(frontend, /confirmed: true/);
    assert.match(frontend, /async function approval/);
    assert.match(inventory, /docker_operate\.approve/);
    assert.match(inventory, /docker_operate\.revoke/);
  }
);

test(
  "D3 fake host start/stop/restart only once per receipt, survives request replay",
  { skip: !phpAvailable && skipMessage },
  () => {
    sandbox(({ run, dir }) => {
      const preview = run("preview", "start");
      assert.equal(preview.host.length > 0, true);
      assert.equal(preview.project, "d3-sandbox");
      assert.equal(preview.critical, false);
      const first = run("execute", requestId, "start");
      assert.equal(first.status, "succeeded");
      assert.equal(run("execute", requestId, "start").status, "succeeded");
      assert.equal(run("receipt", requestId).status, "succeeded");
      assert.equal(fs.readFileSync(path.join(dir, "counter"), "utf8"), "1");
      assert.equal(run("execute", "d".repeat(24), "restart").status, "succeeded");
      assert.equal(run("execute", "e".repeat(24), "stop").status, "succeeded");
      assert.equal(fs.readFileSync(path.join(dir, "counter"), "utf8"), "3");
      assert.equal(fs.readFileSync(path.join(dir, "state"), "utf8"), "exited");
      assert.throws(() => run("preview", "stop"));
    });
  }
);

test(
  "D3 immutable host policy blocks recreated, critical and init containers",
  { skip: !phpAvailable && skipMessage },
  () => {
    sandbox(({ run, dir, policy }) => {
      policy.targets[0].containerId = "f".repeat(64);
      fs.writeFileSync(path.join(dir, "policy.json"), JSON.stringify(policy));
      assert.throws(() => run("preview", "start"));
      policy.targets[0].containerId = id;
      policy.targets[0].project = "quangitpro";
      fs.writeFileSync(path.join(dir, "policy.json"), JSON.stringify(policy));
      assert.throws(() => run("preview", "start"));
    });
  }
);

test(
  "D3 replay status always unknown if receipt interrupted, never re-executes",
  { skip: !phpAvailable && skipMessage },
  () => {
    sandbox(({ run, dir }) => {
      fs.writeFileSync(
        path.join(dir, requestId + ".json"),
        JSON.stringify({
          requestId,
          containerId: id,
          action: "start",
          status: "running"
        })
      );
      assert.equal(run("receipt", requestId).status, "unknown");
      assert.equal(run("execute", requestId, "start").status, "unknown");
      assert.equal(fs.readFileSync(path.join(dir, "counter"), "utf8"), "0");
    });
  }
);

test("D3 preview and execute require a strict admin + explicit grant and confirmed true", async t => {
  const user = { role: "admin", _id: requestId };
  const req = { user };
  await assert.rejects(
    service.prepare({ user: { role: "user" } }, { containerId: id, action: "start" }),
    e => e.statusCode === 403
  );
  await assert.rejects(service.prepare(req, { containerId: id, action: "rm" }), e => e.statusCode === 400);
  t.mock.method(operations, "findOne", () => ({
    lean: async () => ({
      _id: requestId,
      owner: requestId,
      status: "prepared",
      releaseSha: sha,
      expiresAt: new Date(Date.now() + 300000),
      action: "start",
      preview: { containerId: id }
    })
  }));
  await assert.rejects(service.execute(req, requestId, { confirmed: false }), e => e.statusCode === 400);
});

test("D3 pre-execution audit failure prevents host command", async t => {
  const req = { user: { role: "admin", _id: requestId } };
  t.mock.method(release, "current", () => ({ releaseSha: sha }));
  t.mock.method(updater, "available", async () => true);
  let commands = [];
  t.mock.method(updater, "run", async command => {
    commands.push(command);
    return {
      containerId: id,
      action: "start",
      host: "test-host",
      name: "d3-worker",
      project: "d3-sandbox",
      service: "worker",
      state: "exited",
      checkedAt: new Date().toISOString(),
      impact: "service_interruption"
    };
  });
  t.mock.method(operations, "create", async doc => ({
    _id: requestId,
    ...doc,
    toObject() {
      return this;
    }
  }));
  t.mock.method(operations, "deleteOne", async () => ({}));
  t.mock.method(audit, "record", async () => null);
  await assert.rejects(service.prepare(req, { containerId: id, action: "start" }), e => e.statusCode === 503);
  assert.equal(commands.length, 1);
  assert(commands[0].startsWith("docker-operation-preview"));
  assert.equal(
    commands.some(command => command.includes("execute")),
    false
  );
});

test(
  "D3 UI uses App.confirm and recent-auth before POST execute, no direct docker shell",
  { skip: !phpAvailable && skipMessage },
  () => {
    const frontend = fs.readFileSync(path.join(__dirname, "../../admin-assets/js/admin-docker-operations.js"), "utf8");
    const host = fs.readFileSync(path.join(__dirname, "../../scripts/docker-operation.php"), "utf8");
    assert.match(frontend, /await App\.confirm/);
    assert.match(frontend, /await App\.ensureRecentAuth/);
    assert.match(frontend, /textContent\s*=/);
    assert.doesNotMatch(frontend, /innerHTML|docker\s+rm|docker\s+prune/);
    assert.match(host, /policy\.json/);
    assert.match(host, /writeJson\(\$file, \$receipt\)/);
    assert.match(host, /quangit-deploy\.lock/);
  }
);
