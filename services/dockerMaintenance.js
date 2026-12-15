"use strict";
// UTC, non-recurring windows. Invalid entries cannot silence monitoring.
function windowFor(host, windows, now = Date.now()) {
  if (!Array.isArray(windows) || windows.length > 32 || typeof host !== "string" || !host) return null;
  let next = null;
  for (const row of windows) {
    if (row?.host !== host) continue;
    const parse = s =>
      typeof s === "string" &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(s) &&
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString() === s.replace("Z", ".000Z")
        ? Date.parse(s)
        : NaN;
    const start = parse(row.start),
      end = parse(row.end);
    if (!(start < end && end - start <= 86400000 && now < end)) continue;
    if (!next || start < next.start) next = { start, end, active: start <= now };
  }
  return next;
}
function current(host) {
  return windowFor(host, require("./config").get("docker_maintenance_windows", []));
}
module.exports = { current, windowFor };
