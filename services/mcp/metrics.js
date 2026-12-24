"use strict";
const { z } = require("zod");
const num = z.number().nonnegative().nullable(),
  time = z.iso.datetime().nullable(),
  ref = z.string().regex(/^[a-f0-9]{16}$/),
  flag = z.boolean(),
  empty = z.strictObject({});
const number = v => (Number.isFinite(v) && v >= 0 ? v : null);
const iso = v => (v && Number.isFinite(new Date(v).getTime()) ? new Date(v).toISOString() : null);
const stale = (v, now, max) => !iso(v) || now < new Date(v).getTime() || now - new Date(v).getTime() > max;
const trendSchema = z.strictObject({
  samples: num,
  from: time,
  to: time,
  confidence: z.enum(["insufficient", "weak", "moderate", "strong"]),
  dailyDelta: z.number().nullable(),
  nextDay: num
});
function trend(points, now, span, maxAge) {
  const unique = new Map();
  for (const [date, value] of points) {
    const t = new Date(date).getTime();
    if (date && t <= now && now - t <= 30 * 86400000 && number(value) !== null) unique.set(t, value);
  }
  const pairs = [...unique].sort(([a], [b]) => a - b),
    n = pairs.length,
    first = pairs[0]?.[0],
    last = pairs.at(-1)?.[0];
  const result = {
    samples: n,
    from: iso(first),
    to: iso(last),
    confidence: "insufficient",
    dailyDelta: null,
    nextDay: null
  };
  if (
    n < 6 ||
    last - first < span ||
    now - last > maxAge ||
    pairs.some(([t], i) => i && t - pairs[i - 1][0] > (last - first) / 2)
  )
    return result;
  const mean = pairs.reduce((s, [, v]) => s + v, 0) / n,
    center = pairs.reduce((s, [t]) => s + t, 0) / n;
  let xx = 0,
    yy = 0,
    xy = 0;
  for (const [t, v] of pairs) {
    const x = (t - center) / 86400000,
      y = v - mean;
    xx += x * x;
    yy += y * y;
    xy += x * y;
  }
  const r2 = yy ? (xy * xy) / (xx * yy) : 1;
  if (r2 < 0.5) return { ...result, confidence: "weak" };
  const dailyDelta = xy / xx;
  return {
    ...result,
    confidence: r2 >= 0.9 && n >= 12 ? "strong" : "moderate",
    dailyDelta,
    nextDay: Math.max(0, mean + dailyDelta * (1 + (last - center) / 86400000))
  };
}
module.exports = { num, time, ref, flag, empty, number, iso, stale, trendSchema, trend };
