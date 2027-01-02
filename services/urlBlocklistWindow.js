"use strict";

const { hour, startOfDay, date } = require("./analyticsCalendar");

// All three collectors retain counts by whole UTC hour. A bucket that crosses
// local midnight cannot be split reliably, so keep the UTC calendar in that case.
function windowFor(now, period, timezone = "UTC") {
  const boundaries = Array.from({ length: 8 }, (_, i) => startOfDay(now, i - 6, timezone));
  if (timezone !== "UTC" && boundaries.some(time => time % hour)) return windowFor(now, period);
  const days = boundaries.slice(0, 7).map((start, i) => ({
    start,
    end: boundaries[i + 1],
    day: date(start, timezone)
  }));
  const hourly = period === "24h";
  const bins = hourly
    ? Array.from({ length: 24 }, (_, i) => {
        const start = (Math.floor(now / hour) - 23 + i) * hour;
        return { start, end: start + hour, hour: new Date(start).toISOString() };
      })
    : days;
  return { timezone, hourly, days, bins, start: bins[0].start, end: now };
}

module.exports = windowFor;
