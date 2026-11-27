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

test("admission distinguishes GitHub single-segment paths from conservative cost checks", () => {
  const scope = require("../../scripts/ci-workflow-scope");
  assert.equal(scope.matches("admin-assets/js/admin*.js", "admin-assets/js/admin/config-center.js"), true);
  assert.equal(scope.matches("admin-assets/js/admin*.js", "admin-assets/js/admin/config-center.js", true), false);
  assert.equal(scope.matches("admin-assets/js/admin*.js", "admin-assets/js/admin.js", true), true);
  assert.equal(scope.matches("public/js/admin?.js", "public/js/admin/x.js", true), false);
  assert.equal(scope.matches("admin-assets/js/**/*.js", "admin-assets/js/admin.js", true), true);
  assert.equal(scope.matches("admin-assets/js/**/*.js", "admin-assets/js/admin/config-center.js", true), true);
  const nested = gate.selected(["admin-assets/js/admin/config-center.js"]);
  assert.ok(nested.some(suite => suite.workflow === "nc-operational-upgrades.yml"));
  assert.ok(!nested.some(suite => suite.workflow === "admin-device-trust.yml"));
  assert.ok(gate.selected(["admin-assets/js/admin.js"]).some(suite => suite.workflow === "admin-device-trust.yml"));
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
const root = "repos/issha4/myapp";
const repo = "issha4/myapp";
const history = fs.existsSync(process.env.ADMISSION_FIXTURE_CALLS) ? fs.readFileSync(process.env.ADMISSION_FIXTURE_CALLS,"utf8").trim().split("\\n").filter(Boolean).map(JSON.parse) : [];
fs.appendFileSync(process.env.ADMISSION_FIXTURE_CALLS, JSON.stringify(route)+"\\n");
let response;
if (args[0] !== "api") throw Error("Unexpected CLI command");
if (route === root) response = {id: mode === "wrong_repository" ? 42 : 1414460988, private: mode !== "public_repository", full_name: "issha4/myapp"};
else if (route === root+"/pulls/399") {
  const changed = mode === "head_moved" && history.includes(route);
  response = {state:"open",draft:false,base:{ref:"main",sha:"c".repeat(40)},user:{login:mode.startsWith("owner_")?mode.slice(6):repo.split("/")[0]},head:{sha:(changed?"b":"a").repeat(40),ref:"feature",repo:{full_name:mode==="fork"?"other/fork":"issha4/myapp"}}};
} else if (route === root+"/pulls/399/files?per_page=100" && args.includes("--paginate") && args.includes("--slurp")) {
  response = [[{filename:"docs/ONLY.md"}],[{filename:".github/workflows/nc-operational-upgrades.yml"},...(mode.startsWith("recovery_")?[{filename:".github/workflows/backup-rebuild-lab.yml"}]:[])]];
} else if (route === root+"/actions/runs?event=pull_request&head_sha="+"a".repeat(40)+"&per_page=100" && args.includes("--paginate") && args.includes("--slurp")) {
  const run = {id:123,path:".github/workflows/nc-operational-upgrades.yml",head_sha:"a".repeat(40),head_branch:"feature",event:"pull_request",status:"completed",conclusion:"success"};
  const duplicate = {...run,id:124,conclusion:mode==="newer_failure"?"failure":"cancelled"};
  const lab = {...run,id:125,path:".github/workflows/backup-rebuild-lab.yml",status:mode==="recovery_pending"?"in_progress":"completed",conclusion:mode==="recovery_pending"?null:mode==="recovery_failure"?"failure":"success"};
  response = [{workflow_runs:[{...run,id:999,path:".github/workflows/unrelated.yml"}]},{workflow_runs:[run,duplicate,...(mode.startsWith("recovery_")?[lab]:[])]}];
} else if (route === root+"/actions/runs/123/jobs?per_page=100") {
  response = {jobs:[{name:"NC operational Mongo and browser acceptance",status:"completed",conclusion:mode==="skipped_job"?"skipped":"success"}]};
} else if (route === root+"/actions/runs/125/jobs?per_page=100") {
  response = {jobs:[{name:"Disposable Docker recovery image and data lab",status:"completed",conclusion:mode==="recovery_skipped_job"?"skipped":"success"}]};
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
      ["owner_issha4", 0],
      ["owner_issha-1", 2],
      ["owner_ismd5", 2],
      ["owner_isbase64", 2],
      ["owner_issha2", 2],
      ["owner_isrsa", 2],
      ["owner_attacker", 2],
      ["newer_failure", 2],
      ["skipped_job", 2],
      ["recovery_pending", 2],
      ["recovery_failure", 2],
      ["recovery_skipped_job", 2],
      ["recovery_pass", 0],
      ["head_moved", 2],
      ["wrong_repository", 2],
      ["public_repository", 2],
      ["fork", 2]
    ]) {
      fs.writeFileSync(calls, "");
      const result = spawnSync(process.execPath, [path.resolve(__dirname, "../../scripts/ci-required-suites.cjs")], {
        env: {
          ...process.env,
          PATH: temporary + path.delimiter + process.env.PATH,
          REPO: "issha4/myapp",
          PR_NUMBER: "399",
          ADMISSION_FIXTURE_MODE: mode,
          ADMISSION_FIXTURE_CALLS: calls
        },
        encoding: "utf8"
      });
      assert.equal(result.status, expected, mode + ": " + result.stderr);
      assert.doesNotMatch(result.stderr, /Unexpected or noncanonical API route/);
      const requested = fs.readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
      assert.equal(requested[0], "repos/issha4/myapp", "repository identity request must not have a trailing slash");
      assert.ok(
        requested.every(route => !route.includes("/actions/workflows/")),
        "new PR workflows use the paginated run catalog"
      );
      if (["success", "owner_issha4", "recovery_pass"].includes(mode)) {
        assert.match(result.stdout, /PASS nc-operational-upgrades.yml 123/);
        assert.equal(requested.filter(route => route.includes("/actions/runs?")).length, 1);
      }
      if (mode === "recovery_pass") {
        assert.match(result.stdout, /PASS backup-rebuild-lab.yml 125/);
        assert.ok(requested.includes("repos/issha4/myapp/actions/runs/123/jobs?per_page=100"));
        assert.ok(requested.includes("repos/issha4/myapp/actions/runs/125/jobs?per_page=100"));
      }
      if (["recovery_pending", "recovery_failure"].includes(mode))
        assert.ok(
          requested.every(route => !route.includes("/jobs?")),
          "no job evidence is accepted while a run waits"
        );
      if (["success", "owner_issha4", "recovery_pending", "recovery_failure", "recovery_pass"].includes(mode))
        assert.equal(
          requested.filter(route => route === "repos/issha4/myapp/pulls/399").length,
          2,
          "final head fence must execute"
        );
    }
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});
