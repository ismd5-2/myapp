const test = require("node:test");
const assert = require("node:assert/strict");

test("VPS and batch email projections carry native progress without copying sensitive payloads", () => {
  const projector = require("../../services/tasks/projector");
  const vps = require("../../services/tasks/adapters/vpsFleet");
  const email = require("../../services/tasks/adapters/email");
  const at = new Date("2026-12-02T12:00:00Z");
  const id = "66d875d659fcc7b84dc86f89";
  const v = projector.normalizeObservation(
    "vps-fleet",
    vps.map({
      _id: id,
      action: "rebuild",
      state: "running",
      currentStep: "deploy",
      progress: 65,
      updatedAt: at,
      input: { private: true }
    })
  );
  assert.equal(v.stage, "deploy");
  assert.equal(v.progress.percent, 65);
  assert.equal(v.metadata.private, undefined);
  const input = {
    _id: id,
    status: "running",
    observedAt: at,
    subject: "private title",
    batch: { prepared: true, total: 10, counts: { sent: 4, failed: 1, unknown: 1 } }
  };
  const e = projector.normalizeObservation("email", email.map(input));
  assert.equal(e.progress.percent, 50);
  assert.equal(e.progressUnit, "items");
  assert.equal(e.metadata.sent, 4);
  assert.equal(JSON.stringify(e).includes(input.subject), false);
  const cancelled = { ...input, status: "cancelled" };
  const stopping = email.map({ ...cancelled, batch: { ...input.batch, counts: { running: 1 } } });
  assert.equal(stopping.status, "running");
  assert.equal(stopping.nativeStatus, "stopping");
  assert.equal(stopping.isTerminal, false);
  assert.equal(email.map(cancelled).isTerminal, true);
  assert.equal(email.map({ ...input, batch: { ...input.batch, prepared: false } }).progress.total, undefined);
});

test("owner-scoped adapters keep native identity, handle indefinite runs, and omit receipt logs", () => {
  const { normalizeObservation } = require("../../services/tasks/projector");
  const editor = require("../../services/tasks/adapters/codeEditor");
  const upload = require("../../services/tasks/adapters/backupUpload");
  const android = require("../../services/tasks/adapters/androidBatch");
  const owner = "66d875d659fcc7b84dc86f89";
  const at = new Date("2026-12-02T12:00:00Z");
  const e = editor.map(owner, {
    id: "a".repeat(24),
    mode: "apply",
    status: "deploying",
    step: "build",
    updatedAt: at.toISOString(),
    logs: { tests: "hidden log" }
  });
  assert.equal(e.stage, "editor_build");
  assert.equal(e.resource.scope, owner);
  assert.equal(JSON.stringify(e).includes("hidden log"), false);
  const b = normalizeObservation(
    "backup-upload",
    upload.map(
      {
        id: "a".repeat(32),
        actor: owner,
        createdAt: at.toISOString(),
        bytes: 100
      },
      20
    )
  );
  assert.equal(b.progress.percent, 20);
  assert.equal(b.progressUnit, "bytes");
  const a = normalizeObservation(
    "android-batch",
    android.map({
      _id: "7e742e81-a2c7-4d07-b4aa-c71666ac1b46",
      updatedAt: at,
      continuous: true,
      createdBy: owner,
      jobs: [{ state: "running", completed: 5 }]
    })
  );
  assert.equal(a.progress.mode, "indeterminate");
  assert.equal(a.progress.completed, 5);
  assert.equal(a.progressUnit, "runs");
});

test("a newer deploy host phase advances the projection even when the GitHub timestamp is unchanged", () => {
  const adapter = require("../../services/tasks/adapters/updates");
  const run = {
    repositoryId: 1414460988,
    runId: 1,
    attempt: 1,
    source: "auto",
    sha: "b".repeat(40),
    status: "in_progress",
    updatedAt: "2026-12-02T12:00:00Z"
  };
  const before = adapter.map(run);
  const after = adapter.map({
    ...run,
    host: { sha: run.sha, phase: "start_app", observedAt: "2026-12-02T12:01:00Z" }
  });
  assert.equal(after.stage, "start_app");
  assert.equal(after.status, "running");
  assert.ok(after.sourceVersion > before.sourceVersion);
  assert.equal(
    adapter.map({ ...run, host: { sha: "a".repeat(40), phase: after.stage, observedAt: "2026-12-02T12:01:00Z" } })
      .sourceVersion,
    before.sourceVersion
  );
});

test("routine release checks are observed without projecting completed Task Center rows", async t => {
  const adapter = require("../../services/tasks/adapters/updates");
  const updates = require("../../services/systemUpdates");
  const source = { repository: "fixture/app", repositoryId: 1414460988, generation: "a".repeat(64) };
  t.mock.method(updates, "readProduction", async () => source);
  let release = { ...source, state: "UP_TO_DATE" };
  const calls = t.mock.method(updates, "run", async () => ({ release, source }));
  assert.deepEqual(await adapter.scan({ mode: "recent" }), { items: [], done: true, available: true });
  assert.deepEqual(
    calls.mock.calls.map(call => call.arguments),
    [["update-email-status"]]
  );
  assert.equal(await adapter.get("analysis:" + "a".repeat(64) + ":4"), null);
  assert.equal(calls.mock.callCount(), 1);
  release = {
    repository: source.repository,
    repositoryId: 1414460988,
    state: "DRIFT",
    reason: "primary_runtime_unhealthy",
    transitionId: "a".repeat(64),
    stateVersion: 4,
    transitionAt: new Date(Date.now() - 125000).toISOString()
  };
  let incidentId;
  t.mock.method(
    require("../../models/Incident"),
    "exists",
    async query => query["sample.releaseCheckId"] === incidentId
  );
  t.mock.method(require("../../models/TaskEvent"), "exists", async () => null);
  const capture = t.mock.method(require("../../services/incidents"), "capture", async event => {
    incidentId = event.releaseCheckId;
  });
  assert.deepEqual((await adapter.scan({ mode: "recent" })).items, []);
  await adapter.scan({ mode: "recent" });
  assert.equal(capture.mock.callCount(), 1);
  assert.equal(capture.mock.calls[0].arguments[0].error.code, release.reason);
});

const projector = require("../../services/tasks/projector");
const registry = require("../../services/tasks/registry");

test("CoreJob observation normalizes to a stable safe external identity", () => {
  const normalized = projector.normalizeObservation("core-job", {
    kind: "core.job",
    sourceNamespace: "core-job",
    sourceId: "507f1f77bcf86cd799439011",
    status: "running",
    nativeStatus: "running",
    sourceVersion: 10,
    title: "Build",
    metadata: { accessToken: "SYNTHETIC_TOKEN", nativeJobName: "my.job" },
    nodeId: "worker-a"
  });
  assert.equal(normalized.kind, "core.job");
  assert.equal(normalized.status, "running");
  assert.equal(normalized.sourceNamespace, "core-job");
  assert.equal(normalized.sourceId, "507f1f77bcf86cd799439011");
  assert.equal(JSON.stringify(normalized).includes("SYNTHETIC_TOKEN"), false);
  assert.equal(normalized.progress.mode, "indeterminate");
});

test("source versions reject stale and duplicate observations but allow increasing revisions", () => {
  assert.equal(registry.isSourceVersionStale({ sourceVersion: 7 }, 8), false);
  assert.equal(registry.isSourceVersionStale({ sourceVersion: 8 }, 8), true);
  assert.equal(registry.isSourceVersionStale({ sourceVersion: 9 }, 8), true);
  assert.equal(registry.isSourceVersionStale({ sourceVersion: 8 }, 8, { allowEqual: true }), false);
  assert.equal(
    registry.isSourceVersionStale({ sourceVersion: 8, lastReconciledAt: new Date() }, 8, { allowEqual: true }),
    true
  );
  assert.equal(registry.isSourceVersionStale({ sourceVersion: 9 }, 8, { allowEqual: true }), true);
  assert.equal(registry.isSourceVersionStale({}, undefined), false);
});

test("projector rejects linked rows with mismatched native identity, kind, or resource scope", () => {
  const observation = {
    kind: "core.job",
    category: "application",
    sourceNamespace: "core-job",
    sourceId: "native-2",
    resourceScope: "tenant-a"
  };
  assert.doesNotThrow(() => projector.assertIdentityCompatible({ ...observation }, observation));
  assert.doesNotThrow(() =>
    projector.assertIdentityCompatible({ ...observation, sourceId: "", sourceNamespace: "" }, observation)
  );
  for (const task of [
    { ...observation, sourceId: "another-native" },
    { ...observation, kind: "backup.restore.full" },
    { ...observation, resourceScope: "tenant-b" }
  ]) {
    assert.throws(() => projector.assertIdentityCompatible(task, observation));
  }
});

test("projector rejects unregistered identities and kinds instead of guessing", () => {
  assert.throws(
    () => projector.normalizeObservation("core-job", { kind: "unknown.kind", sourceId: "1" }),
    /task_observation_kind_unregistered/
  );
  assert.throws(
    () => projector.normalizeObservation("core-job", { kind: "core.job", sourceId: "" }),
    /task_observation_identity_invalid/
  );
});

test("deployment projection partitions the same run and attempt by verified repository", async t => {
  const adapter = require("../../services/tasks/adapters/updates");
  const updates = require("../../services/systemUpdates");
  let active = { repository: "fixture/a", repositoryId: 741, generation: "a".repeat(64) };
  const deploy = {
    runId: 123,
    attempt: 2,
    sha: "c".repeat(40),
    status: "completed",
    outcome: "deployed",
    updatedAt: new Date().toISOString()
  };
  const read = t.mock.method(updates, "readProduction", async () => ({ ...active, runs: [{ ...deploy, ...active }] }));
  t.mock.method(updates, "run", async () => ({ history: [] }));
  assert.equal((await adapter.scan()).items[0].sourceId, "741:123:2");
  active = { repository: "fixture/b", repositoryId: 742, generation: "b".repeat(64) };
  assert.equal((await adapter.scan()).items[0].sourceId, "742:123:2");
  read.mock.mockImplementationOnce(async () => ({ ...active, runs: [{ ...deploy, ...active, repositoryId: 741 }] }));
  assert.equal((await adapter.scan()).available, false);
});
