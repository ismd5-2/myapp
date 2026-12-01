"use strict";

const states = { audit: { failures: 0, consecutive: 0 }, system: { failures: 0, consecutive: 0 } };
const THRESHOLD = 3;

function observe(kind, success, now = new Date()) {
  const value = states[kind];
  if (success) {
    if (value.degraded) {
      value.recoveredAt = now;
      console.warn(JSON.stringify({ time: now.toISOString(), message: "journal.storage_recovered", journal: kind }));
    }
    value.lastSuccessAt = now;
    value.consecutive = 0;
    value.degraded = false;
  } else {
    value.failures++;
    value.consecutive++;
    value.lastFailureAt = now;
    if (value.consecutive >= THRESHOLD && !value.degraded) {
      value.degraded = true;
      console.error(JSON.stringify({ time: now.toISOString(), message: "journal.storage_degraded", journal: kind }));
    }
  }
}
function snapshot() {
  return {
    ...require("./journalLogs").origin(),
    audit: { ...states.audit },
    system: { ...states.system },
    connected: require("mongoose").connection.readyState === 1
  };
}

module.exports = { observe, snapshot };
