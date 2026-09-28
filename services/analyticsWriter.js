/**
 * Hàng đợi ghi dữ liệu analytics để không chặn vòng đời request.
 */
const logger = require("./logger");
const MAX_PENDING = 500;
const MAX_ACTIVE = 6;
const queue = [];
let active = 0;
let lastOverflowLog = 0;

function drain() {
  while (active < MAX_ACTIVE && queue.length) {
    const job = queue.shift();
    active++;
    Promise.resolve()
      .then(job)
      .catch(error => logger.error("analytics.write_failed", { error }))
      .finally(() => {
        active--;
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
  drain();
  return true;
}
function clearPending() {
  queue.length = 0;
}
function stats() {
  return { active, pending: queue.length };
}
module.exports = { enqueue, stats, clearPending };
