"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const release = require("../../services/releaseAssessment");
const adapter = require("../../services/tasks/adapters/updates");
const control = require("../../services/backupControl");
const retention = require("../../services/backupRetentionPlan");
const impact = require("../../services/backupImpact");
const inventory = require("../../services/backupInventory");
const evidence = require("../../services/recoveryEvidence");
const storage = require("../../services/backupR2Trash");
const digest = data => crypto.createHash("sha256").update(data).digest("hex");
const sha = "a".repeat(40),
  base = "b".repeat(40),
  image = "sha256:" + "d".repeat(64);
const id = "2026-12-01T02-00-00-000Z-100000";
const source = { repositoryId: 129, repository: "fixture/app" };
const time = "2026-12-01T02:00:00.000Z";
function attempt(outcome = "deployed") {
  const identity = { ...source, runId: 50, attempt: 2, sha };
  const host = {
    ...identity,
    version: 1,
    environment: "production",
    observedAt: time,
    targetSha: sha,
    baselineSha: base,
    backupId: id,
    phase: "deployed",
    deploymentPerformed: true,
    runtime: { state: "VERIFIED", image, deployedSha: sha, verifiedAt: time }
  };
  return { ...identity, host, outcome, status: "completed", conclusion: "success", updatedAt: time };
}
async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "qit-check-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
function env(t, values) {
  const before = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [key, value] of Object.entries(before))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  });
}
test("the same deployment has a failed workflow, a verified application and a pending coordinator", () => {
  const run = { ...attempt("recovery_coordinator_pending"), conclusion: "failure" };
  const row = release.describe({ ...source, runs: [run] }).runs[0];
  const task = adapter.map(run, source);
  assert.equal(row.assessment.activation, "verified");
  assert.equal(row.assessment.status, "blocked");
  assert.equal(row.assessment.eligibleHistory, false);
  assert.equal(row.assessment.backupId, id);
  assert.equal(task.status, row.assessment.status);
  assert.equal(task.stage, "recovery_coordinator_pending");
  assert.equal(task.metadata.workflowConclusion, "failure");
  assert.equal(task.blockedReason, "recovery_coordinator_sync_failed");
  assert.equal(task.metadata.activation, "verified");
  assert.equal(task.sourceId, "129:50:2");
  const otherAttempt = adapter.map({ ...run, attempt: 1 }, source);
  assert.notEqual(otherAttempt.sourceId, task.sourceId);
  assert.equal(otherAttempt.metadata.activation, "unverified");
  assert.equal(otherAttempt.metadata.observedSha, null);
  assert.equal(otherAttempt.metadata.baselineSha, null);
  assert.equal(otherAttempt.metadata.observedAt, null);
  run.host.runtime.deployedSha = base;
  assert.equal(adapter.map(run, source).metadata.activation, "unverified");
});
test("the audit trail resolves a single release attempt and hides its receipt without log access", async t => {
  const journal = require("../../services/journalOperations");
  const model = require("../../models/SystemTask");
  const correlation = "1".repeat(24);
  const run = { ...attempt("recovery_coordinator_pending"), source: "admin", conclusion: "failure", correlation };
  const task = { ...adapter.map(run, source), _id: "2".repeat(24), resourceId: String(run.runId) };
  task.metadata = require("../../services/tasks/redaction").sanitizeMetadata(task.metadata);
  const entry = {
    action: "system.deploy_requested",
    target: sha,
    metadata: { correlationId: correlation, repositoryId: source.repositoryId, runAttempt: 2, jobId: "50" }
  };
  const rows = [task];
  const find = t.mock.method(model, "find", () => ({
    sort() {
      return this;
    },
    limit() {
      return this;
    },
    async lean() {
      return rows;
    }
  }));
  const user = { role: "admin" };
  const operation = await journal.resolve(entry, user);
  assert.deepEqual(operation.receipt, {
    activation: "verified",
    coordinator: true,
    workflowConclusion: "failure",
    observedAt: time
  });
  assert.equal(operation.status, "blocked");
  assert.equal(operation.runtimeSha, sha);
  assert.equal(find.mock.calls[0].arguments[0]["metadata.runAttempt"], 2);
  assert.equal(find.mock.calls[0].arguments[0]["metadata.repositoryId"], source.repositoryId);
  assert.equal(journal.present(task, "deploy", entry, {}).receipt, undefined);
  assert.equal(await journal.resolve(entry, {}), null);
  delete entry.metadata.runAttempt;
  rows.push({ ...task, sourceId: "129:50:1", attempt: 1 });
  const ambiguous = await journal.resolve(entry, user);
  assert.equal(ambiguous.status, "unverified");
  assert.equal(ambiguous.taskId, undefined);
});
test("attempt identity and the verified image are required before a historic release becomes a rollback candidate", () => {
  const run = attempt();
  assert.equal(release.assess(run, source).eligibleHistory, true);
  for (const host of [
    null,
    { ...run.host, repositoryId: 44 },
    { ...run.host, attempt: 1 },
    { ...run.host, runId: 99 },
    { ...run.host, sha: base },
    { ...run.host, runtime: { ...run.host.runtime, image: "tag" } },
    { ...run.host, runtime: { ...run.host.runtime, deployedSha: base } }
  ]) {
    const result = release.assess({ ...run, host }, source);
    assert.equal(result.status, "blocked");
    assert.equal(result.outcome, "success_unverified");
    assert.equal(result.eligibleHistory, false);
  }
  assert.equal(release.assess({ ...run, attempt: 1 }, source).backupId, null);
  const failed = { ...run, outcome: "rolled_back", conclusion: "failure", host: { ...run.host, phase: "rolled_back" } };
  assert.equal(release.assess(failed, source).outcome, "rollback_unverified");
  failed.host.runtime.deployedSha = base;
  assert.equal(release.assess(failed, source).activation, "restored");
  assert.equal(release.assess(failed, source).status, "rolled_back");
});
test("a later runtime receipt may reconcile only the observed target and image", () => {
  const run = attempt();
  run.host.phase = "post_verification_pending";
  run.reconciledRuntime = { ...run.host.runtime };
  run.host.runtime.state = "UNKNOWN";
  run.host.runtime.deployedSha = base;
  assert.equal(adapter.map(run, source).metadata.observedSha, sha);
  assert.equal(release.assess(run, source).activation, "verified");
  run.reconciledRuntime.verifiedAt = "2026-11-01T00:00:00Z";
  assert.equal(release.assess(run, source).activation, "unverified");
});
test("rollback checks the installed migration ledger against the exact requested source", async t => {
  env(t, { RELEASE_SHA: sha });
  const migrationId = "20261201_fixture";
  const rows = [{ migrationId, status: "applied", direction: "up", checksum: digest("old") }];
  const db = {
    collection: name => {
      assert.equal(name, "coremigrations");
      return { find: () => ({ limit: () => ({ toArray: async () => rows }) }) };
    }
  };
  const context = {
    target: base,
    impact: { targetSha: base, baselineSha: sha, migrations: migrationId + " " + digest("old") }
  };
  assert.equal((await release.rollback(context, db)).migration, "compatible");
  context.impact.migrations = migrationId + " " + digest("new");
  assert.equal((await release.rollback(context, db)).migration, "migration_checksum_drift");
  context.impact.migrations = "";
  assert.equal((await release.rollback(context, db)).eligible, false);
  context.impact.baselineSha = base;
  assert.equal((await release.rollback(context, db)).blocker, "rollback_context_changed");
});
test(
  "the PHP impact reader uses committed blobs, including trailing newlines",
  {
    skip: spawnSync("php", ["-v"]).status !== 0 && "PHP CLI required"
  },
  async t => {
    const dir = await temp(t);
    const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
    git("init", "--quiet");
    const commit = () => {
      git("add", ".");
      git("-c", "user.name=Lab", "-c", "user.email=lab@example.invalid", "commit", "-q", "--allow-empty", "-m", "lab");
      return git("rev-parse", "HEAD");
    };
    const current = commit();
    await fs.mkdir(path.join(dir, "migrations"));
    const data = "module.exports = {};\n\n";
    for (const name of ["app.js", "package.json", "Dockerfile", "migrations/20261201_test.js"])
      await fs.writeFile(path.join(dir, name), data);
    const target = commit();
    await fs.writeFile(path.join(dir, "migrations/20261201_test.js"), "uncommitted");
    const agent = await fs.readFile(path.resolve("scripts/update-agent.php"), "utf8");
    const code = agent.slice(agent.indexOf("function updateImpact("), agent.indexOf("function rollbackContext("));
    const output = execFileSync("php", [
      "-r",
      'require $argv[1];define("APP_DIR",$argv[2]);' + code + "echo json_encode(updateImpact($argv[3],$argv[4],true));",
      path.resolve("scripts/release-scope.php"),
      dir,
      current,
      target
    ]);
    const result = JSON.parse(output);
    assert.deepEqual(result.counts, { source: 1, migration: 1, configuration: 1, image: 1 });
    assert.equal(result.migrations, "20261201_test " + digest(data));
  }
);
test("restore scope is explicit and custom components are unique", () => {
  for (const value of [
    {},
    { scope: "custom" },
    { scope: "custom", components: [] },
    { scope: "full", components: ["database"] },
    { scope: "custom", components: ["code", "code"] },
    { scope: "other" }
  ])
    assert.throws(() => control.explicitSelection(value));
  assert.equal(control.explicitSelection({ scope: "runtime-files" }).database, false);
});
test("inventory searches use inclusive website dates, origin and release SHA", t => {
  const previous = globalThis.configs;
  t.after(() => {
    globalThis.configs = previous;
  });
  globalThis.configs = { site_time_zone: "UTC" };
  const query = { origin: "release", since: "2026-12-01", until: "2026-12-01", sha: "AAAA" };
  const filter = inventory.filters(query);
  const row = {
    releaseSha: sha,
    origin: inventory.category("before-aws-source-release"),
    createdAt: "2026-12-02T05:00:00+07:00"
  };
  assert.ok(inventory.matches(row, filter));
  assert.ok(!inventory.matches({ ...row, releaseSha: base }, filter));
  globalThis.configs = { site_time_zone: "Asia/Ho_Chi_Minh" };
  const local = inventory.filters(query);
  assert.equal(inventory.matches(row, local), false);
  assert.equal(inventory.matches({ ...row, createdAt: "2026-11-30T17:00:00Z" }, local), true);
  assert.equal(inventory.matches({ ...row, createdAt: "2026-12-01T16:59:59.999Z" }, local), true);
  assert.equal(inventory.matches({ ...row, createdAt: "2026-12-01T17:00:00Z" }, local), false);
  assert.equal(inventory.matches({}, inventory.filters({ until: query.until })), false);
  assert.equal(inventory.category("pre-host-restore:123"), "recovery");
  for (const query of [
    { since: "2026-02-30" },
    { since: "2026-11-30", until: "2026-11-01" },
    { sha: "main" },
    { origin: "unsupported" }
  ])
    assert.throws(() => inventory.filters(query));
});
test("impact counts exclude preserved collections, hash verified runtime paths and mark changes or links as inconclusive", async t => {
  const root = await temp(t);
  const folder = path.join(root, "public/custom");
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, "item.txt");
  await fs.writeFile(file, "ABC");
  const row = {
    path: "public/custom",
    files: 1,
    bytes: 3,
    sha256: digest(JSON.stringify(["item.txt", 3, digest("ABC")]))
  };
  const input = {
    root,
    info: {
      createdAt: time,
      restorable: true,
      files: { paths: [row.path] },
      collections: [
        { name: "business", documents: 3 },
        { name: "systemtasks", documents: 100 }
      ]
    },
    selected: control.selection("full"),
    verified: { result: { runtimeArchive: { paths: [row] } } },
    host: {},
    now: Date.parse(time) + 9000000
  };
  const original = await impact.describe(input);
  assert.equal(original.lossWindowMs, 9000000);
  assert.deepEqual(original.backupData, { collections: 1, documents: 3 });
  assert.equal(original.runtime[0].state, "same");
  assert.ok(!JSON.stringify(original).includes("item.txt"));
  await fs.writeFile(file, "CBA");
  assert.equal((await impact.describe(input)).runtime[0].state, "different");
  await fs.symlink(file, path.join(folder, "link"));
  assert.equal((await impact.describe(input)).runtime[0].state, "unknown");
  const code = await impact.describe({ ...input, selected: control.selection("code") });
  assert.equal(code.sessionsRevoked, false);
  assert.equal(code.lossWindowMs, null);
  assert.equal(code.backupData, null);
  assert.deepEqual(code.runtime, []);
});
test("prune approvals bind actor, destination, replacement proof, storage identities and byte count", async t => {
  env(t, { BACKUP_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex") });
  const plan = {
    candidates: [{ id, identity: "first", bytes: 155 }],
    retained: [],
    scope: "x",
    replacement: "new",
    proof: "checked"
  };
  const user = { _id: "operator" };
  const body = await retention.approve({ body: { preview: true }, user }, "local", 2, plan);
  assert.equal(body.bytes, 155);
  assert.equal(body.items[0].identity, undefined);
  const audit = t.mock.method(require("../../services/audit"), "record", async () => ({ _id: "recorded" }));
  const approve = (overrides = {}, operator = user, location = "local") =>
    retention.approve({ body, user: operator }, location, 2, { ...plan, ...overrides });
  for (const change of [
    { scope: "y" },
    { replacement: "different" },
    { proof: "changed" },
    { candidates: [{ id, identity: "new", bytes: 155 }] }
  ])
    await assert.rejects(approve(change), { i18nKey: "recovery_center.prune_changed" });
  await assert.rejects(approve({}, { _id: "another" }));
  await assert.rejects(approve({}, user, "offsite"));
  assert.equal(audit.mock.callCount(), 0);
  assert.equal(await approve(), null);
  assert.equal(audit.mock.callCount(), 1);
});
test("signed independent acceptance expires on any point, object, key set, signature or environment change", async t => {
  const pair = crypto.generateKeyPairSync("ed25519");
  env(t, {
    NODE_ENV: "test",
    JWT_SECRET: crypto.randomBytes(48).toString("hex"),
    TOTP_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
    DR_ACCEPTANCE_PUBLIC_KEY: pair.publicKey.export({ type: "spki", format: "der" }).toString("base64")
  });
  const dest = { endpoint: "fixture", bucket: "a", region: "auto", prefix: "one", enabled: true, hasCredentials: true };
  const row = { id, etag: "object-a", bytes: 760, at: time };
  const drill = {
    evidenceVersion: 2,
    success: true,
    recoveryReady: true,
    source: "offsite",
    scope: "isolated-data-files-credentials",
    checkedAt: time,
    backupId: id,
    recoveryDigest: digest("recovery"),
    recoveryCreatedAt: time,
    remoteEvidence: {
      identity: storage.identity({ ETag: row.etag, ContentLength: row.bytes }),
      scope: storage.scope(dest)
    },
    application: { release: { releaseSha: sha } }
  };
  assert.equal(evidence.matchesObject(row, drill, dest), true);
  assert.equal(evidence.matchesObject({ ...row, etag: "object-b" }, drill, dest), false);
  assert.equal(evidence.matchesObject(row, drill, { ...dest, bucket: "substitute" }), false);
  const proof = {
    version: 1,
    environment: "lab",
    source: "fixture",
    backupId: id,
    releaseSha: sha,
    image: null,
    pointAt: time,
    backupSha256: digest("archive"),
    storageScope: drill.remoteEvidence.scope,
    objectIdentity: drill.remoteEvidence.identity,
    recoveryDigest: drill.recoveryDigest,
    incidentAt: "2026-12-01T03:00:00.000Z",
    openedAt: "2026-12-01T03:00:05.000Z",
    dataFilesRestoredAt: "2026-12-01T03:05:00.000Z",
    acceptedAt: "2026-12-01T03:20:00.000Z",
    recipientSha256: digest("safe"),
    cipherSha256: digest("envelope"),
    keySet: evidence.keySet(),
    approver: "reviewer",
    checks: {
      https: true,
      login: true,
      sample: true,
      files: true,
      credentials: true,
      worker: true,
      queueReview: true,
      isolation: true,
      freshTarget: true
    }
  };
  const signature = crypto.sign(null, evidence.message(proof), pair.privateKey).toString("base64url");
  const now = Date.parse(proof.acceptedAt);
  const verify = (value = proof, point = drill, date = now) =>
    evidence.verify({ proof: value, signature }, point, { rpoHours: 2, rtoMinutes: 15 }, date);
  const exact = await verify();
  assert.equal(exact.rpoMs, 3600000);
  assert.equal(exact.dataFilesRtoMs, 300000);
  assert.equal(exact.fullServiceRtoMs, 1200000);
  assert.equal(exact.rtoMet, false);
  await assert.rejects(verify({ ...proof, approver: "another" }));
  await assert.rejects(verify({ ...proof, checks: { ...proof.checks, worker: false } }));
  await assert.rejects(verify(proof, { ...drill, recoveryDigest: digest("changed") }));
  await assert.rejects(verify(proof, drill, now + 169 * 3600000));
  await assert.rejects(verify(proof, drill, now - 1));
  process.env.NODE_ENV = "production";
  await assert.rejects(verify());
  process.env.NODE_ENV = "test";
  process.env.JWT_SECRET = crypto.randomBytes(48).toString("hex");
  await assert.rejects(verify());
});
