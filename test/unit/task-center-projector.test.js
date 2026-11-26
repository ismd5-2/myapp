const test = require("node:test");
const assert = require("node:assert/strict");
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
