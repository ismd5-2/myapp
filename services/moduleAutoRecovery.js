const crypto = require("node:crypto");
const ModuleRecoveryState = require("../models/ModuleRecoveryState");
const logger = require("./logger");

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
    moduleId: item._id,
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
  const current = await ModuleRecoveryState.findById(moduleId).lean();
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
  return ModuleRecoveryState.findByIdAndUpdate(
    moduleId,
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
    { new: true }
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
      { _id: moduleId },
      {
        $setOnInsert: {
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
  let current = await ModuleRecoveryState.findById(policy.moduleId).lean();
  if (current?.leaseOwner && dateActive(current.leaseUntil, now)) return current;
  let state = observationState(current, blocked, now);

  if (blocked) {
    return ModuleRecoveryState.findByIdAndUpdate(
      policy.moduleId,
      {
        $set: {
          reason,
          state,
          consecutiveFailures: 0,
          lastObservedAt: null,
          lastTool: policy.tool
        }
      },
      { new: true }
    ).lean();
  }

  if (current?.reason !== reason) {
    const changed = await ModuleRecoveryState.findOneAndUpdate(
      { _id: policy.moduleId, reason: current?.reason || "" },
      {
        $set: {
          reason,
          state,
          consecutiveFailures: 1,
          lastObservedAt: now,
          lastTool: policy.tool
        }
      },
      { new: true }
    ).lean();
    if (changed) return changed;
    current = await ModuleRecoveryState.findById(policy.moduleId).lean();
    state = observationState(current, blocked, now);
  }

  const observed = await ModuleRecoveryState.findOneAndUpdate(
    {
      _id: policy.moduleId,
      reason,
      $or: [{ lastObservedAt: null }, { lastObservedAt: { $lte: cutoff } }]
    },
    {
      $inc: { consecutiveFailures: 1 },
      $set: {
        state,
        lastObservedAt: now,
        lastTool: policy.tool
      }
    },
    { new: true }
  ).lean();
  if (observed) return observed;

  return ModuleRecoveryState.findByIdAndUpdate(
    policy.moduleId,
    { $set: { state, lastTool: policy.tool } },
    { new: true }
  ).lean();
}

async function claim(policy) {
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + LEASE_MS);
  return ModuleRecoveryState.findOneAndUpdate(
    {
      _id: policy.moduleId,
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
        leaseUntil,
        lastAttemptAt: now,
        lastTool: policy.tool
      }
    },
    { new: true }
  ).lean();
}

async function finishSuccess(policy) {
  const now = new Date();
  return ModuleRecoveryState.findOneAndUpdate(
    { _id: policy.moduleId, leaseOwner: owner },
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
    { new: true }
  ).lean();
}

async function finishFailure(policy, error) {
  const now = new Date();
  const current = await ModuleRecoveryState.findById(policy.moduleId).lean();
  const inWindow =
    current?.windowStartedAt && now.getTime() - new Date(current.windowStartedAt).getTime() <= FAILURE_WINDOW_MS;
  const failures = (inWindow ? current?.failuresInWindow || 0 : 0) + 1;
  const circuitOpen = failures >= MAX_FAILURES_IN_WINDOW;

  return ModuleRecoveryState.findOneAndUpdate(
    { _id: policy.moduleId, leaseOwner: owner },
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
    { new: true }
  ).lean();
}

async function dependencyHealthy(ids) {
  for (const id of ids) {
    const health = await require("./moduleRegistry").check(id);
    if (!health || health.status !== "healthy") return false;
  }
  return true;
}

async function recover(policy, observed) {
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

  try {
    const result = await require("./systemTasks").run(
      {
        kind: "module_auto_recovery",
        title: "Auto recovery: " + policy.moduleId,
        metadata: { module: policy.moduleId, tool: policy.tool, reason: observed.reason }
      },
      task =>
        require("./repairTools").run(policy.tool, {
          progress: (percent, message) => task.update(percent, message)
        })
    );

    require("./moduleRegistry").clear();
    const after = await require("./moduleRegistry").check(policy.moduleId);
    if (after.status !== "healthy") throw new Error("module_still_degraded:" + after.reason);

    await finishSuccess(policy);
    await require("./audit").record(null, {
      action: "module.auto_recovery.success",
      resource: "module",
      target: policy.moduleId,
      metadata: { tool: policy.tool, reason: observed.reason }
    });
    await require("./incidents")
      .setStatus(incident._id, "resolved", null)
      .catch(() => {});
    logger.info("module.auto_recovery_success", {
      module: policy.moduleId,
      tool: policy.tool,
      reason: observed.reason
    });
    return result;
  } catch (error) {
    const state = await finishFailure(policy, error);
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

async function evaluate(policy) {
  const health = await require("./moduleRegistry").check(policy.moduleId);
  if (!health || health.status !== "degraded" || health.reason !== policy.reason) {
    if (health?.status === "healthy" || health?.status === "disabled") await setHealthy(policy.moduleId);
    return { moduleId: policy.moduleId, status: health?.status || "unknown", action: "none" };
  }

  const dependenciesOk = await dependencyHealthy(policy.dependencies);
  const observed = await recordObservation(policy, health.reason, !dependenciesOk);
  if (!dependenciesOk) return { moduleId: policy.moduleId, status: "blocked", action: "none" };
  if (observed.state === "circuit_open") return { moduleId: policy.moduleId, status: "circuit_open", action: "none" };
  if (observed.state === "cooldown") return { moduleId: policy.moduleId, status: "cooldown", action: "none" };
  if (observed.consecutiveFailures < FAILURES_REQUIRED)
    return { moduleId: policy.moduleId, status: "observing", action: "none" };

  const claimed = await claim(policy);
  if (!claimed) return { moduleId: policy.moduleId, status: "contended", action: "none" };
  await recover(policy, health);
  return { moduleId: policy.moduleId, status: "attempted", action: policy.tool };
}

async function tick() {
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
  const states = await ModuleRecoveryState.find({}).sort({ _id: 1 }).lean();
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
  evaluate,
  tick,
  status,
  init,
  stop
};
