const crypto = require("node:crypto");
const ModuleRecoveryState = require("../models/ModuleRecoveryState");
const logger = require("./logger");
const identity = require("./runtimeIdentity");
const stateId = moduleId => identity.recoveryKey(moduleId);
const idle = now => ({ $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] });
const owned = (policy, claim) => ({
  _id: stateId(policy.moduleId),
  leaseOwner: owner,
  runToken: claim.runToken,
  leaseUntil: { $gt: new Date() }
});

const CHECK_INTERVAL_MS = 30_000;
const START_DELAY_MS = 15_000;
const FAILURES_REQUIRED = 2;
const OBSERVATION_GAP_MS = 25_000;
const COOLDOWN_MS = 5 * 60_000;
const FAILURE_WINDOW_MS = 30 * 60_000;
const MAX_FAILURES_IN_WINDOW = 3;
const CIRCUIT_OPEN_MS = 30 * 60_000;
const LEASE_MS = 60_000;

const POLICIES = Object.freeze([
  {
    moduleId: "cache",
    reason: "redis_unavailable",
    tool: "cache_reconnect",
    dependencies: []
  },
  {
    moduleId: "config",
    reason: "config_not_loaded",
    tool: "cache_rebuild",
    dependencies: ["database", "cache"]
  },
  {
    moduleId: "permissions",
    reason: "permissions_empty",
    tool: "cache_rebuild",
    dependencies: ["database", "config", "cache"]
  }
]);

const owner = "recovery-" + crypto.randomUUID();
let timer = null;
let startingTimer = null;
let running = false;

function enabled() {
  return String(process.env.MODULE_AUTO_RECOVERY_ENABLED || "true").toLowerCase() !== "false";
}

function policyFor(moduleId, reason) {
  return POLICIES.find(item => item.moduleId === moduleId && item.reason === reason) || null;
}

function dateActive(value, now = new Date()) {
  return Boolean(value && new Date(value).getTime() > now.getTime());
}

function publicState(item) {
  if (!item) return null;
  return {
    moduleId: item.moduleId || item._id,
    incidentId: item.incidentId || "",
    nodeId: item.nodeId || "",
    instanceId: item.instanceId || "",
    reason: item.reason || "",
    state: item.state,
    consecutiveFailures: item.consecutiveFailures || 0,
    lastObservedAt: item.lastObservedAt || null,
    failuresInWindow: item.failuresInWindow || 0,
    cooldownUntil: item.cooldownUntil || null,
    circuitOpenUntil: item.circuitOpenUntil || null,
    lastTool: item.lastTool || "",
    lastAttemptAt: item.lastAttemptAt || null,
    lastSuccessAt: item.lastSuccessAt || null,
    lastFailureAt: item.lastFailureAt || null,
    lastError: item.lastError || ""
  };
}

async function setHealthy(moduleId) {
  const current = await ModuleRecoveryState.findById(stateId(moduleId)).lean();
  if (!current) return null;
  if (
    current.state === "healthy" &&
    !current.reason &&
    current.consecutiveFailures === 0 &&
    !current.lastObservedAt &&
    current.failuresInWindow === 0 &&
    !current.circuitOpenUntil
  )
    return current;
  return ModuleRecoveryState.findOneAndUpdate(
    { _id: stateId(moduleId), ...idle(new Date()) },
    {
      $set: {
        reason: "",
        state: "healthy",
        consecutiveFailures: 0,
        lastObservedAt: null,
        failuresInWindow: 0,
        windowStartedAt: null,
        circuitOpenUntil: null,
        leaseOwner: "",
        leaseUntil: null,
        lastError: ""
      }
    },
    { returnDocument: "after" }
  ).lean();
}

function observationState(current, blocked, now) {
  if (dateActive(current?.circuitOpenUntil, now)) return "circuit_open";
  if (dateActive(current?.cooldownUntil, now)) return "cooldown";
  return blocked ? "blocked" : "observing";
}

async function ensureState(moduleId) {
  try {
    await ModuleRecoveryState.updateOne(
      { _id: stateId(moduleId) },
      {
        $setOnInsert: {
          moduleId,
          nodeId: identity.nodeId(),
          instanceId: identity.instanceId,
          reason: "",
          state: "healthy",
          consecutiveFailures: 0,
          failuresInWindow: 0,
          windowStartedAt: null
        }
      },
      { upsert: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error?.code !== 11000) throw error;
  }
}

async function recordObservation(policy, reason, blocked = false) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - OBSERVATION_GAP_MS);
  await ensureState(policy.moduleId);
  let current = await ModuleRecoveryState.findById(stateId(policy.moduleId)).lean();
  if (current?.leaseOwner && dateActive(current.leaseUntil, now)) return current;
  let state = observationState(current, blocked, now);

  if (blocked) {
    return ModuleRecoveryState.findOneAndUpdate(
      { _id: stateId(policy.moduleId), ...idle(now) },
      {
        $set: {
          reason,
          state,
          consecutiveFailures: 0,
          lastObservedAt: null,
          lastTool: policy.tool
        }
      },
      { returnDocument: "after" }
    ).lean();
  }

  if (current?.reason !== reason) {
    const changed = await ModuleRecoveryState.findOneAndUpdate(
      { _id: stateId(policy.moduleId), reason: current?.reason || "", ...idle(now) },
      {
        $set: {
          reason,
          state,
          consecutiveFailures: 1,
          lastObservedAt: now,
          lastTool: policy.tool
        }
      },
      { returnDocument: "after" }
    ).lean();
    if (changed) return changed;
    current = await ModuleRecoveryState.findById(stateId(policy.moduleId)).lean();
    state = observationState(current, blocked, now);
  }

  const observed = await ModuleRecoveryState.findOneAndUpdate(
    {
      _id: stateId(policy.moduleId),
      reason,
      $and: [idle(now), { $or: [{ lastObservedAt: null }, { lastObservedAt: { $lte: cutoff } }] }]
    },
    {
      $inc: { consecutiveFailures: 1 },
      $set: {
        state,
        lastObservedAt: now,
        lastTool: policy.tool
      }
    },
    { returnDocument: "after" }
  ).lean();
  if (observed) return observed;

  return ModuleRecoveryState.findOneAndUpdate(
    { _id: stateId(policy.moduleId), ...idle(now) },
    { $set: { state, lastTool: policy.tool } },
    { returnDocument: "after" }
  ).lean();
}

async function claim(policy) {
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + LEASE_MS);
  return ModuleRecoveryState.findOneAndUpdate(
    {
      _id: stateId(policy.moduleId),
      consecutiveFailures: { $gte: FAILURES_REQUIRED },
      $and: [
        { $or: [{ cooldownUntil: null }, { cooldownUntil: { $lte: now } }] },
        { $or: [{ circuitOpenUntil: null }, { circuitOpenUntil: { $lte: now } }] },
        { $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] }
      ]
    },
    {
      $set: {
        state: "recovering",
        leaseOwner: owner,
        runToken: crypto.randomUUID(),
        leaseUntil,
        lastAttemptAt: now,
        lastTool: policy.tool
      }
    },
    { returnDocument: "after" }
  ).lean();
}

async function finishSuccess(policy, claim) {
  const now = new Date();
  return ModuleRecoveryState.findOneAndUpdate(
    owned(policy, claim),
    {
      $set: {
        state: "cooldown",
        reason: "",
        consecutiveFailures: 0,
        lastObservedAt: null,
        failuresInWindow: 0,
        windowStartedAt: null,
        cooldownUntil: new Date(now.getTime() + COOLDOWN_MS),
        circuitOpenUntil: null,
        leaseOwner: "",
        leaseUntil: null,
        lastSuccessAt: now,
        lastError: ""
      }
    },
    { returnDocument: "after" }
  ).lean();
}

async function finishFailure(policy, claim, error) {
  const now = new Date();
  const current = await ModuleRecoveryState.findById(stateId(policy.moduleId)).lean();
  const inWindow =
    current?.windowStartedAt && now.getTime() - new Date(current.windowStartedAt).getTime() <= FAILURE_WINDOW_MS;
  const failures = (inWindow ? current?.failuresInWindow || 0 : 0) + 1;
  const circuitOpen = failures >= MAX_FAILURES_IN_WINDOW;

  return ModuleRecoveryState.findOneAndUpdate(
    owned(policy, claim),
    {
      $set: {
        state: circuitOpen ? "circuit_open" : "cooldown",
        failuresInWindow: failures,
        windowStartedAt: inWindow ? current.windowStartedAt : now,
        cooldownUntil: new Date(now.getTime() + COOLDOWN_MS),
        circuitOpenUntil: circuitOpen ? new Date(now.getTime() + CIRCUIT_OPEN_MS) : null,
        leaseOwner: "",
        leaseUntil: null,
        lastFailureAt: now,
        lastError: String(logger.clean(error?.message || error || "recovery_failed")).slice(0, 500)
      }
    },
    { returnDocument: "after" }
  ).lean();
}

async function dependencyHealthy(ids) {
  for (const id of ids) {
    const health = await require("./moduleRegistry").check(id);
    if (!health || health.status !== "healthy") return false;
  }
  return true;
}

async function recover(policy, observed, claim) {
  const definition = require("./repairTools").tool(policy.tool);
  if (definition.autoSafe !== true || definition.destructive || definition.risk !== "low") {
    throw new Error("auto_recovery_tool_not_safe");
  }

  const incident = await require("./incidents").capture({
    level: "warn",
    message: "module.auto_recovery_triggered",
    path: policy.moduleId,
    error: { code: observed.reason, message: observed.reason }
  });

  await ModuleRecoveryState.updateOne(owned(policy, claim), { $set: { incidentId: String(incident._id) } });
  if (incident.status === "ignored") {
    await ModuleRecoveryState.updateOne(owned(policy, claim), {
      $set: { state: "blocked", leaseOwner: "", leaseUntil: null, cooldownUntil: new Date(Date.now() + COOLDOWN_MS) }
    });
    return null;
  }
  const attempt = await require("./incidentCenter").autoStarted(incident, policy);
  try {
    const admitted = await require("./audit").record(null, {
      action: "repair.auto_requested",
      resource: "repair",
      target: policy.tool,
      metadata: { module: policy.moduleId }
    });
    if (!admitted) throw new Error("repair_audit_unavailable");
    const result = await require("./systemTasks").run(
      {
        kind: "module_auto_recovery",
        title: "Auto recovery: " + policy.moduleId,
        metadata: { module: policy.moduleId, tool: policy.tool, reason: observed.reason }
      },
      task =>
        require("./operationLock").run(
          "incident_auto",
          async guard => {
            if (!(await require("./incidentCenter").automaticAllowed(policy.moduleId)))
              throw new Error("automatic_recovery_paused");
            if (await require("./operationLock").active()) throw new Error("operation_busy");
            const repair = require("./repairTools");
            await task.update({ stage: "repair_execute" });
            const result = await require("./operationLock").run("incident:" + policy.tool, mutationGuard =>
              repair.run(policy.tool, {
                assert: () => {
                  if (Date.now() >= new Date(claim.leaseUntil).getTime()) throw new Error("module_recovery_lease_lost");
                  guard.assert();
                  mutationGuard.assert();
                  task.assertLease();
                },
                progress: (_percent, stage) => task.update(repair.taskProgress(stage))
              })
            );
            await require("./incidents").setStatus(incident._id, "monitoring", null);
            await task.update({ stage: "repair_observing" });
            const baseline = incident;
            for (let i = 0; i < 3; i++) {
              await new Promise(resolve => setTimeout(resolve, 10000));
              guard.assert();
              task.assertLease();
              if (await require("./operationLock").active()) throw new Error("operation_busy");
              if (
                !(await ModuleRecoveryState.exists({
                  ...owned(policy, claim)
                }))
              )
                throw new Error("module_recovery_lease_lost");
              if (attempt) {
                const heartbeat = await require("../models/IncidentAttempt").updateOne(
                  { _id: attempt._id, automatic: true, status: "running" },
                  { $set: { lastHeartbeatAt: new Date() } }
                );
                if (!heartbeat.matchedCount) throw new Error("module_recovery_attempt_interrupted");
              }
              require("./moduleRegistry").clear();
              const state = await require("./moduleRegistry").check(policy.moduleId);
              if (state.status !== "healthy") throw new Error("module_still_degraded");
            }
            require("./moduleRegistry").clear();
            const finalHealth = await require("./moduleRegistry").check(policy.moduleId);
            if (finalHealth.status !== "healthy") throw new Error("module_still_degraded");
            if (!(await ModuleRecoveryState.exists(owned(policy, claim))))
              throw new Error("module_recovery_lease_lost");
            const closed = await require("../models/Incident").findOneAndUpdate(
              { _id: incident._id, count: baseline.count, status: "monitoring" },
              { $set: { status: "resolved", resolvedAt: new Date(), resolvedBy: null } }
            );
            if (!closed) throw new Error("incident_recurred");
            return result;
          },
          { key: "incident:runtime-cache" }
        )
    );

    require("./moduleRegistry").clear();
    const after = await require("./moduleRegistry").check(policy.moduleId);
    if (after.status !== "healthy") throw new Error("module_still_degraded:" + after.reason);

    if (!(await finishSuccess(policy, claim))) throw new Error("module_recovery_lease_lost");
    await require("./audit").record(null, {
      action: "module.auto_recovery.success",
      resource: "module",
      target: policy.moduleId,
      metadata: { tool: policy.tool, reason: observed.reason }
    });
    await require("./incidentCenter").autoFinished(incident, attempt, true, after);
    logger.info("module.auto_recovery_success", {
      module: policy.moduleId,
      tool: policy.tool,
      reason: observed.reason
    });
    return result;
  } catch (error) {
    await require("./incidentCenter").autoFinished(incident, attempt, false, {
      error: String(error.message || "failed")
    });
    await require("../models/Incident").updateOne(
      { _id: incident._id, status: "monitoring" },
      { $set: { status: "open" } }
    );
    const state = await finishFailure(policy, claim, error);
    await require("./audit").record(null, {
      action: "module.auto_recovery.failed",
      resource: "module",
      target: policy.moduleId,
      metadata: {
        tool: policy.tool,
        reason: observed.reason,
        circuitOpen: state?.state === "circuit_open"
      }
    });
    await require("./incidents").capture({
      level: state?.state === "circuit_open" ? "error" : "warn",
      alert: state?.state === "circuit_open",
      message: state?.state === "circuit_open" ? "module.auto_recovery_circuit_open" : "module.auto_recovery_failed",
      path: policy.moduleId,
      error: {
        code: "AUTO_RECOVERY_FAILED",
        message: String(logger.clean(error?.message || error))
      }
    });
    logger.warn("module.auto_recovery_failed", {
      module: policy.moduleId,
      tool: policy.tool,
      circuitOpen: state?.state === "circuit_open",
      error
    });
    return null;
  }
}

async function evaluate(policy, { delegated = false } = {}) {
  // Delegated Redis jobs enter here directly, without going through tick().
  if (!enabled()) return { moduleId: policy.moduleId, status: "disabled", action: "none" };
  if (policy.moduleId === "cache" && !delegated && (await require("./automationRules").ownsRedis()))
    return { moduleId: policy.moduleId, status: "delegated", action: "none" };
  if (!(await require("./incidentCenter").automaticAllowed(policy.moduleId)))
    return { moduleId: policy.moduleId, status: "paused", action: "none" };
  const legacy = await ModuleRecoveryState.findById(policy.moduleId).lean();
  if (legacy?.leaseOwner && dateActive(legacy.leaseUntil))
    return { moduleId: policy.moduleId, status: "legacy_lease", action: "none" };
  const health = await require("./moduleRegistry").check(policy.moduleId);
  if (!health || health.status !== "degraded" || health.reason !== policy.reason) {
    if (health?.status === "healthy" || health?.status === "disabled") await setHealthy(policy.moduleId);
    return { moduleId: policy.moduleId, status: health?.status || "unknown", action: "none" };
  }

  const dependenciesOk = await dependencyHealthy(policy.dependencies);
  const observed = await recordObservation(policy, health.reason, !dependenciesOk);
  if (!observed) return { moduleId: policy.moduleId, status: "contended", action: "none" };
  if (!dependenciesOk) return { moduleId: policy.moduleId, status: "blocked", action: "none" };
  if (observed.state === "circuit_open") return { moduleId: policy.moduleId, status: "circuit_open", action: "none" };
  if (observed.state === "cooldown") return { moduleId: policy.moduleId, status: "cooldown", action: "none" };
  if (observed.consecutiveFailures < FAILURES_REQUIRED)
    return { moduleId: policy.moduleId, status: "observing", action: "none" };

  const claimed = await claim(policy);
  if (!claimed) return { moduleId: policy.moduleId, status: "contended", action: "none" };
  await recover(policy, health, claimed);
  const outcome = await ModuleRecoveryState.findById(stateId(policy.moduleId)).lean();
  return {
    moduleId: policy.moduleId,
    status:
      outcome?.lastSuccessAt && new Date(outcome.lastSuccessAt) >= new Date(claimed.lastAttemptAt)
        ? "recovered"
        : "attempted",
    action: policy.tool,
    state: publicState(outcome)
  };
}

async function tick() {
  await require("./incidentCenter").recoverInterrupted();
  if (!enabled() || running) return [];
  running = true;
  try {
    const results = [];
    for (const policy of POLICIES) results.push(await evaluate(policy));
    return results;
  } finally {
    running = false;
  }
}

async function status() {
  const states = await ModuleRecoveryState.find({ instanceId: identity.instanceId }).sort({ _id: 1 }).lean();
  const legacyItems = await ModuleRecoveryState.find({ instanceId: { $in: ["", null] } })
    .limit(100)
    .lean();
  return {
    enabled: enabled(),
    checkIntervalSeconds: CHECK_INTERVAL_MS / 1000,
    observationGapSeconds: OBSERVATION_GAP_MS / 1000,
    failuresRequired: FAILURES_REQUIRED,
    cooldownSeconds: COOLDOWN_MS / 1000,
    maxFailuresInWindow: MAX_FAILURES_IN_WINDOW,
    failureWindowMinutes: FAILURE_WINDOW_MS / 60_000,
    circuitOpenMinutes: CIRCUIT_OPEN_MS / 60_000,
    safePolicies: POLICIES.map(item => ({ ...item })),
    legacyItems: legacyItems.map(publicState),
    items: states.map(publicState)
  };
}

async function init() {
  if (!enabled() || timer || startingTimer) return status();
  startingTimer = setTimeout(() => {
    startingTimer = null;
    tick().catch(error => logger.warn("module.auto_recovery_tick_failed", { error }));
    timer = setInterval(() => {
      tick().catch(error => logger.warn("module.auto_recovery_tick_failed", { error }));
    }, CHECK_INTERVAL_MS);
    timer.unref();
  }, START_DELAY_MS);
  startingTimer.unref();
  return status();
}

function stop() {
  if (startingTimer) clearTimeout(startingTimer);
  if (timer) clearInterval(timer);
  startingTimer = null;
  timer = null;
}

module.exports = {
  POLICIES,
  CHECK_INTERVAL_MS,
  START_DELAY_MS,
  FAILURES_REQUIRED,
  OBSERVATION_GAP_MS,
  COOLDOWN_MS,
  FAILURE_WINDOW_MS,
  MAX_FAILURES_IN_WINDOW,
  CIRCUIT_OPEN_MS,
  LEASE_MS,
  enabled,
  policyFor,
  dateActive,
  publicState,
  stateId,
  setHealthy,
  recordObservation,
  claim,
  finishSuccess,
  finishFailure,
  evaluate,
  tick,
  status,
  init,
  stop
};
