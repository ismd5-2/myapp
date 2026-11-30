"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.join(__dirname, "../..", file), "utf8");

test("hosted and isolated admission are mutually exclusive using a single workflow output", () => {
  const source = read(".github/workflows/ci.yml");
  assert.match(source, /admission_backend: \$\{\{ steps\.admission-route\.outputs\.backend \}\}/);
  assert.match(
    source,
    /if: github\.event_name == 'pull_request' && needs\.native-contract\.outputs\.admission_backend != 'isolated'/
  );
  const job = source.split("  feature-admission:\n")[1].split("\n  native-contract:")[0];
  assert.match(job, /needs: \[native-contract, fast\]/);
  assert.match(job, /needs\.native-contract\.outputs\.admission_backend == 'isolated'/);
  assert.match(job, /quangit-admission-isolated/);
  assert.match(job, /CI_STRICT_EVIDENCE: "true"/);
  assert.match(job, /CI_EXPECTED_HEAD: \$\{\{ github\.event\.pull_request\.head\.sha \}\}/);
  assert.match(job, /exit 1/);
  assert.doesNotMatch(job, /continue-on-error|actions: write|contents: write|pull-requests: write/);
  assert.match(source, /QUANGIT_ADMISSION_RUNNER_READY == 'true'/);
  assert.match(source, /github\.event\.pull_request\.user\.login == github\.repository_owner/);
  const merge = read(".github/workflows/auto-merge.yml");
  assert.match(merge, /\.status == "completed" and \.conclusion == "success"/);
  assert.match(read("scripts/code-editor-publish.php"), /if \(\(\$run\['conclusion'\] \?\? ''\) !== 'success'\)/);
});

test("all new runner routes reject the shared host and use separate role markers", () => {
  for (const [file, role] of [
    ["ci.yml", "admission"],
    ["ui-ci.yml", "ui"],
    ["full-ci.yml", "full-ci"]
  ]) {
    const source = read(".github/workflows/" + file);
    assert.match(source, /systemd-detect-virt/);
    assert.match(source, new RegExp("grep -qx " + role + " /etc/quangit-ci-isolated-runner"));
    assert.match(source, /test ! -w \/etc\/quangit-ci-isolated-runner/);
    assert.match(source, /test ! -e \/home\/quangit-ci/);
  }
});
test("invalid isolated Full CI request fails without starting hosted full regression services", () => {
  const source = read(".github/workflows/full-ci.yml");
  const reject = source.split("  reject-invalid-isolated:\n")[1].split("\n  full:")[0];
  assert.match(reject, /inputs\.runner == 'isolated-lab' && !\(/);
  assert.match(reject, /exit 1/);
  assert.doesNotMatch(reject, /services:|docker /);
  assert.match(source, /if: github\.event_name == 'workflow_dispatch' && \(inputs\.runner != 'isolated-lab' \|\| \(/);
  assert.match(source, /name: Full regression checks/);
});
test("Android Agent builds on PRs and runs tests on manual dispatch", () => {
  const source = read(".github/workflows/android-agent.yml");
  assert.match(source, /uses: gradle\/actions\/setup-gradle@v4/);
  assert.match(
    source,
    /cache-read-only: \$\{\{ github\.ref != 'refs\/heads\/main' \|\| github\.event_name != 'workflow_dispatch' \}\}/
  );
  assert.match(source, /transport:\n    if: github.event_name == 'workflow_dispatch'/);
  assert.match(
    source,
    /if: github.event_name == 'workflow_dispatch'\n        run: bash gradlew[^\n]+:app:testDebugUnitTest/
  );
  assert.match(source, /run: bash gradlew[^\n]+:app:assembleDebug :app:lintDebug/);
});

test("strict admission consumes exact run attempts and fails closed on truncated, renamed, cancelled or stale evidence", t => {
  const { spawnSync } = require("node:child_process");
  const os = require("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-strict-evidence-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fake = `#!${process.execPath}
const mode=process.env.FIXTURE, route=process.argv.at(-1), a="a".repeat(40), b="b".repeat(40), repo="issbase64/myapp", root="repos/"+repo;
const p={state:"open",draft:false,changed_files:mode==="file_truncated"?2:1,base:{ref:"main",sha:b},head:{sha:a,ref:"feature",repo:{full_name:repo}},user:{login:"issbase64"}};
const run={id:123,run_attempt:2,path:".github/workflows/operations-ci.yml",event:"pull_request",head_sha:a,head_branch:"feature",status:"completed",conclusion:"success"};
const job={run_id:123,run_attempt:mode==="stale_attempt"?1:2,name:"NC operational Mongo and browser acceptance",status:"completed",conclusion:"success"};
let data;
if(route===root) data={id:1414460988,private:true,full_name:repo};
else if(route===root+"/pulls/7") data=p;
else if(route===root+"/pulls/7/files?per_page=100") data=[[{filename:"docs/Renamed.md",previous_filename:".github/workflows/nc-operational-upgrades.yml"}]];
else if(route===root+"/actions/runs?event=pull_request&head_sha="+a+"&per_page=100"){
  const rows=mode==="cancelled"?[run,{...run,id:124,conclusion:"cancelled"}]:[run];
  data=[{total_count:mode==="run_truncated"?3:rows.length,workflow_runs:rows}];
}
else if(route===root+"/actions/runs/123/attempts/2/jobs?per_page=100"){
  const jobs=mode==="duplicate"?[job,job]:[job];
  data={total_count:mode==="job_truncated"?3:jobs.length,jobs};
}
else { console.error("Unexpected route "+route);process.exit(1); }
console.log(JSON.stringify(data));
`;
  fs.writeFileSync(path.join(dir, "gh"), fake, { mode: 0o700 });
  for (const [mode, status] of [
    ["success", 0],
    ["file_truncated", 2],
    ["run_truncated", 2],
    ["job_truncated", 2],
    ["stale_attempt", 2],
    ["cancelled", 2],
    ["duplicate", 2]
  ]) {
    const r = spawnSync(process.execPath, [path.join(__dirname, "../../scripts/ci-required-suites.cjs")], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: dir + path.delimiter + process.env.PATH,
        FIXTURE: mode,
        REPO: "issbase64/myapp",
        PR_NUMBER: "7",
        CI_EXPECTED_HEAD: "a".repeat(40),
        CI_STRICT_EVIDENCE: "true"
      }
    });
    assert.equal(r.status, status, mode + ": " + r.stderr);
    if (mode === "success") assert.match(r.stdout, /PASS operations-ci.yml 123/);
    assert.doesNotMatch(r.stderr, /Unexpected route/);
  }
});
