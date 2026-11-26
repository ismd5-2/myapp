const test = require("node:test");
const assert = require("node:assert/strict");
const coverage = require("../../services/tasks/coverage");
const kinds = require("../../services/tasks/kinds");

test("coverage manifest accounts for BK01–OT12 exactly once and validates its evidence fields", () => {
  const manifest = coverage.load();
  const result = coverage.validate(manifest);
  assert.equal(manifest.activities.length, 110);
  assert.equal(result.valid, true, result.errors.join(","));
  assert.equal(new Set(manifest.activities.map(item => item.id)).size, 110);
  for (const prefix of ["BK", "UP", "DB", "IF", "ST", "SR", "EM", "AD", "OT"])
    assert.ok(manifest.activities.some(item => item.id.startsWith(prefix)));
  assert.equal(manifest.runtimeVerified, false);
  assert.equal(manifest.auditCompleteness, "partial-static-only");
  assert.equal(result.pathAudit.resolvedPathCount, 127);
  assert.equal(result.pathAudit.referencesChecked, 1479);
  assert.deepEqual(result.pathAudit.missingResolvedPaths, []);
  assert.deepEqual(result.pathAudit.unaccountedSourceRefs, []);
  assert.deepEqual(result.pathAudit.unresolvedReferences, [
    {
      reference: "deploy.sh",
      activityIds: ["UP01", "UP02", "UP03", "UP04", "UP05", "UP06", "UP07", "UP08", "UP09", "UP10", "UP11"],
      activityCount: 11
    }
  ]);
});

test("coverage validation flags resolved source paths that disappear from the checkout", () => {
  const manifest = structuredClone(coverage.load());
  manifest.activities[0].resolvedSourcePaths[0] = "services/source-that-no-longer-exists.js";
  const result = coverage.validate(manifest);
  assert.equal(result.valid, false);
  assert.deepEqual(result.pathAudit.missingResolvedPaths, ["services/source-that-no-longer-exists.js"]);
  assert.ok(result.errors.includes("coverage_source_path_missing:services/source-that-no-longer-exists.js"));
});

test("coverage manifest pins reference and resolved-path totals to its reviewed static baseline", () => {
  const manifest = structuredClone(coverage.load());
  manifest.sourceReferenceCount--;
  const result = coverage.validate(manifest);
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes("coverage_source_reference_count_mismatch"));
});

test("manifest kinds are descriptive catalog entries, not enabled action capabilities", () => {
  const restore = kinds.get("backup.restore.full");
  assert.ok(restore);
  assert.equal(restore.enabled, false);
  assert.deepEqual(restore.capabilities, { cancel: false, retry: false, resume: false, archive: true });
  assert.equal(kinds.get("cron").category, "application");
});
