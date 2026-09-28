/**
 * Tính toán lịch chạy (theo phút/giờ/ngày/tuần/tháng hoặc khoảng lặp) và xem trước các mốc kế tiếp.
 */
const AppError = require("./appError");

const TYPES = ["interval", "daily", "weekly", "monthly"];
const formatterCache = new Map();
function formatter(timezone) {
  if (!formatterCache.has(timezone)) {
    formatterCache.set(
      timezone,
      new Intl.DateTimeFormat("en-US", {
        timeZone: timezone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit"
      })
    );
  }
  return formatterCache.get(timezone);
}
function parts(date, timezone) {
  return Object.fromEntries(
    formatter(timezone)
      .formatToParts(date)
      .filter(part => part.type !== "literal")
      .map(part => [part.type, Number(part.value)])
  );
}
function wallTime(year, month, day, hour, minute, timezone) {
  const desired = Date.UTC(year, month - 1, day, hour, minute);
  let candidate = new Date(desired);
  for (let i = 0; i < 4; i++) {
    const local = parts(candidate, timezone);
    const actual = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
    if (actual === desired) return candidate;
    candidate = new Date(candidate.getTime() + desired - actual);
  }
  return null; // A local time skipped by a daylight-saving change.
}
function normalizeSchedule(source = {}) {
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new AppError(400, "errors.validation");
  const type = source.type || "daily";
  if (!TYPES.includes(type)) throw new AppError(400, "errors.validation");
  const timezone = String(source.timezone || "UTC");
  try {
    formatter(timezone);
  } catch {
    throw new AppError(400, "errors.validation");
  }
  const time = String(source.time || "03:00");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new AppError(400, "errors.validation");
  const intervalSeconds =
    source.intervalSeconds !== undefined
      ? Number(source.intervalSeconds)
      : Math.round(Number(source.intervalMinutes ?? 1440) * 60);
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < 5 || intervalSeconds > 31536000)
    throw new AppError(400, "errors.validation");
  const intervalMinutes = intervalSeconds / 60;
  function days(value, min, max) {
    if (!Array.isArray(value) || !value.length || value.length > max - min + 1)
      throw new AppError(400, "errors.validation");
    const unique = [...new Set(value.map(Number))];
    if (unique.some(day => !Number.isInteger(day) || day < min || day > max))
      throw new AppError(400, "errors.validation");
    return unique.sort((a, b) => a - b);
  }
  const weekdays = type === "weekly" ? days(source.weekdays, 0, 6) : [];
  const monthDays = type === "monthly" ? days(source.monthDays, 1, 31) : [];
  let expiresAt = null;
  if (source.expiresAt) {
    expiresAt = new Date(source.expiresAt);
    if (Number.isNaN(expiresAt.getTime())) throw new AppError(400, "errors.validation");
  }
  return { type, timezone, time, intervalSeconds, intervalMinutes, weekdays, monthDays, expiresAt };
}
function nextRun(job, from = new Date()) {
  const schedule = job.schedule;
  const type = schedule.type || "daily";
  const expiry = schedule.expiresAt ? new Date(schedule.expiresAt) : null;
  if (type === "interval") {
    const seconds =
      schedule.intervalSeconds !== undefined
        ? Number(schedule.intervalSeconds)
        : Math.round(Number(schedule.intervalMinutes || 1) * 60);
    const result = new Date(from.getTime() + Math.max(5, seconds) * 1000);
    return expiry && result > expiry ? null : result;
  }
  const timezone = schedule.timezone || "UTC";
  const time = schedule.time || "03:00";
  const [hour, minute] = time.split(":").map(Number);
  const start = parts(from, timezone);
  for (let offset = 0; offset <= 370; offset++) {
    const day = new Date(Date.UTC(start.year, start.month - 1, start.day + offset));
    const weekday = day.getUTCDay();
    if (type === "weekly" && !schedule.weekdays?.includes(weekday)) continue;
    if (type === "monthly" && !schedule.monthDays?.includes(day.getUTCDate())) continue;
    const result = wallTime(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hour, minute, timezone);
    if (result && result > from) return expiry && result > expiry ? null : result;
  }
  return null;
}
function preview(schedule, from = new Date(), count = 5) {
  const jobs = { schedule: normalizeSchedule(schedule) };
  const results = [];
  let cursor = from;
  for (let i = 0; i < count; i++) {
    const next = nextRun(jobs, cursor);
    if (!next) break;
    results.push(next.toISOString());
    cursor = next;
  }
  return results;
}
module.exports = { normalizeSchedule, nextRun, preview };
