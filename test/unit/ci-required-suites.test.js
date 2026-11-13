const test = require("node:test"),
  assert = require("node:assert/strict");
const gate = require("../../scripts/ci-required-suites.cjs");
test("required suites preserve exact source, named jobs and real failures", () => {
  const s = { jobs: ["Browser"] },
    sha = "a".repeat(40),
    branch = "feature",
    run = {
      id: 1,
      head_sha: sha,
      head_branch: branch,
      event: "pull_request",
      status: "completed",
      conclusion: "success"
    },
    jobs = [{ name: "Browser", status: "completed", conclusion: "success" }];
  assert.equal(gate.passed(s, run, jobs, sha, branch), true);
  for (const changed of [
    { head_sha: "b".repeat(40) },
    { head_branch: "main" },
    { event: "push" },
    { status: "in_progress" },
    { conclusion: "failure" }
  ])
    assert.equal(gate.passed(s, { ...run, ...changed }, jobs, sha, branch), false);
  assert.equal(gate.passed(s, run, [{ ...jobs[0], conclusion: "skipped" }], sha, branch), false);
  assert.equal(
    gate.newest([run, { ...run, id: 3, conclusion: "cancelled" }, { ...run, id: 2, conclusion: "failure" }]).id,
    2
  );
  const ui = gate.selected(["public/js/ui-media.js"]);
  assert.ok(ui.some(x => x.workflow === "ui5-media.yml"));
  assert.ok(ui.some(x => x.workflow === "ui6-admin.yml"));
  assert.equal(gate.selected(["docs/ONLY.md"]).length, 0);
});
