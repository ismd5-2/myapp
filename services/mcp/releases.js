"use strict";
const { z } = require("zod");
const { num, ref, time, empty, iso, number, flag } = require("./metrics");
const { production } = require("./evidence");
const sha = z.string().regex(/^[a-f0-9]{40}$/),
  positive = z.number().int().min(1).max(999999999999999);
const run = z.strictObject({ runId: positive, attempt: positive }),
  grant = ["updates.read"];
const key = a => a.runId + "-" + a.attempt;
const safe = v => (sha.safeParse(v).success ? v : null);
const history = async p =>
  p
    ? require("../releaseCenter")
        .historyFor(p)
        .catch(() => [])
    : [];
const point = z.strictObject({
  sha: sha.nullable(),
  baseline: sha.nullable(),
  started: time,
  end: time,
  success: flag,
  rolledBack: flag,
  durationMs: num,
  downtimeMs: num
});
function summary(row) {
  return row
    ? {
        sha: safe(row.sha),
        baseline: safe(row.baseline),
        started: iso(row.started),
        end: iso(row.end),
        success: row.success === true,
        rolledBack: row.rollback === true,
        durationMs: number(row.duration),
        downtimeMs: number(row.metrics?.downtimeMs)
      }
    : null;
}
const windowShape = z.strictObject({
  at: time,
  reporters: num,
  samples: num,
  errors: num,
  ratePct: num,
  worstP95Ms: num,
  incidentSignals: num,
  limited: flag
});
async function windowAt(start, end, expectedSha) {
  // One rolling snapshot per reporter. Never sum overlapping windows of the same process.
  const [rows, incidents] = await Promise.all([
    require("../../models/ClusterCapacitySample")
      .find({ measuredAt: { $gt: new Date(start), $lte: new Date(end) } })
      .sort({ measuredAt: -1 })
      .select("measuredAt instanceId summary.slo.api summary.release")
      .limit(257)
      .maxTimeMS(1600)
      .lean(),
    require("../changeTimelineSources").incidents({ from: start, to: end })
  ]);
  const seen = new Set(),
    matched = [];
  for (const row of rows.slice(0, 256)) {
    if (row.summary?.release?.environment !== "production" || seen.has(row.instanceId)) continue;
    seen.add(row.instanceId);
    const s = row.summary?.slo?.api;
    if (
      expectedSha &&
      row.summary.release.releaseSha === expectedSha &&
      s?.samples > 0 &&
      number(s.errors) !== null &&
      s.errors <= s.samples
    )
      matched.push({ s, at: row.measuredAt });
  }
  const total = k => (matched.length ? matched.reduce((sum, r) => sum + r.s[k], 0) : null);
  const samples = total("samples"),
    errors = total("errors"),
    p95 = matched.map(r => number(r.s.p95Ms)).filter(x => x !== null);
  return {
    at: iso(matched[0]?.at),
    reporters: matched.length,
    samples,
    errors,
    ratePct: samples ? (100 * errors) / samples : null,
    worstP95Ms: p95.length ? Math.max(...p95) : null,
    incidentSignals: incidents.length,
    limited:
      rows.length > 256 || incidents.length > require("../changeTimelineSources").MAX || matched.length !== seen.size
  };
}
async function timeline(user, a, now) {
  const rows = await history(await production()),
    entry = rows.find(r => r.key === key(a));
  const item = summary(entry);
  if (!item?.started || !item.end || entry.end < entry.started || entry.end > now)
    return { item, before: null, after: null };
  const span = 15 * 60000;
  const [before, after] = await Promise.all([
    windowAt(entry.started - span, entry.started, item.baseline),
    windowAt(entry.end, Math.min(now, entry.end + span), item.sha)
  ]);
  return { item, before, after };
}
async function github(command, body) {
  const source = await require("../githubRepository").current();
  if (!source?.repositoryId) return null;
  const data = await require("../systemUpdates")
    .run(command, body)
    .catch(() => null);
  return data?.repositoryId === source.repositoryId ? data : null;
}
function install(add, { digest, taskRows, projectTask, taskShape }) {
  add(
    "github_pr_details",
    grant,
    "Latest head/base and merge flag from the configured repository. No diff or comment content.",
    z.strictObject({ number: positive.max(1000000000) }),
    z.strictObject({
      number: num,
      state: z.enum(["open", "closed", "merged", "unknown"]),
      head: sha.nullable(),
      base: sha.nullable(),
      files: num
    }),
    async (u, { number: id }) => {
      const r = await github(
        "github-center-detail",
        JSON.stringify({ kind: "pull", number: id, page: 1, revision: "" })
      );
      const row = r?.number === id ? r : null;
      return {
        number: id,
        state:
          row?.merged === true
            ? "merged"
            : row?.merged === false && ["open", "closed"].includes(row.state)
              ? row.state
              : "unknown",
        head: safe(row?.head),
        base: safe(row?.base),
        files: number(row?.total)
      };
    }
  );
  add(
    "github_ci_diagnostics",
    grant,
    "Failed jobs and step ordinals bound to the exact attempt and SHA. No raw workflow text.",
    run,
    z.strictObject({
      bound: flag,
      pullRequestCheck: flag,
      repository: ref.nullable(),
      sha: sha.nullable(),
      limited: flag,
      failures: z
        .array(z.strictObject({ job: num, step: num, group: z.enum(["test", "build", "deploy", "checkout", "other"]) }))
        .max(20)
    }),
    async (u, a) => {
      const data = await github("github-center-run " + a.runId);
      const bound = !!(
        data?.attemptBound === true &&
        data.runId === a.runId &&
        data.attempt === a.attempt &&
        safe(data.sha)
      );
      const failures = [];
      if (bound)
        for (const [i, j] of data.jobs.entries())
          if (["failure", "timed_out"].includes(j.status)) {
            const step = j.steps.findIndex(s => ["failure", "timed_out"].includes(s.status)),
              label = j.steps[step]?.name || "";
            failures.push({
              job: i + 1,
              step: step < 0 ? null : step + 1,
              group: ["test", "build", "deploy", "checkout"].find(k => label.toLowerCase().includes(k)) || "other"
            });
          }
      return {
        bound,
        pullRequestCheck: bound && data.pullRequestCheck === true,
        repository: bound ? digest("repository", data.repositoryId) : null,
        sha: bound ? data.sha : null,
        limited: !bound || data.total > data.jobs.length || data.jobs.some(j => j.steps.length >= 25),
        failures
      };
    }
  );
  add(
    "release_compare",
    grant,
    "Compare durations and coverage of two recorded production attempts.",
    z.strictObject({ from: run, to: run }),
    z.strictObject({ from: point.nullable(), to: point.nullable(), sameCode: flag.nullable() }),
    async (u, a) => {
      const rows = await history(await production()),
        find = id => summary(rows.find(r => r.key === key(id))),
        from = find(a.from),
        to = find(a.to);
      return { from, to, sameCode: from?.sha && to?.sha ? from.sha === to.sha : null };
    }
  );
  add(
    "deployment_timeline",
    [...grant, "capacity.read", "incidents.read", "system.read"],
    "15-minute windows around one deployment. Latest rolling API sample per reporter, incident signals are correlation only.",
    run,
    z.strictObject({ item: point.nullable(), before: windowShape.nullable(), after: windowShape.nullable() }),
    timeline
  );
  add(
    "deployment_preflight",
    [...grant, "system.read", "migrations.read", "backups.read", "backups.verify"],
    "Advisory only. Never dispatch. CI and final approval remain with Release Center.",
    empty,
    z.strictObject({
      active: flag.nullable(),
      maintenance: flag,
      migrationBlock: flag,
      recoveryReady: flag.nullable(),
      ready: flag.nullable(),
      pipelineCheckRequired: z.literal(true)
    }),
    async () => {
      const [p, m, s] = await Promise.all([
        production(),
        require("./dataHealth").migrations(),
        require("../disasterRecovery")
          .status({ readOnly: true })
          .catch(() => null)
      ]);
      return {
        active: p ? p.runs.some(r => r.status !== "completed") : null,
        maintenance: !!require("../releaseCenter").banner,
        migrationBlock: !!(m.failed || m.interrupted || m.running),
        recoveryReady: require("./evidence").recoveryReport(s).ready,
        ready: require("../health").ready()?.ready ?? null,
        pipelineCheckRequired: true
      };
    }
  );
  add(
    "rollback_preview",
    [...grant, "updates.write", "migrations.read"],
    "Check a previous successful host revision. Code-only rollback does not restore data. Recheck SHA, readiness and Fleet in Release Center.",
    run,
    z.strictObject({
      target: sha.nullable(),
      baseline: sha.nullable(),
      migration: z.enum(["unknown", "compatible", "review", "incompatible"]),
      restoresData: z.literal(false),
      needsApproval: z.literal(true)
    }),
    async (u, a) => {
      const rows = await history(await production()),
        target = safe(rows.find(r => r.key === key(a) && r.success)?.sha);
      const proof = target
        ? await require("../systemUpdates")
            .checkRollback(target)
            .catch(() => null)
        : null;
      const valid =
        proof?.target === target &&
        proof?.baselineSha &&
        proof.baselineSha === require("../releaseIdentity").current().releaseSha;
      return {
        target,
        baseline: valid ? safe(proof.baselineSha) : null,
        migration:
          !valid || proof.migration === "unknown"
            ? "unknown"
            : !proof.eligible
              ? "incompatible"
              : proof.migration === "compatible"
                ? "compatible"
                : "review",
        restoresData: false,
        needsApproval: true
      };
    }
  );
  add(
    "backup_verification_history",
    ["backups.read", "backups.verify", "tasks.read"],
    "Last twenty visible creation, verification and drill tasks, separated by source and backup reference.",
    empty,
    z.strictObject({
      items: z
        .array(
          z.strictObject({
            ...taskShape,
            action: z.enum(["create", "drill", "verify"]),
            store: z.enum(["local", "offsite", "unknown"]),
            ref: ref.nullable()
          })
        )
        .max(20),
      limited: flag
    }),
    async (u, a, now) => {
      const rows = await taskRows(u, {}, { kind: { $in: ["backup", "backup_verify", "disaster_recovery_drill"] } }, 20);
      return {
        ...rows,
        items: rows.items.map(r => {
          const action = r.kind === "backup" ? "create" : r.kind === "backup_verify" ? "verify" : "drill",
            store =
              action === "verify"
                ? "local"
                : ["local", "offsite"].includes(r.metadata?.source)
                  ? r.metadata.source
                  : "unknown";
          const id = r.metadata?.backupId;
          return {
            ...projectTask(r, now),
            action,
            store,
            ref:
              id && id !== "latest" && store !== "unknown" ? digest(store === "local" ? "backup" : "offsite", id) : null
          };
        })
      };
    }
  );
  add(
    "recovery_preview",
    ["backups.read", "backups.verify"],
    "Isolated drill scope and point binding. Never restores or downloads a backup.",
    z.strictObject({ store: z.enum(["local", "offsite"]) }),
    z.strictObject({
      latest: ref.nullable(),
      tested: ref.nullable(),
      verified: flag,
      resources: flag.nullable(),
      collections: num,
      documents: num,
      scope: z.literal("isolated")
    }),
    async (u, a) => {
      const data = await require("../disasterRecovery")
          .status({ readOnly: true })
          .catch(() => null),
        r = data?.[a.store],
        proof = r?.evidence;
      const id = value =>
        value && value !== "latest" ? digest(a.store === "local" ? "backup" : "offsite", value) : null;
      const latest = id(r?.latest?.id),
        tested = id(proof?.backupId);
      const verified = !!(
        latest &&
        tested === latest &&
        proof.source === a.store &&
        require("./evidence").recoveryReport(data)[a.store].matchesLatest
      );
      return {
        latest,
        tested,
        verified,
        resources: data?.operations?.resources?.sufficient ?? null,
        collections: verified ? number(proof.collections) : null,
        documents: verified ? number(proof.documents) : null,
        scope: "isolated"
      };
    }
  );
}
module.exports = { install, timeline, github };
