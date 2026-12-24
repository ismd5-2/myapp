"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const flow = require("../../services/mcp/flows");
const plan = { steps: flow.template, threshold: 2, channel: "admin" };
test("Typed release flows reject cycles, duplicate blocks, missing decisions and external code", () => {
  assert(flow.config.safeParse(plan).success);
  for (const steps of [
    [...flow.template, "verify"],
    flow.template.filter(s => s !== "wait"),
    ["deployment", "verify", "verify", "condition", "finish"],
    ["deployment", "verify", "timeline", "condition", "http", "finish"]
  ])
    assert(!flow.config.safeParse({ ...plan, steps }).success);
  assert(!flow.config.safeParse({ ...plan, url: "https://example.invalid" }).success);
});
test("The same runner handles healthy, partial and regressed fixture data without effects", async () => {
  for (const scenario of ["healthy", "incomplete", "regression"]) {
    const result = await flow.evaluate({}, plan, null, null, scenario);
    assert.equal(result.result, scenario);
    assert.equal(result.receipts.at(-1).step, scenario === "regression" ? "wait" : "finish");
  }
  assert.equal(
    flow.verdict({ state: "verified", expectedSha: "old" }, { item: { success: true, sha: "new" } }, 1, "new"),
    "incomplete"
  );
});
test("Flow replay cursor rejects prior attempts, bad sources and stale provider observations", () => {
  const now = Date.now(),
    at = new Date(now - 10),
    row = { started: new Date(now - 500) };
  const source = {
    repositoryId: 7,
    repository: "demo",
    historyObservedAt: now / 1000,
    runs: [
      {
        repositoryId: 7,
        repository: "demo",
        runId: 33,
        attempt: 2,
        assessment: { eligibleHistory: true, observedAt: at.toISOString() }
      }
    ]
  };
  assert.equal(flow.candidate(source, row, now).attempt, 2);
  assert(!flow.candidate(source, { ...row, signalState: { at } }, now));
  assert(!flow.candidate({ ...source, repositoryId: 4 }, row, now));
  assert(!flow.candidate(source, row, now + 50000));
});
