"use strict";
const AppError = require("./appError");
const sha = /^[a-f0-9]{40}$/;
const defaults = Object.freeze({
  mode: "workflow",
  zone: "Asia/Ho_Chi_Minh",
  days: "1234567",
  start: "02:00",
  end: "04:00",
  blackouts: "",
  skip: "",
  maxUsers: 10,
  traffic: "standard",
  seconds: 30,
  samples: 20,
  cohort: "admin",
  watch: 10,
  errorPercent: 2,
  resourcePercent: 90,
  slowPercent: 50,
  autoRollback: false,
  notify: false,
  telegram: false,
  banner: false
});
function policy(input) {
  const invalid = () => {
    throw new AppError(400, "errors.validation");
  };
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some(k => !Object.hasOwn(defaults, k))
  )
    invalid();
  const p = { ...defaults, ...input };
  for (const k of Object.keys(p)) if (typeof p[k] !== typeof defaults[k]) invalid();
  if (
    !["manual", "workflow", "patch", "scheduled"].includes(p.mode) ||
    !["standard", "canary", "green"].includes(p.traffic) ||
    !["admin", "pilot"].includes(p.cohort) ||
    ![5, 10, 15, 30].includes(p.watch) ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.start) ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.end) ||
    !/^[1-7]{1,7}$/.test(p.days) ||
    new Set(p.days).size !== p.days.length ||
    p.zone.length > 64 ||
    !/^(?:UTC|[A-Za-z_]+\/[A-Za-z_/-]+)$/.test(p.zone) ||
    p.blackouts.length > 365 ||
    p.skip.length > 400
  )
    invalid();
  try {
    new Intl.DateTimeFormat("en", { timeZone: p.zone });
  } catch {
    invalid();
  }
  for (const value of p.blackouts ? p.blackouts.split(",") : []) {
    if (
      !/^\d{4}-\d\d-\d\d$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value
    )
      invalid();
  }
  for (const value of p.skip ? p.skip.split(",") : [])
    if (!sha.test(value) && !/^\d+\.\d+\.\d+$/.test(value)) invalid();
  for (const [key, min, max] of [
    ["maxUsers", 0, 1000000],
    ["seconds", 10, 180],
    ["samples", 1, 10000],
    ["errorPercent", 1, 20],
    ["resourcePercent", 60, 99],
    ["slowPercent", 10, 300]
  ])
    if (!Number.isInteger(p[key]) || p[key] < min || p[key] > max) invalid();
  return p;
}
function windowOpen(p, time) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: p.zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      weekday: "short"
    })
      .formatToParts(time)
      .map(item => [item.type, item.value])
  );
  const date = [parts.year, parts.month, parts.day].join("-");
  const current = parts.hour + ":" + parts.minute;
  let day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday) || 7;
  if (p.blackouts.split(",").includes(date)) return false;
  const night = p.start > p.end;
  if (night && current < p.end) day = day === 1 ? 7 : day - 1;
  return (
    p.days.includes(String(day)) &&
    (p.start === p.end || (night ? current >= p.start || current < p.end : current >= p.start && current < p.end))
  );
}
function risk(analysis) {
  const groups = {};
  for (const key of ["backend", "frontend", "dependencies", "migration", "infrastructure", "nonRuntime", "version"]) {
    const n = analysis?.groups?.[key];
    groups[key] = Number.isSafeInteger(n) && n > 0 ? n : 0;
  }
  const known =
    analysis?.complete === true &&
    Object.values(groups).reduce((a, b) => a + b, 0) === analysis.fileCount &&
    analysis.fileCount > 0;
  const score = known
    ? Math.min(
        100,
        (groups.migration ? 80 : 0) +
          (groups.infrastructure ? 60 : 0) +
          (groups.dependencies ? 45 : 0) +
          (groups.backend ? 15 : 0) +
          (groups.frontend ? 5 : 0) +
          Math.min(25, Math.floor(analysis.fileCount / 4))
      )
    : 100;
  return { groups, known, score, manual: !known || score >= 45 || !!analysis?.counts?.DB_MIGRATION };
}
function checkDispatch(p, candidate, state, now = Date.now()) {
  if (!["scheduled", "patch"].includes(p.mode)) return p.mode;
  const { current, latest, release, ci } = candidate || {};
  const target = latest?.sha;
  const a = release?.analysis;
  if (
    !sha.test(target) ||
    !sha.test(current?.sha) ||
    release?.state !== "UPDATE_AVAILABLE" ||
    release.remoteSha !== target ||
    release.runtime?.state !== "VERIFIED" ||
    release.runtime.deployedSha !== current.sha ||
    a?.targetSha !== target ||
    a?.baselineSha !== current.sha ||
    !candidate.updateAvailable ||
    !candidate.canFastForward
  )
    return "unverified";
  if (
    p.skip.split(",").includes(target) ||
    p.skip.split(",").includes(latest.version) ||
    target === state.locked ||
    target === state.requested
  )
    return "locked";
  if (p.mode === "patch") {
    const match = /^(\d+)\.(\d+)\.(\d+)$/;
    const l = match.exec(latest.version),
      c = match.exec(current.version);
    if (!l || !c || l[1] !== c[1] || l[2] !== c[2] || Number(l[3]) <= Number(c[3])) return "notPatch";
  }
  if (risk(a).manual) return "review";
  if (state.firstSeen == null || now - state.firstSeen >= 86400000) return "expired";
  if (ci?.verified !== true || ci.sha !== target) return "ci";
  if (candidate.dispatchDelegated !== true) return "workflow";
  if (!windowOpen(p, now)) return "outside";
  if (state.busy || !state.capacity) return "busy";
  if (state.online > p.maxUsers) return "users";
  return "ready";
}
function incident(p, m) {
  if (m.restarts >= 3) return "restarts";
  if (m.unready >= 3) return "readiness";
  if (m.missed >= 3) return "worker";
  if (m.hot >= 3) return "resources";
  if (m.requests >= 50 && 100 * m.errors > p.errorPercent * m.requests) return "errors";
  if (m.requests >= 50 && m.baseline > 0 && m.p95 > m.baseline * (1 + p.slowPercent / 100)) return "latency";
  return "";
}
function percentile(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  return v[Math.ceil(0.95 * v.length) - 1] ?? null;
}
function report(run) {
  if (!run?.assessment?.bound || !Number.isFinite(Date.parse(run.startedAt))) return null;
  const metrics = {},
    stages = {},
    steps = new Map();
  let last;
  for (const row of run.journal || []) {
    for (const k of [
      "peakRam",
      "peakCpu",
      "ioBytes",
      "downtimeMs",
      "probes",
      "protectedImages",
      "unusedImages",
      "previewBytes",
      "freeBytes",
      "reservedBytes",
      "mongoMs",
      "sourceMs",
      "filesAndHashMs",
      "verifyMs",
      "sourceBytes",
      "filesBytes",
      "mongoBytes",
      "collections",
      "switchMs",
      "savedBytes",
      "recoveryMs",
      "greenRequests",
      "blueRequests",
      "greenErrors",
      "blueErrors",
      "stages"
    ])
      if (Number.isSafeInteger(row.metrics?.[k]) && row.metrics[k] >= 0) metrics[k] = row.metrics[k];
    if (Number.isInteger(row.buildStep) && ["done", "cached"].includes(row.status))
      steps.set(row.buildStep, row.status);
    const at = Date.parse(row.at);
    if (!row.phase || !Number.isFinite(at)) continue;
    if (last && at >= last.at) stages[last.name] = at - last.at;
    last = {
      at,
      name: [
        "checking_host",
        "building_image",
        "verified_backup_and_journal",
        "checkout_and_compose",
        "start_app",
        "start_manager",
        "provider_smoke_and_commit"
      ].includes(row.phase)
        ? row.phase
        : "other"
    };
  }
  const started = Date.parse(run.startedAt),
    end = Date.parse(run.assessment.observedAt);
  return {
    key: run.runId + "-" + run.attempt,
    sha: run.sha,
    baseline: run.host.baselineSha,
    started,
    end,
    duration: end > started ? end - started : null,
    status: run.assessment.status,
    success: run.assessment.eligibleHistory === true,
    rollback: run.assessment.activation === "restored",
    reason: /^[a-z0-9_:.]{1,90}$/i.test(run.host.reason || "") ? run.host.reason : "",
    stages,
    metrics,
    hit: [...steps.values()].filter(x => x === "cached").length,
    steps: steps.size
  };
}
function summary(items) {
  const passed = items.filter(i => i.success),
    rolled = items.filter(i => i.rollback);
  const avg = rows => {
    const values = rows.map(i => i.duration).filter(Number.isFinite);
    return values.length ? Math.round(values.reduce((a, b) => a + b) / values.length) : null;
  };
  const sum = (rows, key) => rows.reduce((n, r) => n + (r[key] || 0), 0);
  const errors = new Map();
  for (const item of items.filter(i => !i.success))
    errors.set(item.reason || item.status, (errors.get(item.reason || item.status) || 0) + 1);
  const outages = items.map(i => i.metrics.downtimeMs).filter(Number.isFinite);
  const percent = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);
  return {
    count: items.length,
    success: percent(passed.length, items.length),
    mean: avg(passed),
    p95: percentile(passed.map(i => i.duration)),
    eta: avg(passed.slice(0, 10)),
    samples: passed.slice(0, 10).filter(i => i.duration).length,
    rollback: percent(rolled.length, items.length),
    mttr: avg(rolled.map(r => ({ duration: r.metrics.recoveryMs }))),
    cache: percent(sum(items, "hit"), sum(items, "steps")),
    downtime: outages.length ? outages.reduce((a, b) => a + b) : null,
    common: [...errors].sort((a, b) => b[1] - a[1]).slice(0, 5)
  };
}
module.exports = { defaults, policy, windowOpen, risk, checkDispatch, incident, percentile, report, summary };
