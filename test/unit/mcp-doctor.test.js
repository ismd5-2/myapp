"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const doctor = require("../../services/mcp/doctor");
test("All eight operational recipes use registered read tools and keep evidence distinct from inference", () => {
  const catalog = require("../../services/mcp/catalog");
  assert.equal(Object.keys(doctor.recipes).length, 8);
  for (const tools of Object.values(doctor.recipes))
    for (const tool of tools) assert(catalog.bundleTools.includes(tool));
  const metrics = {},
    issues = [],
    findings = [];
  doctor.diagnose(
    "api_performance",
    { samples: 0, failures: null, p95Ms: null, body: "PRIVATE_" },
    metrics,
    issues,
    findings
  );
  assert.equal(findings[0].certainty, "incomplete");
  doctor.diagnose(
    "ai_budget",
    { items: [{ estimatedUsd: null, requests: 9, requestLimit: 10, unpriced: 9, ref: "PRIVATE_" }] },
    metrics,
    issues,
    findings
  );
  assert.equal(metrics.estimatedUsd, null);
  assert.equal(metrics.nearBudget, 1);
  assert(issues.includes("budget"));
  assert(!JSON.stringify({ metrics, issues, findings }).includes("PRIVATE_"));
});
