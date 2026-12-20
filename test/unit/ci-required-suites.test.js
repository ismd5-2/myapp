require("../helpers/repository-env");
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
  assert.ok(ui.some(x => x.workflow === "ui-ci.yml" && x.jobs.includes("UI consolidated checks")));
  assert.equal(gate.selected(["docs/ONLY.md"]).length, 0);
});

test("recovery admission requires both actual PR labs with matching trigger paths", () => {
  const fs = require("node:fs"),
    path = require("node:path"),
    scope = require("../../scripts/ci-workflow-scope");
  const manifest = require("../../ops/ci-required-suites.json");
  for (const [workflow, job] of [
    ["backup-recovery-acceptance.yml", "Disposable MongoDB 7 recovery HTTP and browser"],
    ["backup-rebuild-lab.yml", "Disposable Docker recovery image and data lab"]
  ]) {
    const suite = manifest.suites.find(item => item.workflow === workflow);
    assert.ok(suite, workflow);
    assert.deepEqual(suite.jobs, [job]);
    const text = fs.readFileSync(path.resolve(__dirname, "../../.github/workflows", workflow), "utf8");
    assert.deepEqual(suite.paths, scope.patterns(text), workflow + " push paths");
    const index = text.indexOf("\n  pull_request:");
    assert.ok(index >= 0, workflow + " must subscribe to PR events");
    assert.deepEqual(suite.paths, scope.patterns(text.slice(index)), workflow + " PR paths");
    assert.ok(gate.selected(["services/backup.js"]).some(item => item.workflow === workflow));
    assert.ok(!gate.selected(["docs/ONLY.md"]).some(item => item.workflow === workflow));
  }
  const host = gate.selected(["test/unit/backup-recovery-host.test.py"]);
  assert.ok(host.some(item => item.workflow === "backup-rebuild-lab.yml"));
  assert.ok(!host.some(item => item.workflow === "backup-recovery-acceptance.yml"));
  const worker = gate.selected(["test/helpers/backup-source-import-worker.cjs"]);
  assert.ok(worker.some(item => item.workflow === "backup-recovery-acceptance.yml"));
  assert.ok(!worker.some(item => item.workflow === "backup-rebuild-lab.yml"));
});

test("recovery check requires three independent hosted jobs and all nine scenarios in order", () => {
  const { readFileSync } = require("node:fs");
  const { spawnSync } = require("node:child_process");
  const { jobs } = require("yaml").parse(readFileSync(".github/workflows/backup-rebuild-lab.yml", "utf8"));
  const check = jobs["image-recovery"];
  assert.equal(check.name, "Disposable Docker recovery image and data lab");
  assert.deepEqual(check.needs, ["scoped", "rollback", "full"]);
  assert.equal(check.if, "always()");
  assert.match(jobs.scoped.if, /head\.repo\.full_name == github\.repository/);
  for (const group of check.needs) {
    const job = jobs[group];
    assert.equal(job.if, jobs.scoped.if);
    assert.deepEqual(job.steps, jobs.scoped.steps);
    assert.equal(job.needs, undefined);
    assert.equal(job.env.LAB_GROUP, group);
    assert.equal(job["runs-on"], "ubuntu-24.04");
    assert.equal(job["timeout-minutes"], 45);
    assert.equal(job.outputs.cases, "${{ steps.lab.outputs.cases }}");
    const lab = job.steps.find(step => step.id === "lab");
    assert.match(lab.run, /LAB_GROUP="\$LAB_GROUP"/);
    assert.equal(spawnSync("bash", ["-n", "-c", lab.run]).status, 0);
  }
  const step = check.steps[0];
  const env = {
    SCOPED_RESULT: "success",
    ROLLBACK_RESULT: "success",
    FULL_RESULT: "success",
    SCOPED_CASES: "database_rollback,custom_restore,migration_block",
    ROLLBACK_CASES: "files_rollback,split_rollback,frozen_rollback",
    FULL_CASES: "runtime_only,crash_rescue,full_restore"
  };
  const lists = check.needs.map(group => env[group.toUpperCase() + "_CASES"]);
  assert.equal(new Set(lists.flatMap(list => list.split(","))).size, 9);
  const passes = overrides => spawnSync("bash", ["-c", step.run], { env: { ...env, ...overrides } }).status === 0;
  assert.equal(passes({}), true);
  for (const group of check.needs) {
    const key = group.toUpperCase();
    assert.equal(step.env[key + "_RESULT"], "${{ needs." + group + ".result }}");
    assert.equal(step.env[key + "_CASES"], "${{ needs." + group + ".outputs.cases }}");
    for (const status of ["failure", "skipped", "cancelled", ""]) {
      assert.equal(passes({ [key + "_RESULT"]: status }), false);
    }
    const cases = env[key + "_CASES"];
    const [a, b, c] = cases.split(",");
    for (const wrong of [[], [a, b], [a, a, c], [b, a, c], [a, b, c, c]]) {
      assert.equal(passes({ [key + "_CASES"]: wrong.join(",") }), false);
    }
    for (const other of lists.filter(list => list !== cases)) assert.equal(passes({ [key + "_CASES"]: other }), false);
  }
});

test("admission distinguishes GitHub single-segment paths from conservative cost checks", () => {
  const scope = require("../../scripts/ci-workflow-scope");
  assert.equal(scope.matches("admin-assets/js/admin*.js", "admin-assets/js/admin/config-center.js"), true);
  assert.equal(scope.matches("admin-assets/js/admin*.js", "admin-assets/js/admin/config-center.js", true), false);
  assert.equal(scope.matches("admin-assets/js/admin*.js", "admin-assets/js/admin.js", true), true);
  assert.equal(scope.matches("public/js/admin?.js", "public/js/admin/x.js", true), false);
  assert.equal(scope.matches("admin-assets/js/**/*.js", "admin-assets/js/admin.js", true), true);
  assert.equal(scope.matches("admin-assets/js/**/*.js", "admin-assets/js/admin/config-center.js", true), true);
  const nested = gate.selected(["admin-assets/js/admin/config-center.js"]);
  assert.ok(
    nested.some(
      suite =>
        suite.workflow === "operations-ci.yml" && suite.jobs.includes("NC operational Mongo and browser acceptance")
    )
  );
  assert.ok(
    !nested.some(
      suite => suite.workflow === "security-ci.yml" && suite.jobs.includes("Admin device and tracing checks")
    )
  );
  assert.ok(
    gate
      .selected(["admin-assets/js/admin.js"])
      .some(suite => suite.workflow === "security-ci.yml" && suite.jobs.includes("Admin device and tracing checks"))
  );
});

test("CLI uses strict repository endpoints and enforces paginated exact-head job evidence", () => {
  const fs = require("node:fs"),
    os = require("node:os"),
    path = require("node:path");
  const { spawnSync } = require("node:child_process");
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "app-ci-admission-"));
  const calls = path.join(temporary, "calls.jsonl");
  const workflow = fs.readFileSync(path.resolve(__dirname, "../../.github/workflows/ci.yml"), "utf8");
  const permissions = workflow.match(/permissions:\n([\s\S]*?)\njobs:/)?.[1] || "";
  assert.match(permissions, /pull-requests: read/);
  assert.doesNotMatch(permissions, /pull-requests: write/);
  const fixture = `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2), route = args.at(-1), mode = process.env.ADMISSION_FIXTURE_MODE;
const recovery = mode.startsWith("recovery_"), strict = mode.startsWith("recovery_strict_");
const changedFiles = [{filename:"docs/ONLY.md"},{filename:".github/workflows/nc-operational-upgrades.yml"}];
if (recovery) changedFiles.push({filename:".github/workflows/backup-rebuild-lab.yml"}, {filename:".github/workflows/backup-recovery-acceptance.yml"});
const publicSource = mode.startsWith("approved_public");
const repo = publicSource ? "sample-team/widget" : "previous-user/widget";
const root = "repos/" + repo;
const history = fs.existsSync(process.env.ADMISSION_FIXTURE_CALLS) ? fs.readFileSync(process.env.ADMISSION_FIXTURE_CALLS,"utf8").trim().split("\\n").filter(Boolean).map(JSON.parse) : [];
fs.appendFileSync(process.env.ADMISSION_FIXTURE_CALLS, JSON.stringify(route)+"\\n");
let response;
if (args[0] !== "api") throw Error("Unexpected CLI command");
if (route === root) response = {id: mode === "wrong_repository" ? 42 : 78102345, private: !publicSource && mode !== "public_repository", full_name: repo, visibility: publicSource || mode==="private_visibility_changed" ? "public" : "private", default_branch:"main",fork:mode==="private_fork",archived:mode==="private_archived",owner:{id:mode.endsWith("_wrong_owner")?540988:540987,login:mode==="private_wrong_login"?"elsewhere":repo.split("/")[0],type:"User"}};
else if (route === root+"/pulls/399") {
  const changed = mode === "head_moved" && history.includes(route);
  const wrongAuthor = mode === "approved_public_wrong_author" || (mode === "approved_public_author_changed" && history.includes(route));
  response = {state:"open",draft:false,changed_files:changedFiles.length,base:{ref:"main",sha:"c".repeat(40),repo:{full_name:repo,id:78102345,private:!publicSource}},user:{login:mode.startsWith("owner_")?mode.slice(6):repo.split("/")[0],id:wrongAuthor?1:540987,type:"User"},head:{sha:(changed?"b":"a").repeat(40),ref:"feature",repo:{full_name:mode==="fork"?"other/fork":repo,id:mode==="approved_public_fork"?42:78102345,private:!publicSource}}};
} else if (route === root+"/pulls/399/files?per_page=100" && args.includes("--paginate") && args.includes("--slurp")) {
  response = [changedFiles.slice(0,1),changedFiles.slice(1)];
} else if (route === root+"/actions/runs?event=pull_request&head_sha="+"a".repeat(40)+"&per_page=100" && args.includes("--paginate") && args.includes("--slurp")) {
  const run = {id:123,run_attempt:2,path:".github/workflows/operations-ci.yml",head_sha:"a".repeat(40),head_branch:"feature",event:"pull_request",status:"completed",conclusion:"success"};
  const duplicate = {...run,id:124,conclusion:mode==="newer_failure"?"failure":"cancelled"};
  const lab = {...run,id:125,path:".github/workflows/backup-rebuild-lab.yml",status:mode==="recovery_pending"?"in_progress":"completed",conclusion:mode==="recovery_pending"?null:mode==="recovery_failure"?"failure":"success"};
  const http = {...run,id:126,path:".github/workflows/backup-recovery-acceptance.yml"};
  const rows = [run];
  if (!strict) rows.push(duplicate);
  if (recovery) rows.push(lab,http);
  if (mode==="recovery_strict_cancelled") rows.push({...lab,id:127,conclusion:"cancelled"});
  response = [{total_count:rows.length+1,workflow_runs:[{...run,id:999,path:".github/workflows/unrelated.yml"}]},{workflow_runs:rows}];
} else if (route.includes("/jobs?per_page=100")) {
  const id = Number(route.split("/")[5]);
  const jobPath = strict ? "/attempts/2/jobs?per_page=100" : "/jobs?per_page=100";
  const names = {
    123:"NC operational Mongo and browser acceptance",
    125:"Disposable Docker recovery image and data lab",
    126:"Disposable MongoDB 7 recovery HTTP and browser"
  };
  if (!Object.hasOwn(names,id) || route !== root+"/actions/runs/"+id+jobPath) throw Error("Unexpected job route");
  const stale = id===125 && mode==="recovery_strict_stale_attempt";
  const skipped = (id===123 && mode==="skipped_job") || (id===125 && mode==="recovery_skipped_job");
  response = {total_count:1,jobs:[{run_id:id,run_attempt:stale?1:2,name:names[id],status:"completed",conclusion:skipped?"skipped":"success"}]};
} else {
  console.error("Unexpected or noncanonical API route: "+route);
  process.exit(1);
}
process.stdout.write(JSON.stringify(response));
`;
  try {
    fs.writeFileSync(path.join(temporary, "gh"), fixture, { mode: 0o700 });
    for (const [mode, expected] of [
      ["success", 0],
      ["owner_previous-user", 0],
      ["owner_example-dev", 2],
      ["private_wrong_owner", 2],
      ["private_archived", 2],
      ["private_fork", 2],
      ["private_visibility_changed", 2],
      ["private_wrong_login", 2],
      ["private_wrong_context", 2],
      ["owner_attacker", 2],
      ["newer_failure", 2],
      ["skipped_job", 2],
      ["recovery_pending", 2],
      ["recovery_failure", 2],
      ["recovery_skipped_job", 2],
      ["recovery_pass", 0],
      ["recovery_strict_pass", 0],
      ["recovery_strict_stale_attempt", 2],
      ["recovery_strict_cancelled", 2],
      ["head_moved", 2],
      ["wrong_expected_head", 2],
      ["wrong_repository", 2],
      ["public_repository", 2],
      ["approved_public", 0],
      ["approved_public_wrong_owner", 2],
      ["approved_public_wrong_author", 2],
      ["approved_public_author_changed", 2],
      ["approved_public_fork", 2],
      ["fork", 2]
    ]) {
      const repository = mode.startsWith("approved_public") ? "sample-team/widget" : "previous-user/widget";
      fs.writeFileSync(calls, "");
      const result = spawnSync(process.execPath, [path.resolve(__dirname, "../../scripts/ci-required-suites.cjs")], {
        env: {
          ...process.env,
          PATH: temporary + path.delimiter + process.env.PATH,
          REPO: repository,
          UPDATE_GITHUB_REPOSITORY: mode === "private_wrong_context" ? "elsewhere/widget" : repository,
          PR_NUMBER: "399",
          CI_EXPECTED_HEAD: mode === "wrong_expected_head" ? "b".repeat(40) : "a".repeat(40),
          CI_STRICT_EVIDENCE: String(mode.startsWith("recovery_strict_")),
          ADMISSION_FIXTURE_MODE: mode,
          ADMISSION_FIXTURE_CALLS: calls
        },
        encoding: "utf8"
      });
      assert.equal(result.status, expected, mode + ": " + result.stderr);
      if (mode === "newer_failure" || mode === "head_moved" || mode === "skipped_job" || mode === "success") {
        fs.writeFileSync(calls, "");
        const failFast = spawnSync(
          process.execPath,
          [path.resolve(__dirname, "../../scripts/ci-required-suites.cjs")],
          {
            env: {
              ...process.env,
              PATH: temporary + path.delimiter + process.env.PATH,
              CI_FAIL_FAST: "true",
              REPO: "previous-user/widget",
              UPDATE_GITHUB_REPOSITORY: repository,
              PR_NUMBER: "399",
              ADMISSION_FIXTURE_MODE: mode,
              ADMISSION_FIXTURE_CALLS: calls
            },
            encoding: "utf8"
          }
        );
        assert.equal(failFast.status, mode === "newer_failure" ? 3 : expected, failFast.stderr);
      }
      assert.doesNotMatch(result.stderr, /Unexpected or noncanonical API route/);
      const requested = fs.readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
      assert.equal(requested[0], `repos/${repository}`, "repository identity request must not have a trailing slash");
      assert.ok(
        requested.every(route => !route.includes("/actions/workflows/")),
        "new PR workflows use the paginated run catalog"
      );
      if (
        ["success", "owner_previous-user", "recovery_pass", "recovery_strict_pass", "approved_public"].includes(mode)
      ) {
        assert.match(result.stdout, /PASS operations-ci.yml 123/);
        assert.equal(requested.filter(route => route.includes("/actions/runs?")).length, 1);
      }
      if (["recovery_pass", "recovery_strict_pass"].includes(mode)) {
        assert.match(result.stdout, /PASS backup-rebuild-lab.yml 125/);
        assert.match(result.stdout, /PASS backup-recovery-acceptance.yml 126/);
        const attempt = mode === "recovery_strict_pass" ? "/attempts/2" : "";
        for (const id of [123, 125, 126])
          assert.ok(requested.includes(`repos/previous-user/widget/actions/runs/${id}${attempt}/jobs?per_page=100`));
      }
      if (["recovery_pending", "recovery_failure", "recovery_strict_cancelled"].includes(mode))
        assert.ok(
          requested.every(route => !route.includes("/jobs?")),
          "no job evidence is accepted while a run waits"
        );
      if (
        [
          "success",
          "owner_previous-user",
          "recovery_pending",
          "recovery_failure",
          "recovery_pass",
          "recovery_strict_pass",
          "approved_public",
          "approved_public_author_changed"
        ].includes(mode)
      )
        assert.equal(
          requested.filter(route => route === `repos/${repository}/pulls/399`).length,
          2,
          "final head fence must execute"
        );
    }
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});
