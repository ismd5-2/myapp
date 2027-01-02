"use strict";
// One calendar for server-rendered pages, email, and browser views. API instants stay in UTC.
(function () {
  function createSiteTime(read) {
    const defaultZone = "Asia/Ho_Chi_Minh";
    const formats = Object.freeze([
      "DD/MM/YYYY HH:mm:ss",
      "HH:mm:ss DD/MM/YYYY",
      "YYYY-MM-DD HH:mm:ss",
      "MM/DD/YYYY HH:mm:ss",
      "DD/MM/YYYY HH:mm",
      "YYYY-MM-DD HH:mm"
    ]);
    const clocks = new Map();
    function clock(timeZone) {
      if (!clocks.has(timeZone)) {
        const formatter = new Intl.DateTimeFormat("en-GB", {
          timeZone,
          hourCycle: "h23",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit"
        });
        if (clocks.size >= 16) clocks.delete(clocks.keys().next().value);
        clocks.set(timeZone, formatter);
      }
      return clocks.get(timeZone);
    }

    function validZone(zone) {
      if (
        typeof zone !== "string" ||
        zone.length > 80 ||
        !/^(?:UTC|[A-Z][A-Za-z_]+(?:\/[A-Z][A-Za-z0-9_+-]+)+)$/.test(zone)
      )
        return false;
      try {
        // ICU also accepts lower-case aliases, MongoDB requires exact IANA names.
        const canonical = clock(zone).resolvedOptions().timeZone;
        return canonical === zone || canonical.toLowerCase() !== zone.toLowerCase();
      } catch {
        return false;
      }
    }

    let previous;
    function settings() {
      const { timeZone, dateTimeFormat } = read();
      if (previous && timeZone === previous.timeZone && dateTimeFormat === previous.dateTimeFormat) return previous;
      previous = Object.freeze({
        timeZone: validZone(timeZone) ? timeZone : defaultZone,
        dateTimeFormat: formats.includes(dateTimeFormat) ? dateTimeFormat : formats[0]
      });
      return previous;
    }

    function parts(value, zone) {
      if (value == null || value === "") return null;
      const date = new Date(value);
      if (!Number.isFinite(+date)) return null;
      const result = {};
      for (const part of clock(zone).formatToParts(date)) {
        if (part.type !== "literal") result[part.type] = part.value;
      }
      return result;
    }

    function display(value, kind, options) {
      const { timeZone, dateTimeFormat } = options;
      // Calendar keys from reports represent an entire local date, not midnight UTC.
      const calendar = typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value);
      const p = parts(value, calendar ? "UTC" : timeZone);
      if (!p) return "";
      const tokens = { YYYY: p.year, MM: p.month, DD: p.day, HH: p.hour, mm: p.minute, ss: p.second };
      const pattern =
        calendar || kind === "date"
          ? dateTimeFormat.split(" ").find(field => field.includes("YYYY"))
          : kind === "time"
            ? dateTimeFormat.split(" ").find(field => field.includes("HH"))
            : dateTimeFormat;
      return pattern.replace(/YYYY|MM|DD|HH|mm|ss/g, key => tokens[key]);
    }

    function localInput(value, timeZone = settings().timeZone, seconds = false) {
      const p = parts(value, timeZone);
      return p
        ? p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute + (seconds ? ":" + p.second : "")
        : "";
    }

    function parseInput(value, timeZone = settings().timeZone) {
      if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/.test(value)) return NaN;
      const wall = Date.parse(value + "Z");
      if (!Number.isFinite(wall)) return NaN;
      // Try offsets on either side of a DST transition. Keep the first occurrence
      // of an ambiguous time and reject skipped or invalid calendar times.
      for (const probe of [wall - 86400000, wall + 86400000]) {
        const offset = Date.parse(localInput(probe, timeZone, true) + "Z") - probe;
        const at = wall - offset;
        if (localInput(at, timeZone, value.length === 19) === value) return at;
      }
      return NaN;
    }

    function addDays(day, days) {
      const start = Date.parse(day + "T00:00:00Z");
      return Number.isFinite(start) ? new Date(start + days * 86400000).toISOString().slice(0, 10) : "";
    }

    // A calendar day may start after midnight when a zone jumps forward.
    function dayStart(day, timeZone = settings().timeZone) {
      if (typeof day !== "string" || !/^\d{4}-\d\d-\d\d$/.test(day) || addDays(day, 0) !== day) return NaN;
      const midnight = parseInput(day + "T00:00", timeZone);
      if (Number.isFinite(midnight)) return midnight;
      return parseInput(addDays(day, -1) + "T23:59", timeZone) + 60000;
    }

    function jsonReplacer(key, value) {
      if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value))
        return value;
      return display(value, "both", settings()) || value;
    }

    return {
      chartLabel: (label, timestamp) => display(timestamp, "both", settings()) || label,
      addDays,
      dayStart,
      jsonReplacer,
      formats,
      defaultZone,
      validZone,
      settings,
      localInput,
      parseInput,
      inputISO(value) {
        const at = parseInput(value);
        if (!Number.isFinite(at)) throw new RangeError(globalThis.App?.t?.("errors.validation") || "Invalid date");
        return new Date(at).toISOString();
      },
      formatDateTime: (value, options = settings()) => display(value, "both", options),
      formatDate: (value, options = settings()) => display(value, "date", options),
      formatTime: (value, options = settings()) => display(value, "time", options)
    };
  }

  if (typeof module !== "undefined" && module.exports) module.exports = createSiteTime;
  else {
    const app = (window.App ||= {});
    app.siteTime = createSiteTime(() => config.site);
    app.formatDateTime = value => app.siteTime.formatDateTime(value);
  }
})();
