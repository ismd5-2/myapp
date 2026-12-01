const BUCKET_MS = 5 * 60000;
const PUBLISH_DELAY_MS = 150000;
const WINDOWS = [15, 60, 360];

function localBucket(distributions, startedAt, now = Date.now()) {
  const endsAt = Math.floor(now / BUCKET_MS) * BUCKET_MS;
  const startsAt = endsAt - BUCKET_MS;
  if (startedAt > startsAt) return { endsAt, groups: null };
  const groups = {};
  for (const [name, buckets] of Object.entries(distributions)) {
    const count = { samples: 0, errors: 0 };
    for (const [at, item] of buckets) {
      if (at < startsAt || at >= endsAt) continue;
      count.samples += item.count;
      count.errors += item.errors;
    }
    groups[name] = count;
  }
  return { endsAt, groups };
}

function mergeBucket(active, base, covered) {
  if (!base) return null;
  const { endsAt } = base;
  const compatible = active.filter(item => item.errorBudget?.endsAt === endsAt && item.errorBudget.groups);
  if (!covered || !base.groups || compatible.length !== active.length) return { endsAt, groups: null };
  const groups = {};
  for (const name of Object.keys(base.groups)) {
    if (!compatible.every(item => item.errorBudget.groups[name])) continue;
    groups[name] = compatible.reduce(
      (total, item) => {
        const counts = item.errorBudget.groups[name];
        total.samples += counts.samples;
        total.errors += counts.errors;
        return total;
      },
      { samples: 0, errors: 0 }
    );
  }
  return { endsAt, groups };
}

function summary(buckets, settings, now = Date.now()) {
  const endsAt = Math.floor((now - PUBLISH_DELAY_MS) / BUCKET_MS) * BUCKET_MS;
  const byTime = new Map(buckets.filter(item => item?.groups).map(item => [item.endsAt, item.groups]));
  const groups = {};
  for (const [name, policy] of Object.entries(settings.slo)) {
    const allowedPct = Math.round((100 - policy.targetPct) * 10000) / 10000;
    groups[name] = WINDOWS.map(minutes => {
      const expected = (minutes * 60000) / BUCKET_MS;
      let covered = 0;
      let samples = 0;
      let errors = 0;
      for (let i = 0; i < expected; i++) {
        const counts = byTime.get(endsAt - i * BUCKET_MS)?.[name];
        if (!counts) continue;
        covered++;
        samples += counts.samples;
        errors += counts.errors;
      }
      const status =
        covered !== expected
          ? "incomplete"
          : samples < settings.minSamples
            ? "insufficient"
            : allowedPct === 0 && errors
              ? "exhausted"
              : "ready";
      const rate = status === "ready" ? (allowedPct ? ((errors / samples) * 100) / allowedPct : 0) : null;
      return { minutes, covered, expected, samples, errors, status, rate };
    });
  }
  return { endsAt, windows: WINDOWS, groups };
}

function trend(items, from, now, hours) {
  const intervalMinutes = hours === 1 ? 5 : 60;
  const interval = intervalMinutes * 60000;
  const start = Math.floor(from / interval) * interval;
  const keys = ["requestRatePerSecond", "jobBacklog", "webhookBacklog", "socketConnections", "eventLoopP95Ms"];
  const points = new Map();
  for (let at = start; at <= now; at += interval) {
    points.set(at, { at, ...Object.fromEntries(keys.map(key => [key, null])) });
  }
  for (const item of items) {
    if (item.clusterComplete === false) continue;
    const point = points.get(Math.floor(Date.parse(item.measuredAt) / interval) * interval);
    if (!point) continue;
    for (const key of keys) {
      if (Number.isFinite(item[key])) point[key] = Math.max(point[key] ?? item[key], item[key]);
    }
  }
  return { intervalMinutes, points: [...points.values()] };
}

module.exports = { BUCKET_MS, PUBLISH_DELAY_MS, WINDOWS, localBucket, mergeBucket, summary, trend };
