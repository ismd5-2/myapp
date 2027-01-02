const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const recovery = require("../../services/moduleAutoRecovery");
const repair = require("../../services/repairTools");

test("delegated Redis jobs report disabled and never start a repair when recovery is off", async t => {
  const rules = require("../../services/automationRules");
  const identity = require("../../services/runtimeIdentity");
  const Run = require("../../models/AutomationRun");
  const previous = process.env.MODULE_AUTO_RECOVERY_ENABLED;
  t.after(() => {
    if (previous === undefined) delete process.env.MODULE_AUTO_RECOVERY_ENABLED;
    else process.env.MODULE_AUTO_RECOVERY_ENABLED = previous;
  });
  process.env.MODULE_AUTO_RECOVERY_ENABLED = "false";
  const sourceSha = "a".repeat(40);
  const node = { sourceSha, revision: 1, cache: { configured: true, connected: false }, lastSeenAt: new Date() };
  const rule = { ruleId: "redis_unavailable", targetNode: "local", nodeRevision: 1, version: 1 };
  t.mock.method(identity, "nodeId", () => rule.targetNode);
  t.mock.method(require("../../services/releaseIdentity"), "current", () => ({ releaseSha: sourceSha }));
  t.mock.method(require("../../services/audit"), "record", async () => ({}));
  const allowed = t.mock.method(require("../../services/incidentCenter"), "automaticAllowed", async () => false);
  const find = (Model, value) => t.mock.method(Model, "findById", () => ({ lean: async () => value }));
  find(require("../../models/AutomationPolicy"), { enabled: true });
  find(require("../../models/User"), { role: "admin" });
  find(require("../../models/ManagementNode"), node);
  let row;
  t.mock.method(Run, "findById", () => ({ lean: async () => row }));
  t.mock.method(Run, "create", async data => (row = data));
  t.mock.method(Run, "updateOne", async (_, update) => Object.assign(row, update.$set));

  const outcome = await rules.execute({ rule }, { id: "job", assertLease() {} });
  assert.equal(outcome.status, "blocked");
  assert.deepEqual(outcome.result, { moduleId: "cache", status: "disabled", action: "none" });
  assert.equal(allowed.mock.callCount(), 0);
});

test("auto-recovery allowlist contains only low-risk non-destructive Repair Tools", () => {
  assert.deepEqual(
    recovery.POLICIES.map(item => [item.moduleId, item.reason, item.tool]),
    [
      ["cache", "redis_unavailable", "cache_reconnect"],
      ["config", "config_not_loaded", "cache_rebuild"],
      ["permissions", "permissions_empty", "cache_rebuild"]
    ]
  );

  for (const policy of recovery.POLICIES) {
    const tool = repair.tool(policy.tool);
    assert.equal(tool.autoSafe, true, policy.tool);
    assert.equal(tool.destructive, false, policy.tool);
    assert.equal(tool.risk, "low", policy.tool);
  }

  assert.equal(repair.tool("expired_auth_cleanup").autoSafe, undefined);
  assert.equal(repair.tool("missing_indexes").autoSafe, undefined);
  assert.equal(repair.tool("orphan_media_cleanup").autoSafe, undefined);
});

test("auto-recovery policy uses conservative thresholds and bounded circuit breaker", () => {
  assert.equal(recovery.FAILURES_REQUIRED, 2);
  assert.ok(recovery.OBSERVATION_GAP_MS >= 20_000);
  assert.ok(recovery.OBSERVATION_GAP_MS < recovery.CHECK_INTERVAL_MS);
  assert.equal(recovery.COOLDOWN_MS, 5 * 60_000);
  assert.equal(recovery.FAILURE_WINDOW_MS, 30 * 60_000);
  assert.equal(recovery.MAX_FAILURES_IN_WINDOW, 3);
  assert.equal(recovery.CIRCUIT_OPEN_MS, 30 * 60_000);
  assert.equal(recovery.LEASE_MS, 60_000);
  assert.ok(recovery.CHECK_INTERVAL_MS >= 30_000);
  assert.ok(recovery.START_DELAY_MS >= 10_000);

  const now = new Date("2026-10-06T00:00:00.000Z");
  assert.equal(recovery.dateActive(new Date(now.getTime() + 1), now), true);
  assert.equal(recovery.dateActive(new Date(now.getTime() - 1), now), false);
});

test("auto-recovery persists leases/cooldowns and always uses SystemTask, Audit and Incident Center", () => {
  const source = read("services/moduleAutoRecovery.js");
  const model = read("models/ModuleRecoveryState.js");
  const migration = read("migrations/20261006_002_module_auto_recovery.js");

  assert.match(source, /findOneAndUpdate/);
  assert.match(source, /leaseOwner/);
  assert.match(source, /leaseUntil/);
  assert.match(source, /lastObservedAt: \{ \$lte: cutoff \}/);
  assert.match(source, /cooldownUntil/);
  assert.match(source, /circuitOpenUntil/);
  assert.match(source, /require\("\.\/systemTasks"\)\.run/);
  assert.match(source, /require\("\.\/audit"\)\.record/);
  assert.match(source, /require\("\.\/incidents"\)\.capture/);
  assert.match(source, /definition\.autoSafe !== true/);
  assert.match(source, /logger\.clean\(error\?\.message/);
  assert.match(source, /definition\.destructive/);
  assert.match(source, /definition\.risk !== "low"/);

  assert.match(model, /"circuit_open"/);
  assert.match(model, /leaseUntil/);
  assert.match(model, /failuresInWindow/);
  assert.match(migration, /state_1_updatedAt_-1/);
  assert.match(migration, /circuitOpenUntil_1/);
  assert.match(migration, /leaseUntil_1/);
});

test("auto-recovery never restarts processes or invokes destructive repair actions", () => {
  const source = read("services/moduleAutoRecovery.js");
  assert.doesNotMatch(source, /child_process|exec\(|spawn\(|process\.exit|docker|restart/i);
  for (const forbidden of ["expired_auth_cleanup", "missing_indexes", "config_repair", "orphan_media_cleanup"]) {
    assert.doesNotMatch(source, new RegExp('tool:\\s*"' + forbidden + '"'), forbidden);
  }
});

test("Module Registry API and Metronic UI expose recovery state without a second router", () => {
  const services = read("services/index.js");
  const server = read("server.js");
  const router = read("routers/coreAdmin.js");
  const ui = read("admin-assets/js/core-platform-modules.js");

  assert.match(services, /const moduleAutoRecovery = require\("\.\/moduleAutoRecovery"\)/);
  assert.match(services, /moduleAutoRecovery,/);
  assert.match(server, /services\.moduleAutoRecovery\.init\(\)/);
  assert.match(server, /services\.moduleAutoRecovery\.stop\(\)/);
  assert.match(router, /autoRecovery: await services\.moduleAutoRecovery\.status\(\)/);
  assert.match(ui, /Auto-Recovery/);
  assert.match(ui, /circuit_open/);
  assert.match(ui, /recovery\.safePolicies/);
});
