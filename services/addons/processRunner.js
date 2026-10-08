const { fork } = require("node:child_process");
const path = require("node:path");
const AppError = require("../appError");
const governance = require("./governance");
const children = new Map();
let active = 0;

async function run(directory, definition, request = {}, { phase = "request", route, timeoutMs } = {}) {
  const limits = governance.budget(definition);
  const owned = children.get(definition.id) || new Set();
  if (active >= 4 || owned.size >= limits.maxConcurrent) throw new AppError(429, "addons.busy");
  const input = JSON.stringify(request);
  if (Buffer.byteLength(input) > limits.bodyBytes) throw new AppError(413, "errors.payload_too_large");
  active++;
  try {
    return await new Promise((resolve, reject) => {
      const bootstrap = path.join(__dirname, "processChild.js");
      const child = fork(bootstrap, [], {
        cwd: directory,
        env: { NODE_ENV: process.env.NODE_ENV || "production" },
        execArgv: [
          "--max-old-space-size=" + limits.workerMemoryMb,
          "--permission",
          "--allow-fs-read=" + directory,
          "--allow-fs-read=" + bootstrap
        ],
        stdio: ["ignore", "pipe", "pipe", "ipc"]
      });
      owned.add(child);
      children.set(definition.id, owned);
      let outcome,
        settled = false,
        calls = 0,
        bytes = 0;
      const state = {};
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        outcome = { error, value };
        clearTimeout(timer);
        child.kill("SIGKILL");
      };
      child.cancelAddon = () => finish(new AppError(409, "addons.busy"));
      const timer = setTimeout(
        () => finish(new AppError(504, "addons.timeout")),
        Math.min(limits.runtimeMs, timeoutMs || limits.runtimeMs)
      );
      const output = chunk => {
        bytes += chunk.length;
        if (bytes > 4096) finish(new AppError(429, "addons.budget_exceeded"));
      };
      child.stdout.on("data", output);
      child.stderr.on("data", output);
      child.on("error", error => finish(error));
      child.on("close", () => {
        clearTimeout(timer);
        owned.delete(child);
        if (!owned.size) children.delete(definition.id);
        const error = outcome?.error || (!outcome && new AppError(500, "addons.execution_failed"));
        error ? reject(error) : resolve(outcome.value);
      });
      child.on("message", async message => {
        if (settled) return;
        if (message.type === "result") {
          try {
            if (typeof message.json !== "string" || Buffer.byteLength(message.json) > limits.responseBytes)
              throw new AppError(413, "errors.payload_too_large");
            finish(null, JSON.parse(message.json));
          } catch (error) {
            finish(error);
          }
        } else if (message.type === "failure") {
          finish(new AppError(500, "addons.execution_failed"));
        } else if (message.type === "rpc") {
          if (
            ++calls > limits.hostCalls ||
            phase === "validate" ||
            !Array.isArray(message.args) ||
            Buffer.byteLength(JSON.stringify(message.args)) > limits.bodyBytes
          )
            return finish(new AppError(429, "addons.budget_exceeded"));
          try {
            const value = await require("./runtime").hostCall(
              definition,
              request.user,
              message.method,
              message.args || [],
              state
            );
            if (!settled && child.connected) child.send({ type: "reply", id: message.id, value }, () => {});
          } catch (error) {
            if (!settled && child.connected)
              child.send({ type: "reply", id: message.id, error: String(error.message).slice(0, 1000) }, () => {});
          }
        }
      });
      child.send(
        {
          type: "run",
          entry: path.join(directory, definition.native.entry),
          routes: definition.native.routes,
          phase,
          export: route || definition.native.routes[0]?.export,
          request: JSON.parse(input),
          responseBytes: limits.responseBytes
        },
        error => {
          if (error) finish(error);
        }
      );
    });
  } finally {
    active--;
  }
}
function cancel(id) {
  for (const child of children.get(id) || []) child.cancelAddon();
}
function stop() {
  for (const id of children.keys()) cancel(id);
}
module.exports = { run, cancel, stop, active: () => active };
