"use strict";

const crypto = require("node:crypto");
const { setTimeout: pause } = require("node:timers/promises");
const Device = require("../models/AndroidDevice");
const Command = require("../models/AndroidCommand");
const AuthSession = require("../models/AuthSession");
const User = require("../models/User");
const accountControl = require("./accountControl");
const Lease = require("../models/AndroidAutomationLease");
const permissions = require("./adminPermissions");
const devices = require("./androidDevices");
const protocol = require("./androidProtocol");
const { runWorkflow } = require("./androidAutomationWorkflow");
const leaseGuard = require("./androidAutomationLeaseGuard");

const MAX_LEASE_MS = 135000;
const RECEIPT_WAIT_MS = 32000;
const RECEIPT_POLL_MS = 150;

function fail(reason) {
  const error = new Error("ANDROID_AUTOMATION_" + reason);
  error.code = "ANDROID_AUTOMATION_" + reason;
  return error;
}
function allowed(req, scope) {
  if (
    !req?.user?._id ||
    !req.authSessionId ||
    !permissions.can(req.user, "android.write") ||
    (["ui.read", "screen.read"].includes(scope) && !permissions.can(req.user, "android.read"))
  )
    return false;
  return true;
}
async function verifySession(req, scope) {
  const session = await AuthSession.exists({
    _id: req.authSessionId,
    user: req.user._id,
    revokedAt: null,
    expiresAt: { $gt: new Date() }
  });
  if (!session) return false;
  const current = await User.findById(req.user._id).select("active status role permissions accountControl").lean();
  try {
    accountControl.assertAccess(current);
  } catch {
    return false;
  }
  return allowed({ user: current, authSessionId: req.authSessionId }, scope);
}
async function reserve(deviceId, session) {
  const token = crypto.randomUUID();
  const now = new Date();
  try {
    const result = await Lease.findOneAndUpdate(
      { _id: deviceId, expiresAt: { $lte: now } },
      { $set: { token, session, expiresAt: new Date(Date.now() + MAX_LEASE_MS) } },
      { upsert: true, returnDocument: "after" }
    );
    if (!result || result.token !== token) throw fail("DEVICE_LOCKED");
  } catch (error) {
    if (error?.code === 11000) throw fail("DEVICE_LOCKED");
    throw error;
  }
  return token;
}
async function release(deviceId, token) {
  await Lease.updateOne({ _id: deviceId, token }, { $set: { expiresAt: new Date(0) } });
}
async function awaitReceipt(req, deviceId, command, signal, connectionId) {
  const until = Date.now() + RECEIPT_WAIT_MS;
  let cancelledAt = 0;
  for (;;) {
    // Cancellation must not discard a successful receipt already arriving
    // from Android. Briefly reconcile its state without retrying the UI action.
    if (signal?.aborted && !cancelledAt) cancelledAt = Date.now();
    const row = await Command.findOne({
      device: deviceId,
      requestId: command.requestId,
      session: String(req.authSessionId)
    })
      .select("state errorCode connectionId")
      .lean();
    if (!row) throw fail("RECEIPT_MISSING");
    if (row.connectionId !== connectionId) throw fail("DEVICE_CONNECTION_CHANGED");
    if (row.state === "succeeded") {
      // A delayed receipt cannot disclose a UI snapshot to a revoked session.
      if (
        !(await verifySession(
          req,
          command.name === "inspect" ? "ui.read" : command.name === "ocr" ? "screen.read" : undefined
        )) ||
        !allowed(req, command.name === "inspect" ? "ui.read" : command.name === "ocr" ? "screen.read" : undefined)
      )
        throw fail("SESSION_REVOKED");
      if (command.name === "inspect")
        return { ok: true, snapshot: await devices.automationSnapshot(req, deviceId, command.requestId) };
      if (command.name === "ocr")
        return { ok: true, ocr: await devices.automationOcr(req, deviceId, command.requestId) };
      return { ok: true };
    }
    if (row.state === "failed") throw fail("DEVICE_COMMAND_FAILED");
    if (row.state === "unknown") throw fail("OUTCOME_UNKNOWN");
    const current = await Device.findOne({ _id: deviceId, revokedAt: null })
      .select("connectionId controller controllerUntil")
      .lean();
    if (
      !current ||
      current.connectionId !== connectionId ||
      current.controller !== String(req.authSessionId) ||
      !current.controllerUntil ||
      new Date(current.controllerUntil).getTime() <= Date.now()
    )
      throw fail("DEVICE_SESSION_CHANGED");
    if (cancelledAt && Date.now() - cancelledAt >= 1500) throw fail("CANCELLED_OUTCOME_UNKNOWN");
    if (Date.now() >= until) throw fail("OUTCOME_UNKNOWN");
    // Do not abort the short poll: wait for a definitive receipt or the grace
    // deadline. If still pending, keep the unknown-outcome lease fenced.
    await pause(Math.min(RECEIPT_POLL_MS, until - Date.now()));
  }
}
// Only call from an authenticated route protected by admin + recentAuth.
// Existing androidDevices.dispatch is the sole transport and audit owner.
async function execute(req, deviceId, workflow, options = {}) {
  protocol.deviceId(deviceId);
  if (!allowed(req)) throw fail("FORBIDDEN");
  if (!(await verifySession(req))) throw fail("SESSION_REVOKED");
  const session = String(req.authSessionId);
  const token = await reserve(deviceId, session);
  // Once a command may have reached Android, retain the lease until its TTL on uncertain outcomes.
  let commandInFlight = false,
    leaseTimer = null,
    renewing = false,
    lockTimer = null,
    renewingLock = false;

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    if (options.signal?.aborted) throw fail("CANCELLED");
    // Refuse to steal another person's control lease.
    await devices.claim(req, deviceId);
    const baseline = await Device.findOne({ _id: deviceId, revokedAt: null })
      .select("connectionId controller controllerUntil")
      .lean();
    if (!baseline?.connectionId || baseline.controller !== session) throw fail("DEVICE_OFFLINE");
    const connectionId = baseline.connectionId;
    if (options.unbounded) {
      leaseTimer = setInterval(async () => {
        if (renewing) return;
        renewing = true;
        try {
          if (
            !(await verifySession(req)) ||
            (typeof options.assertActive === "function" && !(await options.assertActive()))
          )
            throw fail("SESSION_REVOKED");
          const lock = await Lease.updateOne(
            { _id: deviceId, token, session, expiresAt: { $gt: new Date() } },
            { $set: { expiresAt: new Date(Date.now() + MAX_LEASE_MS) } }
          );
          if (!lock.matchedCount) throw fail("DEVICE_LOCKED");
          await devices.claim(req, deviceId);
        } catch {
          controller.abort();
        } finally {
          renewing = false;
        }
      }, 10000);
      leaseTimer.unref();
    }
    const host = {
      runId: options.runId || crypto.randomUUID(),
      signal: controller.signal,
      timeoutMs: options.timeoutMs ?? 120000,
      unbounded: options.unbounded === true,
      authorize: async ({ scope }) => {
        if (controller.signal.aborted || !allowed(req, scope) || !(await verifySession(req, scope))) return false;
        if (typeof options.assertActive === "function" && !(await options.assertActive())) return false;
        const now = new Date();
        const lock = await Lease.exists({ _id: deviceId, token, session, expiresAt: { $gt: now } });
        if (!lock) return false;
        await devices.claim(req, deviceId);
        return !!(await Device.exists({
          _id: deviceId,
          connectionId,
          revokedAt: null,
          controller: session,
          controllerUntil: { $gt: new Date() }
        }));
      },
      dispatch: async command => {
        if (controller.signal.aborted) throw fail("CANCELLED");
        // Preserve Express request methods (notably req.get for audit context) without mutating req.body.
        const commandRequest = Object.create(req);
        commandRequest.body = command;
        leaseGuard.attach(commandRequest, { deviceId, session, token });
        // Even a lock request with UNKNOWN outcome keeps its Mongo fencing
        // lease; an unknown acquire may have reached the device. For a known
        // lock receipt, await through cancellation to release in finally.
        const lockCommand = ["automation_begin", "automation_end", "automation_renew"].includes(command.name);
        commandInFlight = true;
        const result = await devices.dispatch(commandRequest, deviceId);
        if (!["running", "succeeded"].includes(result.state)) throw fail("OUTCOME_UNKNOWN");
        try {
          const receipt = await awaitReceipt(
            req,
            deviceId,
            command,
            lockCommand ? undefined : controller.signal,
            connectionId
          );
          commandInFlight = false;
          return receipt;
        } catch (error) {
          // A recorded explicit failure is safe to release, unlike an unknown outcome.
          if (error.code === "ANDROID_AUTOMATION_DEVICE_COMMAND_FAILED") commandInFlight = false;
          throw error;
        }
      },
      onEvent: typeof options.onEvent === "function" ? options.onEvent : undefined
    };
    // Device-side lock is separate from Mongo lease: local scripts use the same IUiShell.
    // Always ask Android to acquire it before any Admin workflow step.
    await host.dispatch(protocol.command({ requestId: crypto.randomUUID(), name: "automation_begin" }));
    if (options.unbounded) {
      // Keep the device-side lock alive while a continuous script is sleeping.
      // Mongo lease renewal alone cannot prevent an offline local script taking over.
      lockTimer = setInterval(async () => {
        if (controller.signal.aborted || commandInFlight || renewingLock) return;
        renewingLock = true;
        try {
          const command = protocol.command({ requestId: crypto.randomUUID(), name: "automation_renew" });
          const request = Object.create(req);
          request.body = command;
          leaseGuard.attach(request, { deviceId, session, token });
          const receipt = await devices.dispatch(request, deviceId);
          if (!["running", "succeeded"].includes(receipt.state)) throw fail("DEVICE_LOCKED");
          await awaitReceipt(req, deviceId, command, controller.signal, connectionId);
        } catch {
          controller.abort();
        } finally {
          renewingLock = false;
        }
      }, 120000);
      lockTimer.unref();
    }
    let output;
    try {
      output = await runWorkflow(workflow, host);
    } finally {
      clearInterval(lockTimer);
      // Release even if a workflow throws/cancels. Never retry a UI action.
      const unlock = protocol.command({ requestId: crypto.randomUUID(), name: "automation_end" });
      try {
        const request = Object.create(req);
        request.body = unlock;
        leaseGuard.attach(request, { deviceId, session, token });
        const receipt = await devices.dispatch(request, deviceId);
        if (receipt.state === "running" || receipt.state === "succeeded")
          await awaitReceipt(req, deviceId, unlock, undefined, connectionId);
      } catch {
        // Device lock has a bounded TTL and is also cleared on socket disconnect.
      }
    }
    // A revoked login or disabled script must not receive previously collected text.
    if (
      !(await verifySession(req, Object.keys(output.outputs).length ? "ui.read" : undefined)) ||
      (Object.keys(output.outputs).length && !allowed(req, "ui.read")) ||
      (typeof options.assertActive === "function" && !(await options.assertActive()))
    ) {
      throw fail("SESSION_REVOKED");
    }
    return output;
  } catch (error) {
    if (commandInFlight) error.outcomeUnknown = true;
    throw error;
  } finally {
    clearInterval(leaseTimer);
    clearInterval(lockTimer);
    controller.abort();
    options.signal?.removeEventListener("abort", onAbort);
    if (!commandInFlight) await release(deviceId, token);
    // Do not release the user's existing Android control lease.
  }
}

module.exports = { execute, reserve, release, awaitReceipt };
