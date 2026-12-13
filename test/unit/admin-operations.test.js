"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const ops = require("../../services/adminOperations");
const capacity = require("../../services/adminCapacity");
const hist = require("../../services/clusterCapacity");
const history = require("../../services/adminOperationHistory");
const db = require("../../services/databasePerformance");
const diagnostics = require("../../services/browserStorageDiagnostics");
const bridge = require("../../services/adminHostBridge");
const permission = require("../../services/adminPermissions");

test("serving release stays known when a newer deployment fails or history is unavailable", async t => {
  const updates = require("../../services/systemUpdates");
  const previousSha = process.env.RELEASE_SHA;
  const servingSha = "a".repeat(40);
  const candidateSha = "b".repeat(40);
  process.env.RELEASE_SHA = servingSha;
  t.after(() => {
    if (previousSha === undefined) delete process.env.RELEASE_SHA;
    else process.env.RELEASE_SHA = previousSha;
  });
  t.mock.method(require("../../services/releaseSmoke"), "snapshot", async () => ({ providers: [] }));
  t.mock.method(updates, "run", async () => {
    throw new Error("Host history unavailable");
  });
  const production = {
    repository: "fixture/app",
    repositoryId: 1414460988,
    historyObservedAt: 1,
    runs: [
      {
        repository: "fixture/app",
        repositoryId: 1414460988,
        runId: 7,
        attempt: 1,
        sha: servingSha,
        outcome: "deployed",
        startedAt: "2026-11-28"
      },
      {
        repository: "fixture/app",
        repositoryId: 1414460988,
        runId: 9,
        attempt: 2,
        sha: candidateSha,
        outcome: "failure",
        startedAt: "2026-11-29"
      }
    ]
  };
  t.mock.method(updates, "readProduction", async () => production);
  const data = await ops.definitions.release.read();
  assert.equal(data.runtime.releaseSha, servingSha);
  assert.ok(Number.isFinite(Date.parse(data.runtimeObservedAt)));
  assert.deepEqual(data.latestDeployment, {
    sha: candidateSha,
    runKey: "9-2",
    status: "failure",
    startedAt: "2026-11-29"
  });
  production.runs[1].attempt = null;
  assert.equal((await ops.definitions.release.read()).latestDeployment.runKey, null);
  production.transportError = { code: "unavailable" };
  const unavailable = await ops.definitions.release.read();
  assert.equal(unavailable.runtime.releaseSha, servingSha);
  assert.equal(unavailable.latestDeployment, null);
  assert.equal(unavailable.deploymentHistoryAvailable, false);
});

test("backup attention is scoped to the latest local backup's signed receipt", async t => {
  const id = "2026-11-30T22-30-00-000Z-123456";
  const backup = { id, createdAt: "2026-11-30", sizeBytes: 4096 };
  const older = { id: "2026-11-29T22-30-00-000Z-123456", success: true, source: "local" };
  const control = require("../../services/backupControl");
  t.mock.method(require("../../services/backup"), "page", async () => ({ items: [backup] }));
  t.mock.method(require("../../services/config"), "get", key => (key === "backup_last_verification" ? older : null));
  const readReceipt = t.mock.method(control, "verificationReceipt", async () => null);
  const missing = await ops.definitions.backup.read();
  assert.equal(missing.checksum.id, older.id);
  assert.deepEqual(missing.latest, { ...backup, hasVerificationReceipt: false });
  assert.deepEqual(readReceipt.mock.calls[0].arguments, [id]);
  readReceipt.mock.mockImplementation(async () => ({ id, result: { success: true } }));
  assert.equal((await ops.definitions.backup.read()).latest.hasVerificationReceipt, true);
  assert.equal(ops.definitions.backup.grant, "backups.read");
});

test("Redis rates use deltas from one server boot and reset instead of producing negative deltas", () => {
  const window = require("../../services/redisInspector").serverWindow;
  const before = { at: 1000, runId: "one", keyspace_hits: 100, keyspace_misses: 10, evicted_keys: 4 };
  const current = { run_id: "one", keyspace_hits: "130", keyspace_misses: "20", evicted_keys: "6" };
  assert.equal(window(before, current, 31000).hitRatePct, 75);
  assert.equal(window(before, current, 31000).evictions, 2);
  assert.equal(window(before, current, 31000).windowMs, 30000);
  assert.equal(window(before, { ...current, run_id: "two" }, 31000).state, "insufficient_data");
  assert.equal(window(before, { ...current, keyspace_hits: "0" }, 31000).hitRatePct, null);
  assert.equal(window(null, current, 31000).reset, false);
});

test("API totals merge histogram counts rather than averaging node percentiles", () => {
  const make = (count, bin, errors, rps) => ({
    histogram: hist.BOUNDS.map((_, i) => (i === bin ? count : 0)),
    samples: count,
    serverErrors: errors,
    throttled: 0,
    timeouts: 0,
    ratePerSecond: rps,
    counterCoverage: true
  });
  const slo = {
    slo: Object.fromEntries(
      ["auth", "adminApi", "api", "bffWeb", "bffMobile", "bffAdmin"].map(name => [
        name,
        make(name === "api" ? 1000 : 1, name === "api" ? 1 : 10, name === "api" ? 10 : 0, name === "api" ? 20 : 1)
      ])
    )
  };
  const result = ops.apiSummary(slo);
  assert.equal(result.p95Ms, 2);
  assert.equal(result.samples, 1005);
  assert.equal(result.rps, 25);
  assert.equal(result.serverErrors, 10);
  assert.equal(result.errorRatePct, (10 / 1005) * 100);
  assert.equal(result.coverage, "complete");
  assert.equal(ops.apiSummary().p95Ms, null);
  assert.equal(ops.apiSummary().rps, null);
});

test("empty collectors remain unavailable; delegated users receive no unrelated sources", () => {
  const user = { role: "user", permissions: { admin: ["cache.read"] } };
  const value = ops.snapshot(user);
  assert.deepEqual(Object.keys(value.sections).sort(), ["cache", "redis"]);
  assert.deepEqual(value.kpis, {});
  assert.equal(value.sections.cache.state, "unavailable");
  assert.equal(value.sections.cache.data, null);
  const unknown = ops.snapshot({ role: "admin" });
  assert.equal(unknown.kpis.cpu.value, null);
  assert.equal(unknown.kpis.cpu.state, "unavailable");
  assert.equal(permission.forRequest({ path: "/api/admin/core/operations/redis/keys", method: "GET" }), null);
});

test("watch authorization binds trusted active sessions and rechecks grants", () => {
  const socket = {
    connected: true,
    data: {
      userId: "user",
      adminAccessVerified: true,
      expiresAt: Date.now() + 10000,
      user: { role: "user", permissions: { admin: ["cache.read"] } }
    }
  };
  const ack = ops.subscribe(socket, { generation: "one" });
  assert.equal(ack.generation, "one");
  assert.ok(ack.sections.cache);
  socket.data.adminAccessVerified = false;
  assert.throws(() => ops.subscribe(socket));
  ops.unsubscribe(socket);
  socket.data.adminAccessVerified = true;
  socket.data.sessionInvalid = true;
  assert.equal(ops.allowed(socket), false);
});

test("capacity forecast requires enough elapsed evidence and accounts for counters resetting on boot", () => {
  const now = Date.now(),
    points = Array.from({ length: 13 }, (_, i) => ({ at: now + i * 3600000, availableBytes: 2000000 - i * 10000 }));
  assert.equal(capacity.forecast(points.slice(0, 5), 1000000).state, "insufficient_data");
  const result = capacity.forecast(points, points.at(-1).availableBytes);
  assert.equal(Math.round(result.growthBytesPerDay), 240000);
  assert.ok(result.daysToFull > 0);
  assert.equal(
    capacity.forecast(
      points.map(p => ({ ...p, availableBytes: 1000 })),
      1000
    ).daysToFull,
    null
  );
  const previous = { bootId: "a", cpu: { counters: ["cpu", "100", "0", "100", "800"] } };
  assert.equal(
    capacity.derive({ bootId: "b", cpu: { counters: ["cpu", "200", "0", "200", "900"] } }, previous).cpuPercent,
    null
  );
  assert.ok(
    Math.abs(
      capacity.derive({ bootId: "a", cpu: { counters: ["cpu", "200", "0", "200", "900"] } }, previous).cpuPercent -
        (200 / 300) * 100
    ) < 0.01
  );
});

test("history payload budgets reject raw values and exceedance independently of TTL", () => {
  assert.deepEqual(
    history.point({ cpu: 3, password: "raw", buffer: { body: "raw" }, invalid: Infinity, "bad.key": 2 }),
    { cpu: 3 }
  );
  assert.throws(
    () => history.point(Object.fromEntries(Array.from({ length: 200 }, (_, i) => ["metric" + "x".repeat(30) + i, i]))),
    /history_budget/
  );
  assert.equal(history.budget().maxRecords, 9072);
  assert.equal(history.budget().maxRawPayloadBytes, 9072 * 4096);
});

test("database shapes never retain query literals; histogram statistics distinguish errors", () => {
  const query = db.queryShape("find", {
    find: "users",
    filter: { email: "private@example.invalid", password: "do-not-store", amount: { $gt: 123456789 } }
  });
  const serialized = JSON.stringify(query);
  assert.doesNotMatch(serialized, /private@example|do-not-store|123456789|"password"/);
  assert.equal(query.shape.email, "?string");
  db.record(query, 200, false);
  db.record(query, 800, true);
  const result = db.summary().find(row => row.id === query.id);
  assert.equal(result.count, 2);
  assert.equal(result.errors, 1);
  assert.equal(result.p95Ms, 800);
  assert.notEqual(db.queryShape("find", { find: "users", filter: { name: "x" } }).id, query.id);
});

test("device diagnostics require explicit consent, purpose, expiry and metadata-only whitelist", () => {
  const value = {
    optIn: true,
    purpose: "Inspect offline storage",
    ttlMinutes: 15,
    metadata: { localKeys: 3, schemaVersion: 1 }
  };
  assert.equal(diagnostics.normalize(value).metadata.localKeys, 3);
  assert.throws(() => diagnostics.normalize({ ...value, optIn: false }));
  assert.throws(() => diagnostics.normalize({ ...value, metadata: { token: "secret" } }));
  assert.throws(() => diagnostics.normalize({ ...value, metadata: { localKeys: -1 } }));
  assert.throws(() => diagnostics.normalize({ ...value, ttlMinutes: 120 }));
});

test("host registry accepts pinned SSH endpoints and rejects command/path injection", () => {
  const value = { address: "example.invalid", port: 22, fingerprint: "SHA256:" + "a".repeat(43), username: "root" };
  assert.equal(bridge.normalize(value).address, "example.invalid");
  for (const address of ["x;id", "https://example.invalid", "../etc/passwd", "x\nid"])
    assert.throws(() => bridge.normalize({ ...value, address }));
  assert.throws(() => bridge.normalize({ ...value, fingerprint: "" }));
  assert.equal(bridge.ACTIONS.has("shell"), false);
});

test("three-way resolution is draft-only and checks base, runtime and draft CAS", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "quangit-ad-merge-test-"));
  const oldSha = process.env.RELEASE_SHA,
    owner = "a".repeat(24);
  const editor = require("../../services/codeEditor").createService(path.join(root, "drafts"));
  const source = path.join(root, "source");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "example.js"), "base\n");
  try {
    process.env.RELEASE_SHA = "a".repeat(40);
    await editor.seed(owner, source);
    const original = await editor.read(owner, "example.js");
    await editor.save(owner, { path: "example.js", revision: original.revision, content: "ours\n" });
    process.env.RELEASE_SHA = "b".repeat(40);
    await fs.writeFile(path.join(source, "example.js"), "theirs\n");
    const current = await editor.conflictView(owner, "example.js", source);
    const input = {
      path: current.path,
      baseSha: current.baseSha,
      runtimeSha: current.runtimeSha,
      revision: current.ours.revision,
      theirsHash: current.theirsHash,
      content: "resolved\n"
    };
    await assert.rejects(editor.resolveConflict(owner, { ...input, revision: "stale" }, source));
    await assert.rejects(editor.resolveConflict(owner, { ...input, runtimeSha: "c".repeat(40) }, source));
    await assert.rejects(editor.resolveConflict(owner, { ...input, content: "bad\0content" }, source));
    await editor.resolveConflict(owner, input, source);
    assert.equal((await editor.read(owner, "example.js")).content, "resolved\n");
    assert.equal(await fs.readFile(path.join(source, "example.js"), "utf8"), "theirs\n");
    await assert.rejects(editor.resolveConflict(owner, input, source), /conflict/);
  } finally {
    if (oldSha === undefined) delete process.env.RELEASE_SHA;
    else process.env.RELEASE_SHA = oldSha;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("worker inventory filters Fleet data and clears activities from offline workers", t => {
  const workers = require("../../services/workerOverview");
  t.mock.method(permission, "can", (actor, grant) => actor.grants.includes(grant));
  const core = { _id: "core-one", kind: "core", state: "offline", activity: [{ name: "core.echo" }] };
  const fleet = { _id: "fleet-one", kind: "fleet", state: "busy", activity: [{ name: "inspect" }] };
  const data = {
    core: [core],
    fleet: [fleet],
    counts: [
      { _id: { kind: "core", state: "offline" }, count: 1 },
      { _id: { kind: "fleet", state: "busy" }, count: 1 }
    ]
  };
  assert.equal(workers.view(data, { grants: ["loadbalancer.read"] }), null);
  const queueReader = workers.view(data, { grants: ["jobs.read"] });
  assert.equal(queueReader.total, 1);
  assert.equal(queueReader.counts.busy, 0);
  assert.deepEqual(
    queueReader.items.map(row => [row.id, row.activity]),
    [["core-one", []]]
  );
  const operator = workers.view(data, { grants: ["jobs.read", "loadbalancer.read"] });
  assert.equal(operator.total, 2);
  assert.equal(operator.counts.busy, 1);
  assert.deepEqual(operator.items[1].activity, fleet.activity);
});
