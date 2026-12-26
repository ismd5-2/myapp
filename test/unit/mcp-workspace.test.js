"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const review = require("../../services/mcp/githubReview");
const transport = require("../../services/mcp/remoteTransport");
const triage = require("../../services/mcp/triage");
const reports = require("../../services/mcp/workspaceReports");
const orders = require("../../services/mcp/deviceOrders");
const { z } = require("zod");
const head = "a".repeat(40);
const repository = { owner: "organization", name: "sample" };
const user = { _id: "1".repeat(24), role: "admin" };
const structuredContent = data => ({ structuredContent: data });
test("Dedicated review input rejects wrong topics, arbitrary tool selection and unapproved model data", () => {
  const input = review.input(z.literal("r"));
  const req = { revision: "r", topic: "diagnose", runId: 32, attempt: 1 };
  assert(input.safeParse(req).success);
  for (const extra of [
    { topic: "open" },
    { attempt: 0 },
    { url: "https://example.invalid" },
    { tool: "other" },
    { ai: { id: "legacy", revision: 1, shareAggregates: false } }
  ])
    assert(!input.safeParse({ ...req, ...extra }).success);
  assert(!input.safeParse({ revision: "r", topic: "review", number: -1 }).success);
});
test("Read-only SDK uses the configured repository and filters untrusted file, patch and log contents", async t => {
  const calls = [];
  const token = "TEST_CREDENTIAL";
  let change = false,
    reads = 0;
  t.mock.method(require("../../services/adminAssistantTransport"), "request", async (url, { body, headers }) => {
    const r = JSON.parse(body);
    assert.equal(url, "https://api.githubcopilot.com/mcp/readonly");
    assert.equal(headers.Authorization, "Bearer " + token);
    assert.equal(headers["X-MCP-Readonly"], "true");
    assert.deepEqual(headers["X-MCP-Tools"].split(","), review.tools);
    if (r.method === "notifications/initialized") return new Response(null, { status: 202 });
    let result;
    if (r.method === "initialize")
      result = {
        protocolVersion: r.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "test", version: "1.0.0" }
      };
    else if (r.method === "tools/list")
      result = { tools: review.tools.map(name => ({ name, inputSchema: { type: "object" } })) };
    else {
      const { name, arguments: a } = r.params;
      assert.equal(a.owner, repository.owner);
      assert.equal(a.repo, repository.name);
      calls.push(name);
      if (name === "pull_request_read" && a.method === "get")
        result = structuredContent({
          number: 7,
          head: { sha: change && ++reads > 1 ? "b".repeat(40) : head },
          changed_files: 2
        });
      else if (name === "pull_request_read")
        result = structuredContent({
          files: [
            {
              filename: "views/PRIVATE.ejs",
              previous_filename: "middleware/x",
              patch: "+test.only('PRIVATE')\n+div.innerHTML=unsafe"
            },
            { filename: "models/secret", patch: "+debugger" }
          ]
        });
      else if (name === "actions_get")
        result = structuredContent({
          workflow_run: {
            id: 9,
            head_sha: head,
            run_attempt: 2,
            status: "completed",
            conclusion: "failure",
            run_started_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:32Z"
          }
        });
      else if (name === "get_job_logs") {
        assert.deepEqual(a, {
          owner: repository.owner,
          repo: repository.name,
          run_id: 9,
          failed_only: true,
          return_content: true,
          tail_lines: 100
        });
        result = { content: [{ type: "text", text: "PRIVATE job failed: AssertionError, ENOSPC" }] };
      } else assert.fail("unexpected tool");
    }
    return Response.json({ jsonrpc: "2.0", id: r.id, result });
  });
  const run = (input, check = async () => {}) =>
    transport.run({ provider: "github_review", topic: input.topic, input, repository, token, check });
  const pr = await run({ topic: "review", number: 7 });
  assert.deepEqual(calls, Array(3).fill("pull_request_read"));
  for (const k of ["access", "storage", "markup", "skipped", "missingTests"]) assert(pr.analysis.issues.includes(k));
  assert.equal(pr.analysis.sha, head);
  const job = await run({ topic: "diagnose", runId: 9, attempt: 2 });
  assert.equal(job.analysis.metrics.durationSeconds, 32);
  assert.deepEqual(job.analysis.issues, ["tests", "capacity"]);
  assert.doesNotMatch(JSON.stringify([job, pr]), /PRIVATE|secret|middleware|TEST_CREDENTIAL/);
  await assert.rejects(run({ topic: "diagnose", runId: 9, attempt: 3 }), /attempt/);
  change = true;
  await assert.rejects(run({ topic: "review", number: 7 }), /stale/);
  await assert.rejects(
    run({ topic: "review", number: 7 }, async () => {
      throw Error("revoked");
    })
  );
});
test("Review never equates missing patches with complete review", () => {
  assert(review.reviewFiles([{ filename: "old", previous_filename: "ops/a" }], 4).issues.includes("coverage"));
  assert.throws(() => review.reviewFiles([], 0));
  assert.throws(() => review.reviewFiles(Array(51).fill({ filename: "a" }), 51));
  assert(review.diagnose({ conclusion: "failure" }, null).issues.includes("failure"));
});
test("Reconciliation binds an entire job sample to its SHA, run and attempt", () => {
  const row = { sha: head, runId: 4, attempt: 2 };
  const verified = { ...row, attemptBound: true, total: 1, jobs: [{ status: "success" }] };
  assert.equal(triage.evidence(row, verified), "jobs_finished");
  assert.equal(triage.evidence(row, { ...verified, jobs: [{ status: "in_progress" }] }), "active");
  for (const extra of [
    { attemptBound: false },
    { attempt: 1 },
    { runId: 2 },
    { sha: null },
    { total: 2 },
    { jobs: [{ status: "unrecognized" }] }
  ])
    assert.equal(triage.evidence(row, { ...verified, ...extra }), "incomplete");
});
test("A release without 15 full minutes or complete coverage cannot receive a clean verdict", () => {
  const now = Date.now(),
    proof = { state: "verified", expectedSha: head, expectedReporters: 1, matchedReporters: 1 };
  const sample = { reporters: 1, samples: 50, ratePct: 2 };
  const history = {
    item: { success: true, sha: head, end: new Date(now - 900000).toISOString() },
    before: sample,
    after: { ...sample, ratePct: 1 }
  };
  const assess = (p = proof, h = history, n = now) => triage.assess(p, h, n, 1);
  assert.equal(assess().delta, -1);
  assert.equal(assess(proof, history, now - 1).state, "incomplete");
  assert.equal(assess(proof, { ...history, after: { ...sample, ratePct: 5 } }, now - 1).state, "incomplete");
  assert.equal(assess({ ...proof, state: "mismatch" }).state, "regression");
  assert.equal(assess(proof, { ...history, before: null }).delta, null);
  assert.equal(assess(proof, { ...history, after: { ...sample, ratePct: 5 } }).state, "regression");
  assert.equal(
    triage.incidentSummary({ items: [{ severity: "critical", acknowledged: true }], limited: false }).next,
    "contain"
  );
});
test("New read tools require exact source grants and cannot smuggle ticket or phone arguments", async () => {
  const catalog = require("../../services/mcp/catalog");
  const roles = grants => ({ _id: user._id, role: "moderator", permissions: { admin: ["mcp.write", ...grants] } });
  const read = (a, tool, args) => catalog.read(a, { owner: a._id, tool }, args);
  assert.equal(await read(roles(["addons.manage"]), "food_order_summary", {}), null);
  for (const [k, a] of Object.entries({
    support_reply_draft: { ticketId: user._id },
    translation_health: { secret: "x" },
    food_order_summary: { days: 32 },
    mika_readiness: { device: user._id }
  })) {
    assert.equal(await read(user, k, a), null);
    assert.equal(await read(roles([]), k, {}), null);
  }
  for (const lang of ["vi", "en"])
    for (const category of ["payment", "technical", "access", "general"]) {
      const r = await read(user, "support_reply_draft", { lang, category });
      assert(r.requiresReview && r.text.length > 20);
    }
});
test("Compatibility distinguishes incompatible, unknown and quarantined packages", () => {
  const check = (core, health) =>
    reports.compatibility({ manifest: { version: "1.2.3", core }, health }, () => "hidden");
  assert.equal(check(">=1.0.0").compatible, true);
  assert.equal(check("<1.0.0").next, "upgrade");
  assert.equal(check("bad").next, "verify");
  assert.equal(check("1.0.0", { status: "quarantined" }).next, "isolate");
});
test("Vietnam calendar boundary and unknown revenue stay explicit", () => {
  const now = Date.parse("2026-12-24T17:00:00.000Z");
  assert.equal(orders.windowStart(1, now - 1), now - 86400000);
  assert.equal(orders.windowStart(7, now), now - 6 * 86400000);
  const row = orders.totals({
    created: [
      { _id: "cancelled", n: 2 },
      { _id: "confirmed", n: 1 }
    ],
    served: [{ fulfilled: 1, gross: 0, missingTotals: 1 }]
  });
  assert.equal(row.pending, 1);
  assert.equal(row.revenueVnd, null);
  assert.equal(row.cancelled, 2);
});
test("MCP app identity follows site configuration while resource identifiers stay stable", () => {
  const apps = require("../../services/mcp/apps");
  const previous = globalThis.configs;
  try {
    globalThis.configs = { app_name: "Site & </title><img>" };
    const html = apps.html("task_summary");
    assert.match(html, /<title>Site &amp; &lt;\/title&gt;&lt;img&gt;<\/title>/);
    assert.doesNotMatch(html, /<img>/);
    assert.equal(apps.metadata("task_summary")._meta.ui.resourceUri, "ui://quangit/task_summary.html");
  } finally {
    globalThis.configs = previous;
  }
});
test("Only existing views can be registered, markup is network-free and output is language-complete", () => {
  const apps = require("../../services/mcp/apps");
  assert.throws(() => apps.html("../other"));
  const views = [];
  apps.register({ registerResource: (...args) => views.push(args) }, ["task_summary", "system_health"]);
  assert.equal(views.length, 1);
  for (const [name, fields] of Object.entries(apps.views)) {
    const html = apps.html(name);
    assert.match(html, /ui\/notifications\/tool-result/);
    assert.doesNotMatch(html, /innerHTML|https?:\/\/|localStorage|fetch\(/);
    for (const lang of ["vi", "en"]) {
      const t = require("../../locales/" + lang + ".json").mcp;
      for (const k of fields) assert(t["view_" + k] || t["metric_" + k], k);
    }
  }
});
test("Browser diagnostics have no configurable remote target and distinguish failed measurements", () => {
  const { argsFor, parseMetrics } = require("../../scripts/mcp-browser/check");
  for (const target of [
    "https://example.invalid",
    "http://localhost:5000",
    "http://127.0.0.1:8080/x",
    "http://127.0.0.1:456@outside.invalid"
  ])
    assert.throws(() => argsFor("devtools", target, "chromium"));
  for (const browser of ["playwright", "devtools"]) {
    assert.doesNotMatch(argsFor(browser, "http://127.0.0.1:3333", "browser").join(" "), /no-sandbox/);
    assert.match(argsFor(browser, "http://127.0.0.1:3333", "browser", true).join(" "), /no-sandbox/);
  }
  assert.throws(() => argsFor("other", "http://127.0.0.1:3333", "browser"));
  assert.equal(parseMetrics("qit_measure_1_390_0_100_200_0_1", 1, 390).loaded, true);
  assert.equal(parseMetrics("qit_measure_1_390_0_100_500_0_1", 1, 390).loaded, false);
  assert.throws(() => parseMetrics("not a measurement", 2, 390));
});
