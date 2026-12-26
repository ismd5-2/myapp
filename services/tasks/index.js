"use strict";
const SystemTask = require("../../models/SystemTask");
const access = require("./access");
const redaction = require("./redaction");
const registry = require("./registry");
const coverage = require("./coverage");
const pagination = require("./pagination");
const stateMachine = require("./stateMachine");
const watchers = new Set();
const MAX_WATCHERS = 500;
function visibleFilter(user) {
  return access.queryScope(user);
}
async function snapshot(user, limit = 10) {
  if (!access.canRead(user)) throw Object.assign(new Error("forbidden"), { status: 403, code: "forbidden" });
  const safeLimit = Math.min(25, Math.max(1, Number(limit) || 10));
  const items = await SystemTask.find(visibleFilter(user))
    .sort({ updatedAt: -1, _id: -1 })
    .limit(safeLimit)
    .populate("actor", "name email")
    .lean();
  return {
    checkedAt: new Date().toISOString(),
    items: items
      .filter(item => access.canReadTask(user, item))
      .map(item => {
        const result = redaction.serializeTask(item, {
          includeActor: require("../adminPermissions").can(user, "users.read")
        });
        result.category = require("./kinds").categoryForTask(result);
        return result;
      })
  };
}
function authorizedSocket(socket, user = socket?.data?.user || { role: socket?.data?.role }) {
  return Boolean(
    socket?.data?.userId &&
    socket.data.adminAccessVerified &&
    !socket.data.sessionInvalid &&
    Number(socket.data.expiresAt) > Date.now() &&
    socket.connected &&
    access.canRead(user)
  );
}
function summaryHandler(socket) {
  let pending;
  function scope() {
    const { user, userId, authSessionId } = socket.data;
    if (!authSessionId || !user?._id || String(user._id) !== userId || !authorizedSocket(socket, user)) return null;
    // Each packet refreshes the user object. Compare effective grants because
    // a domain grant can change while tasks.read remains valid.
    return JSON.stringify([userId, authSessionId, require("../permissionEngine").effective(user).grants]);
  }
  return async ack => {
    if (typeof ack !== "function") return;
    const key = scope();
    if (!key) return ack({ error: "forbidden" });
    if (pending && pending.key !== key) return ack({ error: "busy" });
    try {
      pending ??= {
        key,
        result: require("./readModel")
          .summary({ user: socket.data.user })
          .finally(() => {
            pending = null;
          })
      };
      const summary = await pending.result;
      if (scope() !== key) return ack({ error: "forbidden" });
      ack({ summary });
    } catch (error) {
      const status = error?.statusCode || error?.status;
      if (status === 401 || status === 403 || scope() !== key) return ack({ error: "forbidden" });
      ack({ error: status === 429 ? "busy" : "unavailable" });
    }
  };
}
async function subscribe(socket) {
  const user = socket?.data?.user || { role: socket?.data?.role };
  if (!authorizedSocket(socket, user)) throw Object.assign(new Error("forbidden"), { status: 403, code: "forbidden" });
  if (watchers.size >= MAX_WATCHERS && !watchers.has(socket))
    throw Object.assign(new Error("task_watch_capacity"), { status: 429, code: "task_watch_capacity" });
  watchers.add(socket);
  return snapshot(user);
}
function unsubscribe(socket) {
  watchers.delete(socket);
}
async function notifyLocal(taskId, change = "updated") {
  let task = null;
  if (taskId)
    task = await SystemTask.findById(taskId)
      .lean()
      .catch(() => null);
  for (const socket of watchers) {
    const user = socket.data.user || { role: socket.data.role };
    if (!authorizedSocket(socket, user)) {
      watchers.delete(socket);
      continue;
    }
    if (task && !access.canReadTask(user, task)) continue;
    socket.emit(
      "task-center:changed",
      task
        ? { id: String(task._id), change, version: task.version || 1, updatedAt: task.updatedAt }
        : { refresh: true, change }
    );
  }
}
async function notifyAll(change = "refresh") {
  return notifyLocal(null, change);
}
async function init(options) {
  // A fresh database restore deliberately omits Task Center collections even
  // when its migration record was restored. Await normal Mongoose model
  // initialization so uniqueness indexes exist before reconciliation starts.
  await Promise.all(
    [
      SystemTask,
      require("../../models/TaskEvent"),
      require("../../models/TaskStep"),
      require("../../models/TaskReconcileCheckpoint"),
      require("../../models/TaskNotificationReceipt"),
      require("../../models/TaskCenterSettings")
    ].map(model => model.init())
  );
  return require("./reconcile").init(options);
}
async function stop() {
  await require("./reconcile").stop();
  for (const socket of watchers) socket.emit("task-center:closed", { reason: "server_shutdown" });
  watchers.clear();
}
module.exports = {
  ...registry,
  registry,
  access,
  coverage,
  pagination,
  stateMachine,
  snapshot,
  summaryHandler,
  subscribe,
  unsubscribe,
  notifyLocal,
  notifyAll,
  notifyAllLocal: notifyAll,
  init,
  stop,
  get reconcile() {
    return require("./reconcile");
  },
  journal: require("./journal"),
  analytics: require("./analytics"),
  locks: require("./locks"),
  dependencies: require("./dependencies"),
  stuckDetector: require("./stuckDetector"),
  actions: require("./actions"),
  settings: require("./settings"),
  notifications: require("./notifications"),
  diagnosticsArchive: require("./diagnosticsArchive"),
  kinds: require("./kinds"),
  get readModel() {
    return require("./readModel");
  }
};
