"use strict";
const assert = require("node:assert/strict"),
  test = require("node:test");
const { verify, recoveryReport } = require("../../services/mcp/evidence");
test("Deployment evidence binds the current repository, attempt, exact serving SHA and fresh coverage", () => {
  const sha = "a".repeat(40),
    now = Date.now(),
    timestamp = new Date(now).toISOString(),
    other = "b".repeat(40);
  const source = { repository: "a/b", repositoryId: 23 };
  const run = { ...source, sha, attempt: 2, runId: 7, conclusion: "success", status: "completed", outcome: "deployed" };
  run.host = {
    ...run,
    environment: "production",
    version: 1,
    phase: "deployed",
    deploymentPerformed: true,
    baselineSha: other,
    targetSha: sha,
    observedAt: timestamp,
    runtime: { state: "VERIFIED", image: "sha256:" + "c".repeat(64), deployedSha: sha }
  };
  const runtime = { environment: "production", releaseSha: sha };
  const row = { measuredAt: timestamp, summary: { release: runtime } };
  const input = {
    run,
    source,
    runtime,
    health: { ready: true, timestamp },
    rows: [row, row],
    expected: 2,
    now,
    ttl: 150000
  };
  assert.equal(verify(input).state, "verified");
  for (const patch of [
    { expected: 3 },
    { rows: [row] },
    { now: now + 170000 },
    { source: { ...source, repositoryId: 9 } },
    { run: { ...run, attempt: 1 } },
    { run: { ...run, host: null } },
    { runtime: { ...runtime, source: "editor" } }
  ])
    assert.equal(verify({ ...input, ...patch }).state, "incomplete");
  assert.equal(verify({ ...input, runtime: { ...runtime, releaseSha: other } }).state, "mismatch");
  assert.equal(verify({ ...input, health: { ready: false, timestamp } }).state, "unready");
});
test("A different or failed verification never certifies a new archive or full-service RTO", () => {
  const record = { backupId: "secret", status: "success", source: "local", success: true, durationMs: 8 };
  const local = { latest: { id: "new" }, verified: false, rpoMet: true, evidence: record };
  const data = {
    local,
    offsite: { enabled: false },
    operations: { serviceRto: { state: "lab", met: true, minutes: 1 } }
  };
  const r = recoveryReport(data);
  assert.equal(r.local.state, "untested");
  assert.equal(r.offsite.state, "not_configured");
  assert.equal(r.ready, false);
  assert.equal(r.serviceRto, "lab");
  assert.equal(r.serviceMinutes, null);
  assert(!JSON.stringify(r).includes("secret"));
  assert.equal(recoveryReport({ ...data, offsite: { error: true } }).offsite.state, "unavailable");
  assert.equal(recoveryReport(null).ready, null);
  const verified = { ...local, verified: true };
  const proof = { ...verified, latest: { id: "secret", ageHours: 7 } };
  assert.equal(recoveryReport({ ...data, local: verified }).local.state, "untested");
  const sample = recoveryReport({ ...data, local: proof });
  assert.equal(sample.local.state, "verified");
  assert.equal(sample.local.ageHours, 7);
  const offsite = { ...proof, state: "verified", enabled: true, configured: true };
  assert.equal(recoveryReport({ ...data, offsite }).offsite.state, "untested");
  for (const status of ["success", "failed"]) {
    const point = { ...offsite, evidence: { ...record, source: "offsite", status } };
    assert.equal(
      recoveryReport({ ...data, offsite: point }).offsite.state,
      status === "success" ? "verified" : "failed"
    );
  }
});
