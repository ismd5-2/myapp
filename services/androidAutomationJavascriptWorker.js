"use strict";

const { parentPort, workerData } = require("node:worker_threads");
const { newQuickJSAsyncWASMModule, newVariant, RELEASE_ASYNC } = require("quickjs-emscripten");

async function main() {
  // Fixed WASM linear memory also bounds allocations outside QuickJS accounting.
  const variant = newVariant(RELEASE_ASYNC, { wasmMemory: new WebAssembly.Memory({ initial: 256, maximum: 256 }) });
  const module = await newQuickJSAsyncWASMModule(variant);
  const context = module.newContext();
  const runtime = context.runtime;
  runtime.setMemoryLimit(8 * 1024 * 1024);
  runtime.setMaxStackSize(256 * 1024);
  let cpuDeadline = Date.now() + 2000;
  runtime.setInterruptHandler(() => !workerData.unbounded && Date.now() >= cpuDeadline);
  let sequence = 0;
  const bridge = context.newAsyncifiedFunction("__step", async handle => {
    const json = context.getString(handle);
    if (Buffer.byteLength(json) > 131072) throw new Error("STEP_TOO_LARGE");
    const id = ++sequence;
    const started = Date.now();
    const result = await new Promise(resolve => {
      const listener = message => {
        if (message?.id !== id) return;
        parentPort.removeListener("message", listener);
        resolve(message.json);
      };
      parentPort.on("message", listener);
      parentPort.postMessage({ type: "step", id, json });
    });
    // Device wait time is excluded from the 2s interpreter CPU budget.
    cpuDeadline += Date.now() - started;
    return context.newString(result);
  });
  context.setProp(context.global, "__step", bridge);
  bridge.dispose();
  try {
    const bootstrap = context.evalCode(`
      const api = Object.freeze({
        step: step => JSON.parse(__step(JSON.stringify(step))),
        click: selector => api.step({type:"tapElement", selector}),
        readText: selector => api.step({type:"readText", selector, output:"value"}).value,
        readOcr: () => api.step({type:"readOcr", output:"value"}).value,
        sleep: ms => api.step({type:"sleep", ms}),
        command: (operation, args = {}) => api.step({type:"command", operation, args})
      });
    `);
    context.unwrapResult(bootstrap).dispose();
    const result = await context.evalCodeAsync(
      '"use strict";\n(function(){\n' + workerData.source + "\n})();",
      "automation.js",
      { type: "global" }
    );
    // Promise jobs are deliberately unsupported: api methods are synchronous
    // within QuickJS, while host/device execution is asynchronous and serialized.
    const value = context.unwrapResult(result);
    const state = context.getPromiseState(value);
    const ordinary = state.notAPromise === true;
    if (state.value && state.value !== value) state.value.dispose();
    if (state.error?.dispose) state.error.dispose();
    value.dispose();
    if (!ordinary) throw new Error("ASYNC_PROGRAM_UNSUPPORTED");
    if (runtime.hasPendingJob()) throw new Error("ASYNC_PROGRAM_UNSUPPORTED");
    parentPort.postMessage({ type: "done" });
  } finally {
    context.dispose();
  }
}
main().catch(() => parentPort.postMessage({ type: "failed" }));
