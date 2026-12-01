const fs = require("node:fs");
const { execFileSync } = require("node:child_process");

const suites = ["release", "integration", "browser"];
const failed = new Set(["failure", "timed_out", "cancelled", "startup_failure", "action_required"]);

function latestJobs(rows, run) {
  const jobs = new Map();
  for (const job of rows) {
    if (
      job.run_id !== run.id ||
      !Number.isInteger(job.run_attempt) ||
      job.run_attempt < 1 ||
      job.run_attempt > run.run_attempt ||
      typeof job.name !== "string"
    )
      continue;
    const previous = jobs.get(job.name);
    if (!previous || previous.run_attempt < job.run_attempt) jobs.set(job.name, job);
  }
  return jobs;
}

function reusableSuites(paths, jobs) {
  const reuse = {};
  for (const suite of suites) {
    const job = jobs.get("Full CI / " + suite);
    if (job?.status !== "completed" || job.conclusion !== "success") continue;
    const success = name => job.steps?.some(step => step.name === name && step.conclusion === "success");
    if (!success("Validate release checkout") || !(success("Execute checks") || success("Reuse verified result")))
      continue;
    const signature = job.steps
      ?.filter(step => step.conclusion === "success")
      .map(step => /^Full CI runner ([a-f0-9]{64})$/.exec(step.name)?.[1])
      .find(Boolean);
    if (!signature) continue;
    // App code, fixtures, dependencies and CI settings are shared. Only test entry points
    // belonging to another suite are demonstrably outside the integration/browser inputs.
    const unchanged = paths.every(path => {
      const match = /^test\/(unit|integration|browser|e2e)\/[^/]+\.test\.js$/.exec(path);
      return suite !== "release" && match && match[1] !== suite;
    });
    if (unchanged) reuse[suite] = signature;
  }
  return reuse;
}

function plan(env, command = execFileSync) {
  const {
    TARGET_SHA: target,
    RESUME_RUN: previous,
    GITHUB_REPOSITORY: repository,
    GITHUB_REPOSITORY_ID: repositoryId,
    GITHUB_SHA: workflowSha
  } = env;
  const selected = env.PRODUCTION === "true" ? [...suites, "production-smoke"] : suites;
  const result = { suites: selected, reuse: {} };
  if (!/^[0-9a-f]{40}$/.test(target || "")) throw Error("Full CI requires an exact commit SHA");
  if (!previous || env.RUNNER_BACKEND !== "hosted" || env.GITHUB_REF !== "refs/heads/main") return result;

  const git = args => command("git", args, { encoding: "utf8" });
  const api = resource =>
    JSON.parse(
      command("gh", ["api", "repos/" + repository + "/actions/runs/" + resource], {
        encoding: "utf8",
        timeout: 15000
      })
    );
  try {
    if (!/^[1-9][0-9]{0,14}$/.test(previous) || Number(previous) >= Number(env.GITHUB_RUN_ID)) return result;
    const run = api(previous);
    const baseline = /^Full CI ([0-9a-f]{40})$/.exec(run.display_title || "")?.[1];
    const previousWorkflow = run.head_sha;
    if (
      String(run.id) !== previous ||
      String(run.repository?.id) !== repositoryId ||
      run.path !== ".github/workflows/full-ci.yml" ||
      run.head_branch !== "main" ||
      run.event !== "workflow_dispatch" ||
      run.status !== "completed" ||
      !failed.has(run.conclusion) ||
      !baseline ||
      baseline === target ||
      !/^[0-9a-f]{40}$/.test(previousWorkflow || "") ||
      !(Date.parse(run.updated_at) >= Date.now() - 7 * 86400000)
    )
      return result;
    const data = api(previous + "/jobs?filter=all&per_page=100");
    if (!Array.isArray(data.jobs) || data.total_count !== data.jobs.length) return result;

    git(["fetch", "--no-tags", "--depth=1", "origin", ...new Set([baseline, previousWorkflow, target])]);
    if (
      git([
        "diff",
        "--name-only",
        previousWorkflow,
        workflowSha,
        "--",
        ".github/workflows/full-ci.yml",
        "scripts/full-ci-resume.js"
      ])
    )
      return result;
    const paths = git(["diff", "--no-renames", "--name-only", "-z", baseline, target]).split("\0").filter(Boolean);
    result.reuse = reusableSuites(paths, latestJobs(data.jobs, run));
  } catch {
    console.warn("::warning::Previous Full CI results could not be verified. All suites will run.");
  }
  return result;
}

if (require.main === module) {
  const result = plan(process.env);
  for (const [key, value] of Object.entries(result))
    fs.appendFileSync(process.env.GITHUB_OUTPUT, key + "=" + JSON.stringify(value) + "\n");
}

module.exports = { plan, latestJobs, reusableSuites };
