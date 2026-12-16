/**
 * Hàng đợi ghi dữ liệu analytics để không chặn vòng đời request.
 */
const logger = require("./logger");
const MAX_PENDING = 500;
const MAX_ACTIVE = 6;
const queue = [];
let active = 0;
const metrics = { received: 0, written: 0, failed: 0, dropped: 0, cancelled: 0 };
let lastLoss = 0;
function health() {
  return { ...metrics, ...stats(), lastLoss, oldestMs: queue.length ? Date.now() - queue[0].at : 0 };
}
function loss(kind) {
  metrics[kind]++;
  lastLoss = Date.now();
  notifyTaskCenter();
}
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
    const { job } = queue.shift();
    active++;
    notifyTaskCenter();
    Promise.resolve()
      .then(job)
      .then(result => {
        metrics[result === false ? "cancelled" : "written"]++;
      })
      .catch(error => {
        loss("failed");
        logger.error("analytics.write_failed", { error });
      })
      .finally(() => {
        active--;
        notifyTaskCenter();
        drain();
      });
  }
}
function enqueue(job) {
  metrics.received++;
  if (queue.length + active >= MAX_PENDING) {
    loss("dropped");
    if (Date.now() - lastOverflowLog > 60_000) {
      lastOverflowLog = Date.now();
      logger.warn("analytics.write_queue_full", { pending: queue.length + active });
    }
    return false;
  }
  queue.push({ job, at: Date.now() });
  notifyTaskCenter();
  drain();
  return true;
}
function clearPending() {
  metrics.cancelled += queue.length;
  queue.length = 0;
  notifyTaskCenter();
}
function stats() {
  return { active, pending: queue.length };
}
module.exports = { enqueue, stats, clearPending, health };
