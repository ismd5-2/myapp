/** Host-mediated storage binds every call to the authenticated user and declared addon permissions. */
const { Worker } = require("node:worker_threads");
const path = require("node:path");
const AddonData = require("../../models/AddonData");
const AppError = require("../appError");
const logger = require("../logger");
const pkg = require("./package");
const publicShares = require("./publicShares");
const governance = require("./governance");
const editorContent = require("./editorContent");
const { addonScope } = require("../egress/scopes");
let active = 0;
const counts = new Map();
const DEFAULT_STORAGE_BYTES = 64 * 1024;
const LARGE_STORAGE_BYTES = 6 * 1024 * 1024;

async function storage(addon, owner, action, key, value, quotaBytes = DEFAULT_STORAGE_BYTES, maxKeys = 100) {
  if (action !== "list" && !pkg.key(key)) throw new Error("Invalid storage key");
  const id = `${addon}:${owner}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const doc = await AddonData.findById(id).lean();
    const values = { ...(doc?.values || {}) };
    if (action === "list") return values;
    if (action === "get") return Object.hasOwn(values, key) ? values[key] : null;
    if (action === "remove") delete values[key];
    else values[key] = value;
    if (
      (maxKeys && Object.keys(values).length > maxKeys) ||
      (quotaBytes && Buffer.byteLength(JSON.stringify(values)) > quotaBytes)
    )
      throw new Error(
        `Storage quota exceeded (${maxKeys || "unlimited"} keys / ${quotaBytes ? Math.round(quotaBytes / 1024) : "unlimited"} KiB per owner)`
      );
    if (!doc) {
      try {
        await AddonData.create({ _id: id, addon, owner, values, revision: 1 });
        return true;
      } catch (error) {
        if (error.code === 11000) continue;
        throw error;
      }
    }
    const result = await AddonData.updateOne(
      { _id: id, revision: doc.revision },
      { $set: { values }, $inc: { revision: 1 } }
    );
    if (result.modifiedCount === 1) return true;
  }
  throw new Error("Concurrent storage update; retry the request");
}
async function hostCall(definition, user, method, args, state = {}) {
  const permissions = new Set(definition.permissions);
  const limits = state.limits || governance.budget(definition, user);
  if (method === "noteContent" && definition.id === "personal-notes" && permissions.has("storage:own") && user?.id) {
    const max = limits.noteBodyChars ?? 10000;
    return editorContent(args[0], max || Infinity, () => new Error("INVALID_TEXT"));
  }
  if (["get", "set", "remove", "list"].includes(method) && permissions.has("storage:own") && user?.id) {
    const quotaBytes = limits.storageBytes;
    const [key, value] = args;
    return storage(definition.id, user.id, method, key, value, quotaBytes, limits.storageKeys);
  }
  if (["publicShareSet", "publicShareRemove"].includes(method) && permissions.has("public:share") && user?.id) {
    const [slug, key, value, options] = args;
    return method === "publicShareSet"
      ? publicShares.set(definition.id, user.id, slug, key, value, options)
      : publicShares.remove(definition.id, user.id, slug, key);
  }

  // Shared writes are admin-only, even if the addon exposes a user-facing endpoint.
  if (["sharedGet", "sharedSet"].includes(method) && permissions.has("storage:shared") && user?.role === "admin")
    return storage(
      definition.id,
      "shared",
      method === "sharedGet" ? "get" : "set",
      args[0],
      args[1],
      limits.storageBytes,
      limits.storageKeys
    );
  if (method === "notify" && permissions.has("notifications:own") && user?.id) {
    const [title, message] = args;
    if (typeof title !== "string" || typeof message !== "string" || title.length > 160 || message.length > 2000)
      throw new Error("Invalid notification");
    return require("../notification").create({ userId: user.id, title, message, category: "addons" });
  }
  if (method === "networkRequest" && permissions.has("network:outbound")) {
    state.networkRequests = Number(state.networkRequests || 0) + 1;
    if (limits.networkRequests && state.networkRequests > limits.networkRequests)
      throw new AppError(429, "addons.budget_exceeded");
    const input = args[0];
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new AppError(400, "errors.validation");
    return require("../cronHttp").runHttp(
      {
        ...input,
        outbound: "inherit",
        timeoutSeconds: Math.max(1, Math.min(10, Number(input.timeoutSeconds) || 10)),
        saveResponse: input.saveResponse !== false
      },
      { scope: addonScope(definition.id) }
    );
  }
  if (method === "log") {
    logger.info("addon.message", { addon: definition.id, message: String(args[0]).slice(0, 1000) });
    return true;
  }
  throw new Error("Addon permission denied");
}
async function run(directory, definition, request = {}, validateOnly = false) {
  const limits = governance.budget(definition, request.user);
  if (
    (limits.nodeConcurrency && active >= limits.nodeConcurrency) ||
    (limits.maxConcurrent && (counts.get(definition.id) || 0) >= limits.maxConcurrent)
  )
    throw governance.capacityError();
  if (limits.bodyBytes && Buffer.byteLength(JSON.stringify(request.body || {})) > limits.bodyBytes)
    throw new AppError(413, "errors.payload_too_large");
  active++;
  counts.set(definition.id, (counts.get(definition.id) || 0) + 1);
  try {
    return await new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, "worker.js"), {
        workerData: { entry: path.join(directory, definition.entry), request, validateOnly, limits },
        execArgv: [
          "--permission",
          "--allow-fs-read=" + directory,
          "--allow-fs-read=" + path.join(__dirname, "worker.js")
        ],
        env: { NODE_ENV: process.env.NODE_ENV || "production" },
        resourceLimits: {
          ...(limits.workerMemoryMb ? { maxOldGenerationSizeMb: limits.workerMemoryMb } : {}),
          maxYoungGenerationSizeMb: Math.min(24, Math.max(16, Math.floor(limits.workerMemoryMb / 4))),
          stackSizeMb: 4
        },
        stdout: true,
        stderr: true
      });
      let settled = false,
        calls = 0,
        loggedBytes = 0;
      const hostState = { limits, networkRequests: 0 };
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        require("./limitTimer").cancel(timer);
        worker.terminate().catch(() => {});
        error ? reject(error) : resolve(value);
      };
      const timer = limits.runtimeMs
        ? require("./limitTimer").schedule(limits.runtimeMs, () => finish(new AppError(504, "addons.timeout")))
        : null;
      const output = chunk => {
        loggedBytes += chunk.length;
        if (!limits.stdoutBytes || loggedBytes <= limits.stdoutBytes)
          logger.info("addon.stdout", { addon: definition.id, message: chunk.toString().slice(0, 1000) });
      };
      worker.stdout.on("data", output);
      worker.stderr.on("data", output);
      worker.on("error", error => finish(error));
      worker.on("exit", () => {
        if (!settled) finish(new Error("Addon worker exited without a result"));
      });
      worker.on("message", async message => {
        if (settled) return;
        if (message.type === "result") {
          try {
            const json = JSON.stringify(message.value);
            if (limits.responseBytes && Buffer.byteLength(json || "null") > limits.responseBytes)
              throw new Error("Addon response too large");
            finish(null, JSON.parse(json || "null"));
          } catch (error) {
            finish(error);
          }
        } else if (message.type === "failure") {
          const error = new Error(message.message);
          error.stack = message.stack;
          finish(error);
        } else if (message.type === "rpc") {
          if ((limits.hostCalls && ++calls > limits.hostCalls) || validateOnly)
            return finish(new Error("Addon host call limit exceeded"));
          try {
            const value = await hostCall(definition, request.user, message.method, message.args || [], hostState);
            if (!settled) worker.postMessage({ id: message.id, value });
          } catch (error) {
            if (!settled) worker.postMessage({ id: message.id, error: error.message });
          }
        }
      });
    });
  } finally {
    active--;
    counts.set(definition.id, Math.max(0, (counts.get(definition.id) || 1) - 1));
  }
}
module.exports = { run, hostCall, storage, DEFAULT_STORAGE_BYTES, LARGE_STORAGE_BYTES };
