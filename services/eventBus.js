const CoreEvent = require("../models/CoreEvent");

const listeners = new Map();
const queued = new Map();

function validName(name) {
  return /^[a-z][a-z0-9_.:-]{2,140}$/i.test(String(name || ""));
}

function on(name, handler) {
  if (!validName(name) || typeof handler !== "function") throw new Error("Invalid event listener");
  const set = listeners.get(name) || new Set();
  set.add(handler);
  listeners.set(name, set);
  return () => set.delete(handler);
}

function onJob(name, jobName) {
  if (!validName(name)) throw new Error("Invalid event name");
  const set = queued.get(name) || new Set();
  set.add(jobName);
  queued.set(name, set);
  return () => set.delete(jobName);
}

async function emit(name, payload = {}, options = {}) {
  if (!validName(name)) throw new Error("Invalid event name");
  const safePayload = require("./logger").clean(payload);
  const entry = await CoreEvent.create({
    name,
    webhookPending: options.webhooks !== false,
    source: String(options.source || "core").slice(0, 100),
    payload: safePayload
  });

  if (options.webhooks !== false) {
    try {
      await require("./webhooks").dispatch(entry);
    } catch (error) {
      require("./logger").error("webhook.dispatch_failed", { error, event: name });
    }
  }

  for (const handler of listeners.get(name) || []) {
    Promise.resolve()
      .then(() => handler(payload, { id: String(entry._id), name }))
      .catch(error => require("./logger").error("event.listener_failed", { error, event: name }));
  }

  for (const jobName of queued.get(name) || []) {
    require("./jobQueue")
      .enqueue(jobName, { event: name, eventId: String(entry._id), payload }, options.job || {})
      .catch(error => require("./logger").error("event.job_enqueue_failed", { error, event: name, jobName }));
  }

  return { id: String(entry._id), name: entry.name, createdAt: entry.createdAt };
}

async function list({ page = 1, limit = 10, name = "" } = {}) {
  const filter = name ? { name } : {};
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 10));
  const [items, total] = await Promise.all([
    CoreEvent.find(filter)
      .sort({ _id: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit)
      .lean(),
    CoreEvent.countDocuments(filter)
  ]);
  return { items, total, page: safePage, limit: safeLimit };
}

module.exports = { on, onJob, emit, list };
