/** Native addon job handlers are scoped and released with their package. */
const queue = require("../jobQueue");
const CoreJob = require("../../models/CoreJob");
const AppError = require("../appError");
const limitService = require("./limits");

module.exports = (id, limits) => {
  const prefix = "addon." + id + ".";
  const handlers = new Map();
  const active = new Map();
  const work = new Set();
  let count = 0,
    started = Date.now();
  const nameFor = name => {
    if (!/^[a-z][a-z0-9_]{0,30}$/.test(name)) throw new AppError(400, "errors.validation");
    return prefix + name;
  };
  const release = () => {
    for (const [name, handler] of handlers) queue.unregister(name, handler);
    handlers.clear();
    for (const controller of active.values()) controller.abort(new Error("addon_stopped"));
    return Promise.allSettled([...work]);
  };
  return {
    register(name, handler) {
      const full = nameFor(name);
      if (
        handlers.has(full) ||
        (limits.jobHandlers && handlers.size >= limits.jobHandlers) ||
        typeof handler !== "function"
      )
        throw new AppError(409, "errors.validation");
      const wrapped = async (payload, context) => {
        const controller = new AbortController();
        active.set(context.id, controller);
        try {
          const task = Promise.resolve().then(() =>
            handler(payload, {
              ...context,
              signal: AbortSignal.any([context.signal, controller.signal])
            })
          );
          work.add(task);
          try {
            return await task;
          } finally {
            work.delete(task);
          }
        } finally {
          active.delete(context.id);
        }
      };
      handlers.set(full, wrapped);
      queue.register(full, wrapped);
      return full;
    },
    enqueue(name, payload, options = {}) {
      if (Date.now() - started >= 60000) {
        started = Date.now();
        count = 0;
      }
      if (limits.jobsPerMinute && ++count > limits.jobsPerMinute) throw new AppError(429, "addons.budget_exceeded");
      // The queue can start its next drain timer here. Never retain the
      // submitting request's policy or user in that recurring loop.
      return limitService.context.run(undefined, () =>
        queue.enqueue(name, payload, {
          ...options,
          dedupeKey: options.dedupeKey ? "addon:" + id + ":" + String(options.dedupeKey).slice(0, 100) : undefined
        })
      );
    },
    async state(jobId) {
      if (!/^[a-f0-9]{24}$/.test(String(jobId))) return null;
      return CoreJob.findOne({ _id: jobId, name: { $in: [...handlers.keys()] } })
        .select("status finishedAt")
        .lean();
    },
    release
  };
};
