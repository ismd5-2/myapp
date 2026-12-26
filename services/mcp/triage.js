"use strict";
const { z } = require("zod");
const { num, flag, time, empty } = require("./metrics");
const { github } = require("./releases");
const verdict = require("./releaseVerdict");
const states = require("../tasks/stateMachine");
const count = z.number().int().nonnegative();
const terminal = new Set([
  "success",
  "failure",
  "timed_out",
  "cancelled",
  "skipped",
  "neutral",
  "action_required",
  "stale",
  "startup_failure"
]);
function evidence(row, live) {
  if (
    !row ||
    !live ||
    !live.attemptBound ||
    !row.sha ||
    live.sha !== row.sha ||
    live.runId !== row.runId ||
    live.attempt !== row.attempt ||
    !Array.isArray(live.jobs) ||
    !live.jobs.length ||
    live.jobs.length !== live.total
  )
    return "incomplete";
  if (live.jobs.some(j => ["in_progress", "waiting", "queued", "requested", "pending"].includes(j.status)))
    return "active";
  return live.jobs.every(j => terminal.has(j.status)) ? "jobs_finished" : "incomplete";
}
function incidentSummary(list) {
  const totals = { warning: 0, error: 0, critical: 0, unassignedReview: 0, limited: list.limited };
  for (const i of list.items) {
    totals[i.severity]++;
    if (!i.acknowledged) totals.unassignedReview++;
  }
  const next = totals.critical
    ? "contain"
    : totals.unassignedReview
      ? "acknowledge"
      : list.limited
        ? "verify"
        : list.items.length
          ? "monitor"
          : "clear";
  return { ...totals, next };
}
function assess(proof, timeline, now, threshold) {
  const end = Date.parse(timeline.item?.end);
  const mature = Number.isFinite(end) && now >= end + 900000;
  const state = verdict(proof, timeline, threshold, proof.expectedSha);
  const complete = mature && state !== "incomplete" && proof.state === "verified";
  return {
    state: proof.state === "verified" && !mature ? "incomplete" : state,
    verification: proof.state,
    matched: proof.matchedReporters,
    expected: proof.expectedReporters,
    beforePct: timeline.before?.ratePct ?? null,
    afterPct: timeline.after?.ratePct ?? null,
    threshold,
    complete,
    delta: complete ? timeline.after.ratePct - timeline.before.ratePct : null,
    beforeP95: timeline.before?.worstP95Ms ?? null,
    afterP95: timeline.after?.worstP95Ms ?? null,
    beforeIncidents: timeline.before?.incidentSignals ?? null,
    afterIncidents: timeline.after?.incidentSignals ?? null
  };
}
function install(add, tools, digest) {
  add(
    "task_reconciliation",
    ["tasks.read", "updates.read"],
    "Compare the newest stale active GitHub task in the last 20 visible records with the exact provider attempt. Finished jobs are a hint only. No task writes.",
    empty,
    z.strictObject({
      sample: count,
      staleActive: count,
      limited: flag,
      sha: z
        .string()
        .regex(/^[a-f0-9]{40}$/)
        .nullable(),
      repository: z
        .string()
        .regex(/^[a-f0-9]{16}$/)
        .nullable(),
      taskId: z
        .string()
        .regex(/^[a-f0-9]{24}$/)
        .nullable(),
      runId: num,
      attempt: num,
      updatedAt: time,
      source: z.enum(["not_needed", "incomplete", "active", "jobs_finished"])
    }),
    async (u, args, now) => {
      const page = await tools.github_ci_status.read(u, { limit: 20 }, now);
      const stale = page?.items.filter(r => r.stale && !states.isTerminal(r.status)) || [];
      const row = stale[0];
      let repository = null;
      let source = page && !row ? "not_needed" : "incomplete";
      if (row?.sha && Number.isSafeInteger(row.runId) && row.runId > 0 && row.runId < 1e15 && row.attempt > 0) {
        const live = await github("github-center-run " + row.runId);
        const current = await tools.github_ci_status.read(u, { limit: 20 }, now);
        const same = current?.items.find(
          r =>
            r.taskId === row.taskId &&
            r.updatedAt === row.updatedAt &&
            r.sha === row.sha &&
            r.status === row.status &&
            r.attempt === row.attempt &&
            r.runId === row.runId &&
            r.stale
        );
        source = evidence(same, live);
        if (source !== "incomplete") repository = digest("repository", live.repositoryId);
      }
      return {
        repository,
        sha: row?.sha ?? null,
        sample: page?.items.length || 0,
        staleActive: stale.length,
        limited: !page || page.limited,
        taskId: row?.taskId ?? null,
        runId: row?.runId ?? null,
        attempt: row?.attempt ?? null,
        updatedAt: row?.updatedAt ?? null,
        source
      };
    }
  );
  add(
    "incident_triage",
    ["incidents.read"],
    "Severity and acknowledgement across at most 20 active incidents. No log data.",
    empty,
    z.strictObject({
      warning: count,
      error: count,
      critical: count,
      unassignedReview: count,
      limited: flag,
      next: z.enum(["contain", "acknowledge", "verify", "monitor", "clear"])
    }),
    async (u, a, now) => incidentSummary(await tools.incident_list.read(u, a, now))
  );
  add(
    "release_assessment",
    [...new Set([...tools.deployment_verify.grants, ...tools.deployment_timeline.grants])],
    "Verify one attempt, then compare its 15-minute windows. Threshold in percentage points. Incident counts do not establish causality.",
    tools.deployment_verify.inputSchema.extend({ threshold: z.number().min(0).max(100).optional() }),
    z.strictObject({
      state: z.enum(["healthy", "regression", "incomplete"]),
      verification: z.enum(["verified", "incomplete", "mismatch", "unready"]),
      matched: num,
      expected: num,
      beforePct: num,
      afterPct: num,
      threshold: num,
      complete: flag,
      delta: z.number().nullable(),
      beforeP95: num,
      afterP95: num,
      beforeIncidents: num,
      afterIncidents: num
    }),
    async (u, { threshold = 1, ...args }, now) => {
      const [proof, history] = await Promise.all([
        tools.deployment_verify.read(u, args, now),
        tools.deployment_timeline.read(u, args, now)
      ]);
      return assess(proof, history, now, threshold);
    }
  );
}
module.exports = { install, evidence, assess, incidentSummary };
