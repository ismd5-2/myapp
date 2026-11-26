"use strict";
const ldr = require("../../labDisasterRecovery");
async function scan({ mode = "active", cursor = "", limit = 100 } = {}) {
  if (cursor) return { items: [], done: true, available: true };
  try {
    const report = await ldr.readReport();
    const items = report.tasks.map(ldr.map).filter(t => (mode === "recent" ? t.isTerminal : !t.isTerminal));
    return { items: items.slice(0, Math.min(100, Math.max(1, limit))), done: true, available: true };
  } catch {
    return { items: [], done: true, available: false, reason: "ldr_observer_unavailable_or_stale" };
  }
}
module.exports = {
  id: "lab-dr-observer",
  kinds: Object.values(ldr.OPS),
  map: ldr.map,
  scan,
  available: () => ldr.enabled(),
  health: () => ({ reason: ldr.enabled() ? "ldr_observer_enabled" : "ldr_observer_disabled" })
};
