"use strict";
// Only counts and finite review hints may cross the boundary. PR text and logs are untrusted.
const { z } = require("zod");
const id = z.number().int().positive().max(999999999999999);
const ai = z
  .strictObject({
    id: z.string().regex(/^(legacy|[a-f\d]{24})$/),
    revision: z.number().int().nonnegative(),
    shareAggregates: z.literal(true)
  })
  .optional();
function input(revision) {
  return z.union([
    z.strictObject({ revision }),
    z.strictObject({ revision, topic: z.literal("review"), number: id.max(1000000000), ai }),
    z.strictObject({ revision, topic: z.literal("diagnose"), runId: id, attempt: id, ai })
  ]);
}
const tools = ["pull_request_read", "actions_get", "get_job_logs"];
function payload(response) {
  if (!response || response.isError) throw Error("tool");
  return response.structuredContent ?? JSON.parse(response.content?.find(x => x.type === "text")?.text);
}
const categories = [
  ["access", /(^|\/)(middleware|permissions?|auth|oauth|secrets?|credentials|sessions?)([./_-]|$)/i],
  ["storage", /(^|\/)(models|migrations|schemas?|database)\//i],
  ["pipeline", /(^|\/)(\.github\/workflows|ops|deploy|Dockerfile|docker-compose)/i],
  ["dependencies", /(^|\/)(package(-lock)?\.json|build\.gradle(\.kts)?)$/i],
  ["interface", /(^|\/)(views|public|admin-assets|locales|assets)\//i],
  ["tests", /(^|\/)(tests?|__tests__)\/|\.(test|spec)\./i]
];
const rules = [
  ["debug", /\bdebugger\b|console\.log\(/],
  ["skipped", /\b(test|it|describe)\.(skip|only)\s*\(/],
  ["markup", /\.innerHTML\s*\+?=/],
  ["ignored", /catch\s*(?:\([^)]*\))?\s*\{\s*\}/]
];
function reviewFiles(rows, total) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 50) throw Error("files");
  const metrics = { files: rows.length, patches: 0, tests: 0 },
    issues = new Set();
  for (const file of rows) {
    if (!file || typeof file.filename !== "string" || !file.filename) throw Error("filename");
    for (const [category, re] of categories) {
      if (![file.filename, file.previous_filename].some(s => typeof s === "string" && re.test(s))) continue;
      metrics[category] = (metrics[category] || 0) + 1;
      if (category !== "tests") issues.add(category);
    }
    if (typeof file.patch !== "string" || !file.patch || file.patch.length > 65536) continue;
    metrics.patches++;
    const lines = file.patch
      .split("\n")
      .filter(l => l.startsWith("+") && !l.startsWith("+++ "))
      .join("\n");
    for (const [category, re] of rules) if (re.test(lines)) issues.add(category);
  }
  if (!metrics.tests) issues.add("missingTests");
  if (!Number.isInteger(total) || total !== rows.length || metrics.patches < rows.length) issues.add("coverage");
  return { metrics, issues: [...issues] };
}
const sha = value => (typeof value === "string" && /^[a-f0-9]{40}$/.test(value) ? value : null);
function pr(data, number) {
  const row = data?.pull_request || data?.pullRequest || data;
  const head = sha(row?.head?.sha);
  if (row?.number !== number || !head) throw Error("pr");
  return { head, base: sha(row.base?.sha), total: row.changed_files ?? row.changedFiles };
}
function runInfo(data, args) {
  const row = data?.workflow_run || data?.workflowRun || data?.run || data;
  const head = sha(row?.head_sha ?? row?.headSha);
  if (
    (row?.id ?? row?.run_id) !== args.runId ||
    (row.run_attempt ?? row.runAttempt) !== args.attempt ||
    !head ||
    row.status !== "completed"
  )
    throw Error("attempt");
  return {
    head,
    conclusion: row.conclusion,
    start: row.run_started_at ?? row.runStartedAt,
    end: row.updated_at ?? row.updatedAt
  };
}
function diagnose(row, logs) {
  const duration = Date.parse(row.end) - Date.parse(row.start);
  const metrics = {
    durationSeconds: Number.isFinite(duration) && duration >= 0 ? Math.round(duration / 1000) : null,
    failed: row.conclusion === "failure" || row.conclusion === "timed_out"
  };
  const issues = [];
  if (!["success", "failure", "timed_out"].includes(row.conclusion) || metrics.durationSeconds === null)
    issues.push("coverage");
  if (metrics.failed) {
    const text =
      logs && !logs.isError ? JSON.stringify(logs.structuredContent ?? logs.content ?? "").slice(0, 250000) : "";
    for (const [name, re] of [
      ["timeout", /timed? ?out|timeout|exceeded the maximum execution time/i],
      ["tests", /AssertionError|tests? failed|not ok \d|ERR_ASSERTION/i],
      ["dependencies", /npm (?:ERR!|error)|ERESOLVE|cannot find module/i],
      ["format", /prettier|eslint|formatting issues/i],
      ["capacity", /heap out of memory|ENOSPC|no space left/i],
      ["pipeline", /fleet_gate_command_failed|release_inputs_changed|bootstrap failed/i]
    ])
      if (re.test(text)) issues.push(name);
    if (issues.every(key => key === "coverage")) issues.unshift("failure");
  }
  return { metrics, issues };
}
async function analyze(args, call) {
  if (args.topic === "review") {
    const read = (method, extra) => call(tools[0], { method, pullNumber: args.number, ...extra }).then(payload);
    const before = pr(await read("get"), args.number);
    const data = await read("get_files", { page: 1, perPage: 50 });
    const after = pr(await read("get"), args.number);
    if (before.head !== after.head || before.base !== after.base) throw Error("stale");
    return { sha: after.head, ...reviewFiles(Array.isArray(data) ? data : (data?.files ?? data?.items), after.total) };
  }
  if (args.topic !== "diagnose") throw Error("topic");
  const read = async () =>
    runInfo(payload(await call(tools[1], { method: "get_workflow_run", resource_id: String(args.runId) })), args);
  const before = await read();
  let logs;
  if (["failure", "timed_out"].includes(before.conclusion)) {
    logs = await call(tools[2], { run_id: args.runId, failed_only: true, return_content: true, tail_lines: 100 });
    const after = await read();
    if (before.head !== after.head || before.conclusion !== after.conclusion) throw Error("stale");
  }
  return { sha: before.head, ...diagnose(before, logs) };
}
module.exports = { input, tools, analyze, reviewFiles, diagnose };
