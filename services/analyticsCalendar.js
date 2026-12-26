"use strict";

const siteTime = require("./siteTime");
const minute = 60000;
const hour = 60 * minute;
const day = 24 * hour;
const zone = () => siteTime.settings().timeZone;
const date = (t, timezone = zone()) => siteTime.localInput(t, timezone).slice(0, 10);

// Calendar arithmetic uses the local components, never the server's time zone.
// Only convert back to an instant after choosing the calendar day.
function wallTime(t, timezone = zone()) {
  return Date.parse(siteTime.localInput(t, timezone) + "Z") + (((+t % minute) + minute) % minute);
}
function instant(wall, timezone) {
  const parse = value => siteTime.parseInput(new Date(value).toISOString().slice(0, 16), timezone);
  const t = parse(wall);
  // A clock jump may skip midnight or the comparison hour. Advance by the gap.
  const resolved = Number.isFinite(t) ? t : parse(wall - day) + day;
  return resolved + (((wall % minute) + minute) % minute);
}
function shiftDays(t, days, timezone = zone()) {
  return instant(wallTime(t, timezone) + days * day, timezone);
}
function startOfDay(t, days = 0, timezone = zone()) {
  return siteTime.dayStart(siteTime.addDays(date(t, timezone), days), timezone);
}
function floor(t, unit = day, timezone = zone()) {
  if (unit === day) return startOfDay(t, 0, timezone);
  return t - (wallTime(t, timezone) % unit);
}
function groups(start, end, unit, timezone = zone()) {
  const bins = [];
  for (let cursor = start; cursor < end;) {
    // An elapsed hour keeps both occurrences when clocks move back.
    const next =
      unit === "hour"
        ? floor(cursor, hour, timezone) + hour
        : startOfDay(
            cursor,
            unit === "week" ? 7 - ((new Date(date(cursor, timezone)).getUTCDay() + 6) % 7) : 1,
            timezone
          );
    const stop = Math.min(next, end);
    bins.push({ start: cursor, end: stop });
    cursor = stop;
  }
  return bins;
}
module.exports = { minute, hour, day, zone, date, wallTime, shiftDays, startOfDay, floor, groups };
