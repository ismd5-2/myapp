"use strict";

const crypto = require("node:crypto");
const { setTimeout: sleep } = require("node:timers/promises");
const contract = require("./androidAutomationContract");
const { runJavascript } = require("./androidAutomationJavascript");

// JSON steps and isolated QuickJS programs share authorization and budgets.
const FORMAT_VERSION = 1;
const MAX_STEPS = 60;
const MAX_TOTAL_SLEEP_MS = 30000;
const MAX_RUNTIME_MS = 120000;
const ID = /^[a-z][a-z0-9_-]{2,63}$/;
const OUTPUT = /^[a-z][a-zA-Z0-9_]{0,39}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const FIELDS = ["resourceId", "text", "contentDescription", "class"];
const SELECTOR_KEYS = [...FIELDS, "match", "enabled", "clickable", "occurrence"];
const available = new Map(contract.capabilities().available.map(item => [item.operation, item]));
const validScopes = new Set([...available.values()].map(item => item.scope));

function failure(code) {
  const error = new Error("ANDROID_WORKFLOW_" + code);
  error.code = "ANDROID_WORKFLOW_" + code;
  return error;
}
function reject(code) {
  throw failure(code);
}
function object(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}
function exactKeys(value, allowed) {
  if (!object(value) || Object.keys(value).some(key => !allowed.includes(key))) reject("INVALID_SCHEMA");
}
function boundedString(value, maxLength, pattern) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    !value.includes("\u0000") &&
    (!pattern || pattern.test(value))
  );
}
function selectorCopy(selector) {
  exactKeys(selector, SELECTOR_KEYS);
  const selected = FIELDS.filter(field => Object.hasOwn(selector, field));
  if (!selected.length) reject("INVALID_SELECTOR");
  for (const field of selected) {
    if (!boundedString(selector[field], 300)) reject("INVALID_SELECTOR");
  }
  if (selector.match !== undefined && !["exact", "contains"].includes(selector.match)) reject("INVALID_SELECTOR");
  for (const field of ["enabled", "clickable"]) {
    if (selector[field] !== undefined && typeof selector[field] !== "boolean") reject("INVALID_SELECTOR");
  }
  if (
    selector.occurrence !== undefined &&
    (!Number.isInteger(selector.occurrence) || selector.occurrence < 0 || selector.occurrence > 2499)
  )
    reject("INVALID_SELECTOR");
  return Object.fromEntries(Object.keys(selector).map(key => [key, selector[key]]));
}
function validateWorkflow(raw) {
  exactKeys(raw, ["formatVersion", "id", "title", "scopes", "steps", "javascript", "executionMode"]);
  const unbounded = raw.executionMode === "continuous";
  if (raw.executionMode !== undefined && !["once", "continuous"].includes(raw.executionMode)) reject("INVALID_SCHEMA");
  let size;
  try {
    size = Buffer.byteLength(JSON.stringify(raw), "utf8");
  } catch {
    reject("INVALID_SCHEMA");
  }
  if (size > 131072) reject("TOO_LARGE");
  if (
    raw.formatVersion !== FORMAT_VERSION ||
    !boundedString(raw.id, 64, ID) ||
    !boundedString(raw.title, 120) ||
    !Array.isArray(raw.scopes) ||
    !raw.scopes.length ||
    raw.scopes.length > validScopes.size ||
    raw.scopes.some(scope => !validScopes.has(scope)) ||
    new Set(raw.scopes).size !== raw.scopes.length ||
    (raw.javascript === undefined &&
      (!Array.isArray(raw.steps) || !raw.steps.length || (!unbounded && raw.steps.length > MAX_STEPS)))
  )
    reject("INVALID_SCHEMA");

  if (raw.javascript !== undefined) {
    if (raw.steps !== undefined || !boundedString(raw.javascript, 100000)) reject("INVALID_SCHEMA");
    return {
      formatVersion: FORMAT_VERSION,
      id: raw.id,
      title: raw.title,
      scopes: [...raw.scopes],
      ...(unbounded ? { executionMode: "continuous" } : {}),
      javascript: raw.javascript
    };
  }
  const outputNames = new Set();
  function checkSteps(items, depth) {
    if (!Array.isArray(items) || !items.length || depth > 4 || (!unbounded && items.length > MAX_STEPS))
      reject("INVALID_SCHEMA");
    let worstSteps = 0;
    let sleepMs = 0;
    const steps = items.map(step => {
      exactKeys(step, [
        "type",
        "operation",
        "args",
        "selector",
        "output",
        "ms",
        "operator",
        "value",
        "then",
        "else",
        "times",
        "steps"
      ]);
      if (step.type === "sleep") {
        if (
          Object.keys(step).some(key => !["type", "ms"].includes(key)) ||
          !Number.isSafeInteger(step.ms) ||
          step.ms < 0 ||
          (!unbounded && step.ms > 10000)
        )
          reject("INVALID_STEP");
        sleepMs += step.ms;
        worstSteps++;
        return { type: "sleep", ms: step.ms };
      }
      if (step.type === "command") {
        if (
          Object.keys(step).some(key => !["type", "operation", "args"].includes(key)) ||
          !available.has(step.operation)
        )
          reject("INVALID_STEP");
        const entry = available.get(step.operation);
        if (!raw.scopes.includes(entry.scope)) reject("MISSING_SCOPE");
        const command = contract.commandFor(step.operation, step.args || {}, crypto.randomUUID());
        worstSteps++;
        return { type: "command", operation: step.operation, args: command.args };
      }
      if (step.type === "tapElement") {
        if (
          Object.keys(step).some(key => !["type", "selector"].includes(key)) ||
          !raw.scopes.includes("ui.read") ||
          !raw.scopes.includes("ui.control")
        )
          reject("MISSING_SCOPE_OR_SELECTOR");
        worstSteps++;
        return { type: "tapElement", selector: selectorCopy(step.selector) };
      }
      if (step.type === "readOcr") {
        if (
          Object.keys(step).some(key => !["type", "output"].includes(key)) ||
          !raw.scopes.includes("screen.read") ||
          !boundedString(step.output, 40, OUTPUT) ||
          outputNames.has(step.output)
        )
          reject("INVALID_STEP");
        outputNames.add(step.output);
        worstSteps++;
        return { type: "readOcr", output: step.output };
      }
      if (step.type === "readText") {
        if (
          Object.keys(step).some(key => !["type", "selector", "output"].includes(key)) ||
          !raw.scopes.includes("ui.read") ||
          !boundedString(step.output, 40, OUTPUT) ||
          outputNames.has(step.output)
        )
          reject("INVALID_STEP");
        outputNames.add(step.output);
        worstSteps++;
        return { type: "readText", selector: selectorCopy(step.selector), output: step.output };
      }
      if (step.type === "ifText") {
        if (
          Object.keys(step).some(key => !["type", "selector", "operator", "value", "then", "else"].includes(key)) ||
          !raw.scopes.includes("ui.read") ||
          !["equals", "contains", "notEquals"].includes(step.operator) ||
          !boundedString(step.value, 1000)
        )
          reject("INVALID_STEP");
        const thenBranch = checkSteps(step.then, depth + 1);
        const elseBranch =
          step.else === undefined || (Array.isArray(step.else) && step.else.length === 0)
            ? { steps: [], worstSteps: 0, sleepMs: 0 }
            : checkSteps(step.else, depth + 1);
        worstSteps += 1 + Math.max(thenBranch.worstSteps, elseBranch.worstSteps);
        sleepMs += Math.max(thenBranch.sleepMs, elseBranch.sleepMs);
        return {
          type: "ifText",
          selector: selectorCopy(step.selector),
          operator: step.operator,
          value: step.value,
          then: thenBranch.steps,
          else: elseBranch.steps
        };
      }
      if (step.type === "repeat") {
        if (
          Object.keys(step).some(key => !["type", "times", "steps"].includes(key)) ||
          (!(unbounded && step.times === "forever") &&
            (!Number.isSafeInteger(step.times) || step.times < 1 || (!unbounded && step.times > 10)))
        )
          reject("INVALID_STEP");
        const body = checkSteps(step.steps, depth + 1);
        worstSteps += 1 + step.times * body.worstSteps;
        sleepMs += step.times * body.sleepMs;
        return { type: "repeat", times: step.times, steps: body.steps };
      }
      reject("UNSUPPORTED_STEP");
    });
    if (!unbounded && worstSteps > MAX_STEPS) reject("WORKFLOW_BUDGET");
    if (!unbounded && sleepMs > MAX_TOTAL_SLEEP_MS) reject("SLEEP_BUDGET");
    return { steps, worstSteps, sleepMs };
  }
  const normalized = checkSteps(raw.steps, 0);
  return {
    formatVersion: FORMAT_VERSION,
    id: raw.id,
    title: raw.title,
    scopes: [...raw.scopes],
    ...(unbounded ? { executionMode: "continuous" } : {}),
    steps: normalized.steps
  };
}

async function runWorkflow(input, host) {
  const unbounded = host?.unbounded === true;
  const workflow = validateWorkflow(unbounded ? { ...input, executionMode: "continuous" } : input);
  if (workflow.executionMode === "continuous" && !unbounded) reject("CONTINUOUS_REQUIRES_BATCH");
  if (unbounded && !host.signal) reject("HOST_REQUIRED");
  if (
    !object(host) ||
    !UUID.test(host.runId || "") ||
    typeof host.authorize !== "function" ||
    typeof host.dispatch !== "function" ||
    (host.onEvent !== undefined && typeof host.onEvent !== "function")
  )
    reject("HOST_REQUIRED");
  const runtimeMs = unbounded ? Infinity : (host.timeoutMs ?? MAX_RUNTIME_MS);
  if (!unbounded && (!Number.isInteger(runtimeMs) || runtimeMs < 1 || runtimeMs > MAX_RUNTIME_MS))
    reject("INVALID_TIMEOUT");
  const expiresAt = Date.now() + runtimeMs;
  const outputs = Object.create(null);
  const check = () => {
    if (host.signal?.aborted) reject("CANCELLED");
    if (Date.now() >= expiresAt) reject("TIMEOUT_UNKNOWN");
  };
  // Timeout/cancellation never retries a possibly dispatched device action.
  async function limited(work) {
    check();
    let timer, abortHandler;
    const expiry = new Promise((_, rejectPromise) => {
      if (!unbounded)
        timer = setTimeout(() => rejectPromise(failure("TIMEOUT_UNKNOWN")), Math.max(1, expiresAt - Date.now()));
    });
    const cancelled = new Promise((_, rejectPromise) => {
      if (host.signal) {
        abortHandler = () => rejectPromise(failure("CANCELLED"));
        host.signal.addEventListener("abort", abortHandler, { once: true });
      }
    });
    try {
      return await Promise.race([Promise.resolve().then(work), expiry, cancelled]);
    } finally {
      clearTimeout(timer);
      if (host.signal && abortHandler) host.signal.removeEventListener("abort", abortHandler);
    }
  }
  async function permitted(operation) {
    const entry = available.get(operation);
    if (!entry || !workflow.scopes.includes(entry.scope)) reject("MISSING_SCOPE");
    const approved = await limited(() =>
      host.authorize({
        runId: host.runId,
        scriptId: workflow.id,
        operation,
        scope: entry.scope
      })
    );
    if (approved !== true) reject("NOT_AUTHORIZED");
  }
  async function send(operation, args = {}) {
    await permitted(operation);
    check();
    const cmd = contract.commandFor(operation, args, crypto.randomUUID());
    // dispatch must verify authenticated device/session, control lease, and transport fencing.
    const response = await limited(() => host.dispatch(cmd, { runId: host.runId, signal: host.signal }));
    if (response === null || response === undefined || response.ok === false || response.success === false)
      reject("DEVICE_COMMAND_FAILED");
    return response;
  }
  async function inspect() {
    const result = await send("ui.inspect");
    return result.snapshot || result;
  }
  let performed = 0;
  let totalSleep = 0;
  async function executeSteps(steps, prefix = "") {
    for (let index = 0; index < steps.length; index++) {
      const step = steps[index];
      const stepPath = prefix ? prefix + "." + index : String(index);
      check();
      if (++performed > MAX_STEPS && !unbounded) reject("WORKFLOW_BUDGET");
      if (host.onEvent)
        await limited(() =>
          host.onEvent({
            runId: host.runId,
            scriptId: workflow.id,
            index: stepPath,
            type: step.type,
            status: "started"
          })
        );
      if (step.type === "sleep") {
        totalSleep += step.ms;
        if (totalSleep > MAX_TOTAL_SLEEP_MS && !unbounded) reject("SLEEP_BUDGET");
        let remaining = step.ms;
        do {
          const duration = Math.min(remaining, 2147483647);
          await limited(() => sleep(duration, undefined, { signal: host.signal }));
          remaining -= duration;
        } while (remaining > 0);
      } else if (step.type === "command") {
        await send(step.operation, step.args);
      } else if (step.type === "readOcr") {
        const response = await send("screen.ocr");
        outputs[step.output] = response.ocr?.text ?? "";
      } else if (step.type === "readText") {
        outputs[step.output] = contract.readText(await inspect(), step.selector);
      } else if (step.type === "tapElement") {
        const snapshot = await inspect();
        const tap = contract.tapFromSnapshot(snapshot, step.selector);
        await send("ui.tapElement", tap.args);
      } else if (step.type === "ifText") {
        const actual = contract.readText(await inspect(), step.selector);
        const yes =
          step.operator === "contains"
            ? actual.includes(step.value)
            : step.operator === "notEquals"
              ? actual !== step.value
              : actual === step.value;
        if (yes) await executeSteps(step.then, stepPath + ".then");
        else await executeSteps(step.else, stepPath + ".else");
      } else if (step.type === "repeat") {
        for (let iteration = 0; step.times === "forever" || iteration < step.times; iteration++)
          await executeSteps(step.steps, stepPath + ".repeat" + iteration);
      }
      if (host.onEvent)
        await limited(() =>
          host.onEvent({
            runId: host.runId,
            scriptId: workflow.id,
            index: stepPath,
            type: step.type,
            status: "completed"
          })
        );
    }
  }
  if (workflow.javascript !== undefined) {
    await limited(() =>
      runJavascript(
        workflow.javascript,
        async step => {
          check();
          const checked = validateWorkflow({
            formatVersion: FORMAT_VERSION,
            id: workflow.id,
            title: workflow.title,
            scopes: workflow.scopes,
            ...(unbounded ? { executionMode: "continuous" } : {}),
            steps: [step]
          });
          await executeSteps(checked.steps, "js" + performed);
          return ["readText", "readOcr"].includes(step.type) ? { [step.output]: outputs[step.output] } : {};
        },
        { signal: host.signal, timeoutMs: unbounded ? undefined : Math.max(1, expiresAt - Date.now()), unbounded }
      )
    );
  } else {
    await executeSteps(workflow.steps);
  }
  return {
    status: "completed",
    runId: host.runId,
    scriptId: workflow.id,
    stepCount: performed,
    outputs: { ...outputs }
  };
}

module.exports = { FORMAT_VERSION, validateWorkflow, runWorkflow };
