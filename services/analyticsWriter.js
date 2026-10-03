/**
 * Hàng đợi ghi dữ liệu analytics để không chặn vòng đời request.
 */
const logger = require("./logger");
const MAX_PENDING = 500;
const MAX_ACTIVE = 6;
const queue = [];
let active = 0;
let lastOverflowLog = 0;
let taskNotifyTimer = null;

function notifyTaskCenter() {
  if (taskNotifyTimer) return;
  taskNotifyTimer = setTimeout(() => {
    taskNotifyTimer = null;
    require("./systemTasks")
      .notify()
      .catch(() => {});
  }, 1000);
  taskNotifyTimer.unref?.();
}

function drain() {
  while (active < MAX_ACTIVE && queue.length) {
    const job = queue.shift();
    active++;
    notifyTaskCenter();
    Promise.resolve()
      .then(job)
      .catch(error => logger.error("analytics.write_failed", { error }))
      .finally(() => {
        active--;
        notifyTaskCenter();
        drain();
      });
  }
}
function enqueue(job) {
  if (queue.length + active >= MAX_PENDING) {
    if (Date.now() - lastOverflowLog > 60_000) {
      lastOverflowLog = Date.now();
      logger.warn("analytics.write_queue_full", { pending: queue.length + active });
    }
    return false;
  }
  queue.push(job);
  notifyTaskCenter();
  drain();
  return true;
}
function clearPending() {
  queue.length = 0;
  notifyTaskCenter();
}
function stats() {
  return { active, pending: queue.length };
}
module.exports = { enqueue, stats, clearPending };
