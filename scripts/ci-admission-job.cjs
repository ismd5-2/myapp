"use strict";
const { execFileSync } = require("node:child_process");
const ID = /^[1-9][0-9]{0,15}$/;
function reservedJob(env, pages, role = "admission") {
  if (!["admission", "ui"].includes(role)) return false;
  const jobName = role === "ui" ? "UI isolated lab checks" : "Exact-head feature admission (isolated)";
  const label = role === "ui" ? "quangit-ui-isolated" : "quangit-admission-isolated";
  if (![env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT, env.EXPECTED_RUNNER_ID].every(v => ID.test(v || ""))) return false;
  const jobs = pages.flatMap(p => p.jobs || []);
  if (pages[0]?.total_count !== jobs.length || new Set(jobs.map(j => j.id)).size !== jobs.length) return false;
  const rows = jobs.filter(j => j.name === jobName);
  return (
    rows.length === 1 &&
    rows[0].run_id === Number(env.GITHUB_RUN_ID) &&
    rows[0].run_attempt === Number(env.GITHUB_RUN_ATTEMPT) &&
    rows[0].runner_id === Number(env.EXPECTED_RUNNER_ID) &&
    rows[0].runner_name === env.RUNNER_NAME &&
    rows[0].status === "in_progress" &&
    rows[0].labels?.includes(label)
  );
}
if (require.main === module) {
  try {
    const e = process.env;
    if (
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(e.GITHUB_REPOSITORY || "") ||
      ![e.GITHUB_RUN_ID, e.GITHUB_RUN_ATTEMPT].every(v => ID.test(v || ""))
    )
      throw Error("invalid job identity");
    const data = JSON.parse(
      execFileSync(
        "gh",
        [
          "api",
          "--paginate",
          "--slurp",
          "repos/" +
            e.GITHUB_REPOSITORY +
            "/actions/runs/" +
            e.GITHUB_RUN_ID +
            "/attempts/" +
            e.GITHUB_RUN_ATTEMPT +
            "/jobs?per_page=100"
        ],
        { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }
      )
    );
    if (!reservedJob(e, data, process.argv[2] || "admission")) throw Error("reserved runner identity not confirmed");
    console.log("Reserved runner identity verified");
  } catch {
    console.error("Reserved runner evidence unavailable or mismatched");
    process.exitCode = 1;
  }
}
module.exports = { reservedJob };
