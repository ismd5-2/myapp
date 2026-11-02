"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict"),
  mongoose = require("mongoose");
// Dedicated test database; never operate on an externally selected runtime database.
const uri = process.env.VPS_TEST_MONGO_URI;
const enabled = Boolean(uri);
if (uri && !/\/vps_lifecycle_test(?:[?]|$)/.test(uri)) throw new Error("dedicated_vps_test_database_required");
process.env.TOTP_ENCRYPTION_KEY ||= "a".repeat(64);
process.env.CACHE_DRIVER = "memory";
process.env.REALTIME_DRIVER = "memory";
const Cluster = require("../../models/VpsCluster"),
  Node = require("../../models/VpsNode"),
  Op = require("../../models/VpsOperation"),
  Event = require("../../models/VpsEvent");
const fleet = require("../../services/vpsFleet"),
  crypto = require("../../services/secretCrypto");
const worker = require("../../services/vpsWorker");
const actor = new mongoose.Types.ObjectId(),
  req = { user: { _id: actor, role: "admin" }, get: () => "test", ip: "127.0.0.1" };
const input = {
  label: "Isolated test",
  address: "192.0.2.10",
  port: 22,
  username: "root",
  fingerprint: "SHA256:" + "a".repeat(43),
  password: "test-password-private",
  sudoPassword: "test-sudo-private"
};
test.before(async () => {
  if (!enabled) return;
  await mongoose.connect(uri);
  await Promise.all([Cluster.init(), Node.init(), Op.init(), Event.init()]);
});
test.beforeEach(async () => {
  if (enabled)
    await Promise.all([Cluster.deleteMany({}), Node.deleteMany({}), Op.deleteMany({}), Event.deleteMany({})]);
});
test.after(async () => {
  if (enabled) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
test(
  "concurrent enrollment requests produce one durable node and one operation, never expose credentials",
  { skip: !enabled },
  async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () => fleet.create(req, input, "identical_request_1234567890"))
    );
    assert.equal(new Set(results.map(x => x.id)).size, 1);
    assert.equal(await Node.countDocuments(), 1);
    assert.equal(await Op.countDocuments(), 1);
    const node = await Node.findOne().select("+connectionEncrypted +intent").lean();
    assert.equal(node.intent, null);
    assert.ok(!node.connectionEncrypted.includes(input.password));
    const credentials = JSON.parse(crypto.decrypt(node.connectionEncrypted));
    assert.equal(credentials.bootstrap.sudoPassword, input.sudoPassword);
    const snapshot = JSON.stringify(await fleet.snapshot());
    for (const secret of [input.password, input.sudoPassword, "PRIVATE KEY", node.connectionEncrypted])
      assert.ok(!snapshot.includes(secret));
  }
);
test("persisted enrollment intent is recovered after a coordinator failure", { skip: !enabled }, async () => {
  const op = await fleet.create(req, input, "recovered_request_1234567890");
  const previous = await Op.findById(op.id).lean();
  await Op.deleteOne({ _id: op.id });
  await Node.updateOne({}, { $set: { intent: { requestKey: previous.requestKey, action: "add", actor } } });
  await fleet.recoverIntents();
  assert.equal(await Op.countDocuments(), 1);
  assert.equal((await Node.findOne().select("+intent").lean()).intent, null);
});
test(
  "expired bootstrap secrets are purged without deleting the restricted managed transport",
  { skip: !enabled },
  async () => {
    await fleet.create(req, input, "expiry_request_1234567890");
    await Node.updateOne({}, { $set: { bootstrapExpiresAt: new Date(Date.now() - 1000) } });
    await fleet.purgeCredentials();
    const node = await Node.findOne().select("+connectionEncrypted").lean();
    const credentials = JSON.parse(crypto.decrypt(node.connectionEncrypted));
    assert.equal(credentials.bootstrap, undefined);
    assert.ok(credentials.managed.privateKey.includes("PRIVATE KEY"));
    assert.equal(node.bootstrapExpiresAt, null);
  }
);
test(
  "edit uses revision compare-and-swap and request replay returns its durable rebuild",
  { skip: !enabled },
  async () => {
    const first = await fleet.create(req, input, "edit_source_request_1234567890");
    await Op.updateOne({ _id: first.id }, { $set: { state: "succeeded" } });
    const node = await Node.findOne().lean();
    const edit = { revision: node.revision, label: "Changed", rebuild: true };
    const result = await fleet.edit(req, String(node._id), edit, "edit_request_1234567890");
    const replay = await fleet.edit(req, String(node._id), edit, "edit_request_1234567890");
    assert.equal(result.id, replay.id);
    assert.equal((await Node.findOne().lean()).revision, node.revision + 1);
    await assert.rejects(fleet.edit(req, String(node._id), edit, "different_request_1234567890"));
  }
);
test(
  "cluster lease prevents two coordinators from claiming work and expiry enables recovery",
  { skip: !enabled },
  async () => {
    await fleet.create(req, input, "lease_request_1234567890");
    const results = await Promise.all([worker.claim(), worker.claim()]);
    assert.equal(results.filter(Boolean).length, 1);
    const first = results.find(Boolean);
    await Cluster.updateOne({}, { $set: { leaseUntil: new Date(0) } });
    await Op.updateOne({ _id: first.job._id }, { $set: { leaseUntil: new Date(0) } });
    const recovered = await worker.claim();
    assert.equal(String(recovered.job._id), String(first.job._id));
    assert.ok(recovered.fence > first.fence);
  }
);
test("event journal is bounded, reports gaps, and redacts credentials", { skip: !enabled }, async () => {
  const job = await fleet.create(req, input, "events_request_1234567890");
  await Op.updateOne({ _id: job.id }, { $set: { sequence: 600 } });
  await fleet.append(job.id, "bootstrap", "installing", { message: "password=do-not-expose" });
  const page = await fleet.events(job.id, 1, 10);
  assert.equal(page.gap, true);
  assert.equal(page.items[0].sequence, 601);
  assert.ok(!JSON.stringify(page).includes("do-not-expose"));
  const retained = await Event.findOne({ operation: job.id }).lean();
  assert.ok(retained.expiresAt > new Date(Date.now() + 29 * 86400000));
  assert.ok(retained.expiresAt <= new Date(Date.now() + 30 * 86400000));
});
test("realtime journal and snapshots require a verified unexpired admin session", { skip: !enabled }, async () => {
  const messages = [];
  const socket = {
    connected: true,
    data: { user: req.user, adminAccessVerified: true, expiresAt: Date.now() + 60000 },
    emit: (name, data) => messages.push({ name, data })
  };
  await fleet.subscribe(socket);
  fleet.publishEvent({ sequence: 1 });
  assert.equal(messages.length, 1);
  socket.data.adminAccessVerified = false;
  fleet.publishEvent({ sequence: 2 });
  assert.equal(messages.length, 1);
  socket.data.adminAccessVerified = true;
  socket.data.expiresAt = Date.now() - 1;
  fleet.publishEvent({ sequence: 3 });
  assert.equal(messages.length, 1);
  fleet.unsubscribe(socket);
});
test(
  "HTTP API requires entry verification and independent VPS grants, without unrelated system grants",
  { skip: !enabled, timeout: 30000 },
  async () => {
    const createApp = require("../../app"),
      services = require("../../services"),
      { httpClient } = require("../helpers/core-client");
    await services.config.setMany([
      { key: "setup_completed", value: true, type: "boolean" },
      { key: "analytics_enabled", value: false, type: "boolean" }
    ]);
    const users = await require("../../models/User").create([
      {
        username: "vps_admin_" + Date.now(),
        email: "vps-admin-" + Date.now() + "@example.invalid",
        name: "VPS fixture",
        passwordHash: "unused",
        role: "admin"
      },
      {
        username: "vps_reader_" + Date.now(),
        email: "vps-reader-" + Date.now() + "@example.invalid",
        name: "Reader",
        passwordHash: "unused",
        role: "user",
        permissions: { admin: ["loadbalancer.read"] }
      }
    ]);
    const server = createApp().listen(0, "127.0.0.1");
    try {
      await new Promise(resolve => server.once("listening", resolve));
      const base = "http://127.0.0.1:" + server.address().port;
      process.env.APP_URL = base;
      const tokens = await Promise.all(
        users.map(
          async user => (await services.auth.createSession(user, { get: () => "VPS fixture", ip: "127.0.0.1" })).token
        )
      );
      const reader = await httpClient(base, tokens[1]);
      assert.equal((await reader.request("/api/admin/vps")).status, 200);
      assert.equal((await reader.request("/api/admin/vps/nodes", "POST", input)).status, 403);
      const admin = await httpClient(base, tokens[0]);
      assert.equal((await admin.request("/api/admin/vps/nodes")).status, 200);
      assert.equal((await admin.request("/api/admin/vps/nodes/../../invalid")).status, 404);
      const untrusted = await httpClient(base, tokens[0], { deviceProof: false });
      assert.equal((await untrusted.request("/api/admin/vps")).status, 403);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }
);
test(
  "coordinator completes add/drain/resume, recovers removal and stops a rolling batch at its first failed node",
  { skip: !enabled, timeout: 60000 },
  async t => {
    const fs = require("node:fs/promises"),
      os = require("node:os"),
      path = require("node:path"),
      ssh = require("../../services/vpsSsh");
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), "vps-coordinator-test-"));
    const previousKey = process.env.UPDATE_SSH_PRIVATE_KEY;
    process.env.UPDATE_SSH_PRIVATE_KEY = path.join(temp, "fixture-key");
    await fs.writeFile(process.env.UPDATE_SSH_PRIVATE_KEY, "fixture-key-not-used-for-authentication", { mode: 0o600 });
    const oldRelease = {
      sha: "a".repeat(40),
      version: "1.69.0",
      layers: "verified-layers",
      configDigest: "verified-config",
      sizeBytes: 1000000,
      architecture: "amd64"
    };
    const newRelease = { ...oldRelease, sha: "b".repeat(40) };
    let approved = oldRelease,
      installed = false,
      loaded = false,
      ready = false,
      deployed = oldRelease,
      failVerification = false,
      failRollbackVerification = false,
      rollbackCount = 0;
    const calls = [];
    const dependencies = {
      database: "vps_lifecycle_test",
      mongodb: "up",
      redis: "up",
      addonDigest: "same",
      credentialFingerprint: "same"
    };
    const profile = () => ({
      id: "c".repeat(24),
      environment: "production",
      state: "active",
      machineId: "primary-machine",
      address: "192.0.2.1",
      sshPort: 22,
      ports: { mongo: 47017, redis: 47379, storage: 47049 },
      nodes: {},
      release: approved,
      environmentValues: {
        APP_URL: "https://example.invalid",
        MONGO_URI: "mongodb://primary/vps_lifecycle_test?replicaSet=rs",
        REDIS_URL: "redis://primary:6379",
        JWT_SECRET: "synthetic-jwt",
        TOTP_ENCRYPTION_KEY: "a".repeat(64)
      }
    });
    t.mock.method(ssh, "connect", async () => ({ end() {}, destroy() {} }));
    t.mock.method(ssh, "execute", async (_client, command, text) => {
      const action = command.replace("vps-primary ", ""),
        body = JSON.parse(text || "{}");
      calls.push(["primary", action, body]);
      if (action === "prepare") return profile();
      if (action === "release-check") return { release: approved };
      if (action === "peer") return { forwardUser: "qvf" + "a".repeat(20), ports: profile().ports, resources: {} };
      if (action === "probe" && body.action === "create") return { storageNonce: "nonce", dependencies };
      if (action === "membership") return { routing: { verified: true } };
      return { verified: true };
    });
    t.mock.method(ssh, "bootstrapIdentity", async () => "node-machine");
    t.mock.method(ssh, "bootstrap", async () => {
      installed = true;
      return { machineId: "node-machine" };
    });
    t.mock.method(ssh, "transfer", async () => {
      loaded = true;
      return { bytes: 1000000 };
    });
    t.mock.method(ssh, "call", async (_connection, action, body) => {
      calls.push(["node", action, body]);
      if (action === "inspect") {
        if (!installed) throw Object.assign(new Error("missing"), { code: "ssh_authentication_failed" });
        return {
          machineId: "node-machine",
          hostPublicKey: "test-public",
          ready: { state: ready ? "available" : "not_configured" },
          release: deployed
        };
      }
      if (action === "artifact") {
        if (!loaded) throw Object.assign(new Error("missing"), { code: "artifact_not_loaded" });
        return { sha: approved.sha };
      }
      if (action === "deploy") {
        ready = true;
        deployed = approved;
        return { deployed: true };
      }
      if (action === "verify") {
        if (failVerification && (deployed.sha !== oldRelease.sha || failRollbackVerification))
          throw Object.assign(new Error("failed"), { code: "shared_state_not_verified" });
        return { sharedStateVerified: true, dependencies, storageNonce: "echo" };
      }
      if (action === "rollback") {
        rollbackCount++;
        ready = true;
        deployed = oldRelease;
        return { rolledBack: true, release: oldRelease };
      }
      if (action === "storage-proof") return { sharedDataOnly: true };
      return { verified: true };
    });
    const runNext = async () => {
      const claimed = await worker.claim();
      assert.ok(claimed);
      await worker.runClaim(claimed);
      return Op.findById(claimed.job._id).lean();
    };
    try {
      const add = await fleet.create(req, input, "full_add_request_1234567890");
      assert.equal((await runNext()).state, "succeeded");
      let node = await Node.findById(add.node).lean();
      assert.equal(node.state, "active");
      assert.ok(calls.find(x => x[0] === "primary" && x[1] === "probe"));
      const configured = calls.find(x => x[0] === "node" && x[1] === "configure")[2];
      assert.equal(new URL(configured.environment.MONGO_URI).searchParams.get("directConnection"), "true");
      assert.ok(!Object.keys(configured.environment).some(x => x.startsWith("UPDATE_SSH_")));
      await fleet.act(req, String(node._id), "drain", { revision: node.revision }, "full_drain_request_1234567890");
      assert.equal((await runNext()).state, "succeeded");
      assert.equal((await Node.findById(node._id).lean()).maintenance, true);
      await fleet.act(req, String(node._id), "resume", { revision: node.revision }, "full_resume_request_1234567890");
      assert.equal((await runNext()).state, "succeeded");
      assert.equal((await Node.findById(node._id).lean()).maintenance, false);
      node = await Node.findById(node._id).select("+connectionEncrypted").lean();
      await Node.create({
        ...node,
        _id: new mongoose.Types.ObjectId(),
        address: "192.0.2.11",
        machineId: "other-machine",
        enrollmentKey: "other-node"
      });
      approved = newRelease;
      failVerification = true;
      const parent = await fleet.enqueue(
        null,
        "rollout",
        null,
        { release: approved },
        "full_rollout_request_1234567890"
      );
      assert.equal((await runNext()).error.code, "members_updating");
      assert.equal(await Op.countDocuments({ action: "rebuild", "input.rollout": parent.id }), 1);
      const failed = await runNext();
      assert.equal(failed.state, "blocked");
      assert.equal(failed.result.rolledBack, true);
      assert.equal(rollbackCount, 1);
      await worker.reconcileRelease();
      assert.equal((await runNext()).error.code, "rollout_paused");
      const next = await worker.claim();
      if (next) {
        assert.notEqual(String(next.job._id), parent.id, "a paused rollout must not reuse a consumed retry deadline");
        await worker.runClaim(next); // A separate automatic rollout may have been queued during reconciliation.
      }
      assert.equal(await worker.claim(), null, "paused rollouts must not starve new work");
      assert.equal(
        await Op.countDocuments({ action: "rebuild", "input.rollout": parent.id }),
        1,
        "failed first node must not queue the second"
      );
      failVerification = false;
      await fleet.operation(req, String(failed._id), "retry");
      assert.equal((await runNext()).state, "succeeded", "retry after rollback must redeploy the requested release");
      assert.equal((await Node.findById(node._id).lean()).observed.release.sha, newRelease.sha);
      failVerification = true;
      await Op.updateMany({ state: { $in: ["queued", "blocked"] } }, { $set: { state: "cancelled" } });
      node = await Node.findById(node._id).lean();
      const joinsBefore = calls.filter(
        x => x[0] === "primary" && x[1] === "membership" && x[2].membership === "join"
      ).length;
      failRollbackVerification = true;
      await fleet.act(req, String(node._id), "rebuild", { revision: node.revision }, "manual_rebuild_rollback_12345");
      const unsafeRestore = await runNext();
      assert.equal(unsafeRestore.state, "blocked");
      assert.notEqual(unsafeRestore.result?.rolledBack, true);
      assert.equal((await Node.findById(node._id).lean()).state, "blocked");
      assert.equal(
        calls.filter(x => x[0] === "primary" && x[1] === "membership" && x[2].membership === "join").length,
        joinsBefore,
        "a restored image with incompatible shared state must remain outside routing"
      );
      assert.ok(await Event.exists({ operation: unsafeRestore._id, code: "rollback_blocked" }));
      failVerification = false;
      await Op.updateMany({ state: { $in: ["queued", "blocked"] } }, { $set: { state: "cancelled" } });
      node = await Node.findById(node._id).lean();
      const removal = await fleet.act(
        req,
        String(node._id),
        "remove",
        { revision: node.revision, confirm: String(node._id) },
        "full_remove_request_1234567890"
      );
      await Op.updateOne({ _id: removal.id }, { $set: { error: { code: "ssh_unreachable", retryable: true } } });
      const removed = await runNext();
      assert.equal(removed.state, "succeeded");
      assert.equal(removed.error, null, "a successful retry clears the previous transient error");
      node = await Node.findById(node._id).select("+connectionEncrypted").lean();
      assert.equal(node.state, "removed");
      assert.equal(node.activeRegistration, false);
      assert.equal(node.connectionEncrypted, "");
    } finally {
      if (previousKey === undefined) delete process.env.UPDATE_SSH_PRIVATE_KEY;
      else process.env.UPDATE_SSH_PRIVATE_KEY = previousKey;
      await fs.rm(temp, { recursive: true, force: true });
    }
  }
);
test(
  "removing an unstarted registration never provisions the primary or connects to the target",
  { skip: !enabled },
  async t => {
    const ssh = require("../../services/vpsSsh");
    const previous = process.env.UPDATE_SSH_PRIVATE_KEY;
    process.env.UPDATE_SSH_PRIVATE_KEY = __filename;
    t.after(() => {
      if (previous === undefined) delete process.env.UPDATE_SSH_PRIVATE_KEY;
      else process.env.UPDATE_SSH_PRIVATE_KEY = previous;
    });
    const actions = [];
    t.mock.method(ssh, "connect", async () => ({ end() {} }));
    t.mock.method(ssh, "execute", async (_client, command) => {
      actions.push(command);
      return {};
    });
    t.mock.method(ssh, "call", async () => assert.fail("unstarted target must not be mutated"));
    const first = await fleet.create(req, input, "unstarted_create_1234567890");
    await Op.updateOne({ _id: first.id }, { $set: { state: "blocked", nextAttemptAt: new Date(0) } });
    const node = await Node.findById(first.node).lean();
    const operation = await fleet.act(
      req,
      String(node._id),
      "remove",
      { revision: node.revision, confirm: String(node._id) },
      "unstarted_remove_1234567890"
    );
    await worker.runClaim(await worker.claim());
    assert.equal((await Op.findById(operation.id).lean()).state, "succeeded");
    const removed = await Node.findById(node._id).select("+connectionEncrypted").lean();
    assert.equal(removed.activeRegistration, false);
    assert.equal(removed.connectionEncrypted, "");
    assert.equal(removed.bootstrapExpiresAt, null);
    assert.deepEqual(actions, ["vps-primary lease-touch", "vps-primary lease-release"]);
  }
);
test(
  "one shared routing sample records healthy, excluded and failed nodes without inventing a successful heartbeat",
  { skip: !enabled },
  async t => {
    const ssh = require("../../services/vpsSsh");
    const previous = process.env.UPDATE_SSH_PRIVATE_KEY;
    process.env.UPDATE_SSH_PRIVATE_KEY = __filename;
    t.after(() => {
      if (previous === undefined) delete process.env.UPDATE_SSH_PRIVATE_KEY;
      else process.env.UPDATE_SSH_PRIVATE_KEY = previous;
    });
    const first = await fleet.create(req, input, "routing_create_1234567890");
    const checkedAt = new Date().toISOString();
    let healthy = true;
    t.mock.method(ssh, "connect", async () => ({ end() {} }));
    t.mock.method(ssh, "execute", async () => ({
      configured: true,
      checkedAt,
      nodes: { [first.node]: { healthy, ready: false, excluded: true, sha: "a".repeat(40) } }
    }));
    await worker.reconcileRouting();
    const row = await Node.findById(first.node).lean();
    assert.equal(row.observed.routing.healthy, true);
    assert.equal(row.observed.routing.excluded, true);
    assert.equal(+row.lastSeenAt, +new Date(checkedAt));
    healthy = false;
    await worker.reconcileRouting();
    const failed = await Node.findById(first.node).lean();
    assert.equal(failed.observed.routing.healthy, false);
    assert.equal(+failed.lastSeenAt, +row.lastSeenAt);
  }
);
test("expiring replacement credentials preserves its intended pinned destination", { skip: !enabled }, async () => {
  const first = await fleet.create(req, input, "expiry_move_source_1234567890");
  await Op.updateOne({ _id: first.id }, { $set: { state: "succeeded" } });
  const node = await Node.findById(first.node).lean();
  await fleet.edit(
    req,
    String(node._id),
    { revision: node.revision, address: "192.0.2.50", password: "expired-replacement-secret" },
    "expiry_move_target_1234567890"
  );
  await Node.updateOne({ _id: node._id }, { $set: { bootstrapExpiresAt: new Date(0) } });
  await fleet.purgeCredentials();
  const current = await Node.findById(node._id).select("+desiredEncrypted").lean();
  const intended = JSON.parse(crypto.decrypt(current.desiredEncrypted));
  assert.equal(intended.address, "192.0.2.50");
  assert.equal(intended.fingerprint, input.fingerprint);
  assert.equal(intended.password, undefined);
  assert.equal(current.bootstrapExpiresAt, null);
});
