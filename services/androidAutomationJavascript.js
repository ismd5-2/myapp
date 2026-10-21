"use strict";

const path = require("node:path");
const { Worker } = require("node:worker_threads");

let active = 0;
function failure(reason) {
  const error = new Error("ANDROID_WORKFLOW_" + reason);
  error.code = "ANDROID_WORKFLOW_" + reason;
  return error;
}

// The worker runs a separate QuickJS WebAssembly interpreter. No Node object,
// module loader, network, filesystem, credentials or arbitrary host function
// is injected into that interpreter. Only JSON steps cross this boundary.
function runJavascript(source, executeStep, { signal, timeoutMs, unbounded = false }) {
  if (signal?.aborted) return Promise.reject(failure("CANCELLED"));
  if (active >= 2) return Promise.reject(failure("JS_BUSY"));
  active++;
  return new Promise((resolve, reject) => {
    let worker,
      timer,
      finished = false,
      pending = false,
      expected = 1;
    const abort = () => finish(failure("CANCELLED"));
    function finish(error) {
      if (finished) return;
      finished = true;
      active--;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (worker) void worker.terminate();
      if (error) reject(error);
      else resolve();
    }
    try {
      worker = new Worker(path.join(__dirname, "androidAutomationJavascriptWorker.js"), {
        workerData: { source, unbounded },
        env: {},
        execArgv: [],
        stdout: true,
        stderr: true,
        resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 2 }
      });
      // Drain library diagnostics without logging user-provided program text.
      worker.stdout.resume();
      worker.stderr.resume();
      if (!unbounded) timer = setTimeout(() => finish(failure("TIMEOUT_UNKNOWN")), timeoutMs);
      signal?.addEventListener("abort", abort, { once: true });
      worker.on("error", () => finish(failure("JS_RUNTIME_FAILED")));
      worker.on("exit", () => {
        if (!finished) finish(failure("JS_RUNTIME_FAILED"));
      });
      worker.on("message", async message => {
        if (finished) return;
        if (message?.type === "done" && !pending) return finish();
        if (message?.type === "failed") return finish(failure("JS_RUNTIME_FAILED"));
        if (
          message?.type !== "step" ||
          pending ||
          message.id !== expected++ ||
          typeof message.json !== "string" ||
          Buffer.byteLength(message.json) > 131072
        ) {
          return finish(failure("JS_PROTOCOL"));
        }
        let step;
        try {
          step = JSON.parse(message.json);
        } catch {
          return finish(failure("JS_PROTOCOL"));
        }
        pending = true;
        try {
          const result = await executeStep(step);
          if (!finished) worker.postMessage({ id: message.id, json: JSON.stringify(result) });
          pending = false;
        } catch (error) {
          // A script cannot catch a failed/unknown device command and issue another.
          finish(error);
        }
      });
    } catch {
      finish(failure("JS_RUNTIME_FAILED"));
    }
  });
}
module.exports = { runJavascript };
