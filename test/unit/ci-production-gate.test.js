"use strict";
require("../helpers/repository-env");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const script = path.join(root, "scripts/ci-production-gate.sh");
const fakeGh = [
  "#!/usr/bin/env node",
  'const call = process.argv[3] || "";',
  "const sha = process.env.MOCK_MAIN_SHA;",
  "const head = process.env.MOCK_PR_SHA;",
  'const repo = process.env.MOCK_CANONICAL_REPO || "sample-lab/widget";',
  'const mode = process.env.MOCK_LAB_MODE || "postmerge";',
  'const failCI = process.env.MOCK_FAIL_CI === "true";',
  'const bot=process.env.MOCK_EDITOR==="true", branch="editor/"+"d".repeat(24);',
  'const editorPR={number:7,merged:true,state:"closed",merged_at:"2026-11-06",merge_commit_sha:sha,user:{id:Number(process.env.MOCK_EDITOR_ID||540993),login:process.env.MOCK_EDITOR_LOGIN||"ismd5-production-updates[bot]",type:"Bot"},merged_by:{id:Number(process.env.MOCK_EDITOR_MERGER||process.env.MOCK_EDITOR_ID||540993),type:"Bot"},head:{repo:{id:78102345,private:process.env.MOCK_PUBLIC!=="true",full_name:repo},sha:head,ref:branch},base:{repo:{id:78102345,private:process.env.MOCK_PUBLIC!=="true",full_name:repo},sha:"a".repeat(40),ref:"main"},labels:[]};',
  'const failLab = process.env.MOCK_FAIL_LAB === "true";',
  'const print = value => process.stdout.write(typeof value === "string" ? value + "\\n" : JSON.stringify(value) + "\\n");',
  'const steps = ["Verify isolated lab runner identity", "Install locked dependencies without lifecycle scripts", "Verify exact PR head and normalize tracked file modes", "Unit and static checks", "Verify dedicated disposable MongoDB replica set", "Database-transfer unit and MongoDB integration", "Database-transfer real Chromium regression"].map(name=>({name,conclusion:"success"}));',
  'const mainLab={id:44,run_attempt:2,event:"workflow_dispatch",head_sha:mode==="postmerge-wrong-sha"?"f".repeat(40):sha,display_title:"Lab CI "+sha,head_branch:"main",actor:{login:process.env.MOCK_LAB_ACTOR || "github-actions[bot]",id:Number(process.env.MOCK_LAB_ACTOR_ID || 41898282)},status:mode==="postmerge-pending"||mode==="postmerge-disappears"?"in_progress":"completed",conclusion:mode==="postmerge-pending"||mode==="postmerge-disappears"?null:mode==="postmerge-cancelled"?"cancelled":mode==="postmerge-skipped"?"skipped":(mode==="postmerge-fail"||failLab)?"failure":"success"};',
  'if (call.includes("/collaborators/")) print({permission:process.env.MOCK_WRITE_PERMISSION || "read",user:{id:Number(process.env.MOCK_PR_AUTHOR_ID)}});',
  'else if (call.split("/").length === 3) print({id:Number(process.env.MOCK_REPO_ID || 78102345),private:process.env.MOCK_PUBLIC!=="true",visibility:process.env.MOCK_PUBLIC==="true"?"public":"private",full_name:repo,default_branch:process.env.MOCK_DEFAULT_BRANCH || "main",fork:process.env.MOCK_REPO_FORK==="true",archived:false,owner:{id:process.env.MOCK_OWNER_ID_MISSING==="true"?undefined:JSON.parse(process.env.MOCK_OWNER_ID || "540990"),login:process.env.MOCK_OWNER_LOGIN || repo.split("/")[0],type:"User"}});',
  'else if (call.endsWith("/branches/main")) {const fs=require("node:fs"),file=process.env.MOCK_COUNTER_FILE;const count=fs.existsSync(file)?Number(fs.readFileSync(file,"utf8")):0;fs.writeFileSync(file,String(count+1));print(process.env.MOCK_MAIN_ADVANCE_ON_RECHECK==="true"&&count>0?"f".repeat(40):sha);}',
  'else if (call.includes("/actions/workflows/ci.yml/runs")) print({workflow_runs:[{id:42,head_sha:sha,head_branch:"main",event:"push",status:"completed",conclusion:failCI?"failure":"success"},...(process.env.MOCK_NEW_CANCELLED==="true"?[{id:45,head_sha:sha,head_branch:"main",event:"workflow_dispatch",status:"completed",conclusion:"cancelled"}]:[])]});',
  'else if (call.includes("/actions/runs/42/jobs") && process.env.MOCK_ROUTING) print({jobs:[{name:"Fast checks",status:"completed",conclusion:"success"},{name:"CI scope and admission routing",status:"completed",conclusion:"success",steps:[{name:"Determine conservative PR contract scope",conclusion:"success"},{name:"Select exact-head admission backend",conclusion:process.env.MOCK_ROUTING}]}]});',
  'else if (call.includes("/actions/runs/42/jobs")) print({jobs:[{name:"Fast checks",status:"completed",conclusion:"success"},{name:"Native contract tests",status:"completed",conclusion:"success",steps:[{name:"Run native Kotlin contract and TLS tests",conclusion:process.env.MOCK_SKIP_NATIVE==="true"?"skipped":"success"}]}]});',
  'else if (bot && call.endsWith("/pulls/7")) print(editorPR);',
  'else if (bot && call.includes("/actions/runs?event=pull_request")) print({total_count:1,workflow_runs:[{id:50,run_attempt:2,path:".github/workflows/ci.yml",head_sha:head,head_branch:branch,event:"pull_request",status:"completed",conclusion:"success"}]});',
  'else if (bot && call.includes("/actions/runs/50/attempts/2/jobs")) print({total_count:2,jobs:[{id:51,run_id:50,run_attempt:2,name:"Fast checks",status:"completed",conclusion:"success",steps:["Run targeted PR checks","Verify checked-in Test Registry","Verify required exact-head feature suites"].map(name=>({name,conclusion:process.env.MOCK_EDITOR_SKIP==="true"?"skipped":"success"}))},{id:52,run_id:50,run_attempt:2,name:"Native contract tests",status:"completed",conclusion:"success"}]});',
  'else if (call.includes("/pulls?")) {',
  "  const baseRepo={id:Number(process.env.MOCK_PR_BASE_REPO_ID || 78102345),full_name:repo};",
  "  const headRepo={id:Number(process.env.MOCK_PR_HEAD_REPO_ID || 78102345),full_name:process.env.MOCK_HISTORY_REPO || repo};",
  '  const user={login:process.env.MOCK_PR_OWNER || repo.split("/")[0],id:Number(process.env.MOCK_PR_AUTHOR_ID || 540990),type:"User"};',
  '  const item={number:7,merged_at:"2026-11-06",merge_commit_sha:process.env.MOCK_PR_MERGE_SHA || sha,base:{ref:"main",repo:baseRepo},user,head:{repo:headRepo,sha:head,ref:"feat/test"}};',
  '  if(bot) print([editorPR]); else if (call.includes("/commits/")) print(process.env.MOCK_EMPTY_ASSOCIATION==="true"?[]:process.env.MOCK_AMBIGUOUS_ASSOCIATION==="true"?[item,item]:[item]);',
  '  else if (process.env.MOCK_FALLBACK_NONE==="true") print([]);',
  '  else print(process.env.MOCK_FALLBACK_DUPLICATE==="true"?[item,item]:[item]);',
  "}",
  'else if (call.includes("/actions/workflows/quangpro-lab-ci.yml/runs")) {',
  '  if (call.includes("event=pull_request")) print({workflow_runs:mode==="premerge"?[{id:43,event:"pull_request",display_title:"Lab CI "+head,head_branch:"feat/test",status:"completed",conclusion:failLab?"failure":"success"}]:[]});',
  '  else if (call.includes("event=workflow_dispatch")) {const fs=require("node:fs"),file=process.env.MOCK_LAB_COUNTER_FILE;const count=fs.existsSync(file)?Number(fs.readFileSync(file,"utf8")):0;fs.writeFileSync(file,String(count+1));if(process.env.MOCK_MAIN_RECHECK_ERROR==="true"&&count>0)process.exit(9);const appearing=process.env.MOCK_MAIN_APPEARS;const appeared=appearing&&count>0&&(appearing!=="transient"||count===1);const active=appearing==="pending"||appearing==="transient";print({workflow_runs:appeared?[{...mainLab,status:active?"in_progress":"completed",conclusion:active?null:appearing}]:mode.startsWith("postmerge")&&!(mode==="postmerge-disappears"&&count>0)?[(process.env.MOCK_MAIN_NEWER_RUN==="true"&&count>0)?{...mainLab,id:45,conclusion:"failure"}:mainLab]:[]});}',
  "  else process.exit(9);",
  "}",
  'else if (call.includes("/actions/runs/44/attempts/2/jobs")) print({total_count:Number(process.env.MOCK_MAIN_JOBS_TOTAL||1),jobs:[{run_id:Number(process.env.MOCK_MAIN_JOB_RUN_ID||44),run_attempt:Number(process.env.MOCK_MAIN_JOB_ATTEMPT||2),name:"Quangpro system validation",runner_id:100,labels:[process.env.MOCK_MAIN_RUNNER || "ubuntu-24.04"],status:"completed",conclusion:"success",steps}]});',
  'else if (call.endsWith("/actions/runs/44")) print({...mainLab,...(process.env.MOCK_MAIN_RUN_RACE?JSON.parse(process.env.MOCK_MAIN_RUN_RACE):{})});',
  'else { process.stderr.write("Unexpected mock API: "+call+"\\n"); process.exit(9); }',
  ""
].join("\n");

function git(dir, args) {
  const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function fixture(t, changedFile) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ismd5-production-gate-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.name", "ISMD5 CI"]);
  git(dir, ["config", "user.email", "ci@example.invalid"]);
  fs.writeFileSync(path.join(dir, "README.md"), "baseline\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-qm", "baseline"]);
  const target = path.join(dir, changedFile);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, "change\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-qm", "change"]);
  const sha = git(dir, ["rev-parse", "HEAD"]);
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "gh"), fakeGh, { mode: 0o755 });
  const scripts = path.join(dir, "scripts");
  fs.mkdirSync(scripts);
  fs.copyFileSync(script, path.join(scripts, "ci-production-gate.sh"));
  fs.copyFileSync(path.join(root, "scripts/ci-repository.cjs"), path.join(scripts, "ci-repository.cjs"));
  fs.copyFileSync(path.join(root, "scripts/ci-editor-policy.cjs"), path.join(scripts, "ci-editor-policy.cjs"));
  // The resolver's API/provenance checks have their own behavioral suite.
  // These shell tests exercise its decision at the production admission boundary.
  fs.writeFileSync(
    path.join(scripts, "ci-pr-lab-evidence.cjs"),
    'const fs=require("node:fs");const file=process.env.MOCK_HELPER_COUNTER_FILE;const count=fs.existsSync(file)?Number(fs.readFileSync(file,"utf8")):0;fs.writeFileSync(file,String(count+1));\n' +
      'if(process.env.MOCK_PR_LAB_ERROR || (process.env.MOCK_PR_LAB_ERROR_AFTER_WAIT && Number(fs.readFileSync(process.env.MOCK_LAB_COUNTER_FILE,"utf8"))>1)) process.exit(42);\n' +
      'process.stdout.write(process.env.MOCK_PR_LAB_EVIDENCE || JSON.stringify({reusable:false,reason:"no_pr_lab"}));\n'
  );
  const output = path.join(dir, "output");
  const counter = path.join(dir, "api-counter");
  const labCounter = path.join(dir, "lab-counter");
  const helperCounter = path.join(dir, "helper-counter");
  return {
    sha,
    tree: git(dir, ["rev-parse", "HEAD^{tree}"]),
    run(overrides = {}) {
      fs.writeFileSync(output, "");
      fs.writeFileSync(counter, "0");
      fs.writeFileSync(labCounter, "0");
      fs.writeFileSync(helperCounter, "0");
      const env = {
        ...process.env,
        PATH: bin + path.delimiter + process.env.PATH,
        GH_TOKEN: "test-only-no-network",
        ISMD5_EDITOR_APP_IDENTITY: JSON.stringify({
          repositoryId: 78102345,
          appId: "123",
          botId: 540993,
          botLogin: "ismd5-production-updates[bot]",
          revision: 1
        }),
        // A manual release runs these tests too. Only explicit dispatch cases supply an actor.
        GITHUB_EVENT_NAME: "push",
        GITHUB_ACTOR: "",
        GITHUB_ACTOR_ID: "",
        GITHUB_REPOSITORY: "sample-lab/widget",
        GITHUB_REPOSITORY_ID: "78102345",
        GITHUB_OUTPUT: output,
        TARGET_SHA: sha,
        MOCK_MAIN_SHA: sha,
        MOCK_PR_SHA: "b".repeat(40),
        MOCK_COUNTER_FILE: counter,
        MOCK_LAB_COUNTER_FILE: labCounter,
        MOCK_HELPER_COUNTER_FILE: helperCounter,
        CI_POLL_ATTEMPTS: "1",
        CI_POLL_INTERVAL_SEC: "0",
        LAB_POLL_ATTEMPTS: "1",
        LAB_POLL_INTERVAL_SEC: "0",
        ...overrides
      };
      const result = spawnSync("bash", ["scripts/ci-production-gate.sh"], {
        cwd: dir,
        env,
        encoding: "utf8",
        timeout: 12000
      });
      return {
        ...result,
        output: fs.readFileSync(output, "utf8"),
        helperCalls: Number(fs.readFileSync(helperCounter, "utf8"))
      };
    }
  };
}

test("release gate always verifies evidence; VPS1 decides cumulative app scope", t => {
  const f = fixture(t, ".github/workflows/example.yml");
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.output, /deploy=true/);
  assert.match(result.stdout, /passed full post-merge system Lab/);
  const deploy = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  const controller = fs.readFileSync(path.join(root, "scripts/ci/aws-source-release.py"), "utf8");
  assert.match(deploy, /no_app_changes\)/);
  assert.match(deploy, /ISMD5_PRODUCTION_RUN_ID-\$ISMD5_PRODUCTION_RUN_ATTEMPT/);
  assert.match(controller, /self\.old, self\.sha, str\(repository_id\(\)\)/);
  assert.match(controller, /release_scope_runtime_not_verified/);
});

test("workflow dispatch permits only the dynamically bound App or authorized human", t => {
  const f = fixture(t, "app.js");
  const dispatch = { GITHUB_EVENT_NAME: "workflow_dispatch" };
  const app = {
    ...dispatch,
    GITHUB_ACTOR: "migration-release[bot]",
    GITHUB_ACTOR_ID: "987654321",
    ISMD5_EDITOR_APP_IDENTITY: JSON.stringify({
      repositoryId: 78102345,
      appId: "999888",
      botId: 987654321,
      botLogin: "migration-release[bot]",
      revision: 9
    })
  };
  const good = f.run(app);
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.output, /deploy=true/);
  assert.match(good.stdout, /verified repository GitHub App/);
  for (const overrides of [
    { GITHUB_ACTOR: "unrelated[bot]" },
    { GITHUB_ACTOR_ID: "987654322" },
    { GITHUB_ACTOR_ID: "" },
    { ISMD5_EDITOR_APP_IDENTITY: "" },
    { ISMD5_EDITOR_APP_IDENTITY: "{invalid" },
    { ISMD5_EDITOR_APP_IDENTITY: app.ISMD5_EDITOR_APP_IDENTITY.replace("78102345", "78102346") },
    { ISMD5_EDITOR_APP_IDENTITY: app.ISMD5_EDITOR_APP_IDENTITY.replace("999888", "invalid") }
  ]) {
    const denied = f.run({ ...app, ...overrides, QUANGIT_EDITOR_APP_IDENTITY: "" });
    assert.notEqual(denied.status, 0, JSON.stringify(overrides));
    assert.doesNotMatch(denied.output, /deploy=true/);
    assert.match(denied.stderr, /Release dispatch denied:/);
  }
  const fallback = f.run({
    ...app,
    ISMD5_EDITOR_APP_IDENTITY: "",
    QUANGIT_EDITOR_APP_IDENTITY: app.ISMD5_EDITOR_APP_IDENTITY
  });
  assert.equal(fallback.status, 0, fallback.stderr);
  const appFailedCI = f.run({ ...app, MOCK_FAIL_CI: "true" });
  assert.notEqual(appFailedCI.status, 0);
  assert.doesNotMatch(appFailedCI.output, /deploy=true/);

  const human = { ...dispatch, GITHUB_ACTOR: "sample-lab", GITHUB_ACTOR_ID: "540990", MOCK_PR_AUTHOR_ID: "540990" };
  assert.equal(f.run({ ...human, MOCK_WRITE_PERMISSION: "write" }).status, 0);
  const readOnly = f.run({ ...human, MOCK_WRITE_PERMISSION: "read" });
  assert.notEqual(readOnly.status, 0);
  assert.match(readOnly.stderr, /collaborator_write_permission_required/);
  const auto = f.run({ ...dispatch, GITHUB_ACTOR: "github-actions[bot]", GITHUB_ACTOR_ID: "41898282" });
  assert.equal(auto.status, 0, auto.stderr);
});

test("deployment workflow budgets leave room for all bounded Fleet hooks and recovery", () => {
  const deploy = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  assert.equal([...deploy.matchAll(/timeout-minutes: 250/g)].length, 2);
  assert.match(deploy, /command_timeout: 240m/);
  assert.match(deploy, /Docker filesystem available KiB/);
  assert.match(deploy, /free_kb" -ge 4194304/);
  assert.match(deploy, /main_protection_unverified/);
  assert.match(deploy, /public_environment_branch_unverified/);
});

test("current main CI plus eligible post-merge lab passes, missing proofs block", t => {
  const f = fixture(t, "app.js");
  const good = f.run();
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.output, /deploy=true/);
  assert.match(good.output, new RegExp("sha=" + f.sha));

  // Former release owners and the verified current owner are matched by ID.
  // Logins alone never prove that a PR author is an approved identity.
  for (const overrides of [
    { MOCK_PR_AUTHOR_ID: "540991", MOCK_PR_OWNER: "renamed-first-owner", MOCK_WRITE_PERMISSION: "write" },
    { MOCK_PR_AUTHOR_ID: "540992", MOCK_PR_OWNER: "renamed-previous-owner", MOCK_WRITE_PERMISSION: "admin" },
    { MOCK_PR_AUTHOR_ID: "540990", MOCK_PR_OWNER: "renamed-current-owner" },
    { MOCK_OWNER_ID: "987654321", MOCK_PR_AUTHOR_ID: "987654321", MOCK_PR_OWNER: "new-owner" }
  ]) {
    const allowed = f.run(overrides);
    assert.equal(allowed.status, 0, JSON.stringify(overrides) + allowed.stderr);
    assert.match(allowed.output, /deploy=true/);
  }
  for (const author of ["98000006", "98000009", "98000011", "0"]) {
    const denied = f.run({ MOCK_PR_AUTHOR_ID: author, MOCK_PR_OWNER: "sample-lab" });
    assert.notEqual(denied.status, 0, author);
    assert.doesNotMatch(denied.output, /deploy=true/);
  }
  for (const overrides of [
    { MOCK_OWNER_ID_MISSING: "true" },
    { MOCK_OWNER_ID: "null" },
    { MOCK_OWNER_ID: "0" },
    { MOCK_OWNER_ID: "-1" },
    { MOCK_OWNER_ID: "1.5" },
    { MOCK_OWNER_ID: '"540990"' }
  ]) {
    const denied = f.run(overrides);
    assert.notEqual(denied.status, 0, JSON.stringify(overrides));
    assert.match(denied.stderr, /Repository owner ID missing or invalid/);
    assert.doesNotMatch(denied.output, /deploy=true/);
  }
  assert.notEqual(f.run({ GITHUB_REPOSITORY_ID: "" }).status, 0);
  const formerSlug = f.run({ GITHUB_REPOSITORY: "former-dev/widget" });
  assert.notEqual(formerSlug.status, 0);
  assert.match(formerSlug.stderr, /Canonical release repository identity rejected/);
  assert.doesNotMatch(formerSlug.output, /deploy=true/);

  const badCI = f.run({ MOCK_FAIL_CI: "true" });
  assert.notEqual(badCI.status, 0);
  assert.doesNotMatch(badCI.output, /deploy=true/);

  const badLab = f.run({ MOCK_FAIL_LAB: "true" });
  assert.notEqual(badLab.status, 0);
  assert.doesNotMatch(badLab.output, /deploy=true/);

  const stale = f.run({ MOCK_MAIN_SHA: "f".repeat(40) });
  assert.notEqual(stale.status, 0);
  assert.doesNotMatch(stale.output, /deploy=true/);
});

test("commit association lag recovers only one exact authorized merged PR", t => {
  const f = fixture(t, "app.js");
  const recovered = f.run({ MOCK_EMPTY_ASSOCIATION: "true" });
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.match(recovered.stdout, /association index empty/);
  assert.match(recovered.output, /deploy=true/);

  for (const overrides of [
    { MOCK_FALLBACK_NONE: "true" },
    { MOCK_FALLBACK_DUPLICATE: "true" },
    { MOCK_PR_MERGE_SHA: "e".repeat(40) },
    { MOCK_PR_AUTHOR_ID: "999999" }
  ]) {
    const denied = f.run({ MOCK_EMPTY_ASSOCIATION: "true", ...overrides });
    assert.notEqual(denied.status, 0, JSON.stringify(overrides));
    assert.match(denied.stderr, /(?:no approved PR provenance|Ambiguous approved PR provenance)/);
    assert.doesNotMatch(denied.output, /deploy=true/);
  }
});

test("a merged PR from the previous owner survives a repo transfer with the same ID", t => {
  const f = fixture(t, "app.js");
  const transfer = {
    GITHUB_REPOSITORY: "old-user/widget",
    MOCK_CANONICAL_REPO: "old-user/widget",
    MOCK_OWNER_ID: "540992",
    MOCK_HISTORY_REPO: "previous-user/widget",
    MOCK_WRITE_PERMISSION: "write",
    MOCK_PR_OWNER: "previous-user",
    MOCK_PR_AUTHOR_ID: "540991"
  };
  for (const fallback of ["false", "true"]) {
    const result = f.run({ ...transfer, MOCK_EMPTY_ASSOCIATION: fallback });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /deploy=true/);
  }
  for (const overrides of [
    { MOCK_PR_AUTHOR_ID: "540994", MOCK_WRITE_PERMISSION: "read" },
    { MOCK_PR_BASE_REPO_ID: "78102346" },
    { MOCK_PR_HEAD_REPO_ID: "78102346" },
    { MOCK_AMBIGUOUS_ASSOCIATION: "true" }
  ]) {
    const result = f.run({ ...transfer, ...overrides });
    assert.notEqual(result.status, 0, JSON.stringify(overrides));
    assert.doesNotMatch(result.output, /deploy=true/);
  }
});

test("repository transfer after a merged release does not block that release", t => {
  // Reproduces the #467 incident: the PR was merged by the previous owner
  // while it still owned the repository, and the repository was transferred
  // to a new owner afterwards. Login-based matching rejected that release;
  // stable user IDs must accept it and keep unknown actors out.
  const f = fixture(t, "app.js");
  const transferred = {
    GITHUB_REPOSITORY: "new-owner/widget",
    MOCK_CANONICAL_REPO: "new-owner/widget",
    MOCK_OWNER_ID: "987654321",
    MOCK_OWNER_LOGIN: "new-owner",
    MOCK_PR_AUTHOR_ID: "540992",
    MOCK_WRITE_PERMISSION: "write",
    MOCK_PR_OWNER: "previous-owner"
  };
  for (const fallback of ["false", "true"]) {
    const result = f.run({ ...transferred, MOCK_EMPTY_ASSOCIATION: fallback });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /deploy=true/);
  }

  // A dispatch by the current owner is valid by ID; historical author IDs do
  // not expand who may dispatch the post-merge lab.
  const ownerLab = f.run({ ...transferred, MOCK_LAB_ACTOR: "renamed-owner", MOCK_LAB_ACTOR_ID: "987654321" });
  assert.equal(ownerLab.status, 0, ownerLab.stderr);
  assert.match(ownerLab.output, /deploy=true/);
  for (const overrides of [
    { MOCK_PR_AUTHOR_ID: "999999", MOCK_PR_OWNER: "new-owner", MOCK_WRITE_PERMISSION: "read" },
    { MOCK_LAB_ACTOR: "new-owner", MOCK_LAB_ACTOR_ID: "999999" },
    { MOCK_LAB_ACTOR: "previous-owner", MOCK_LAB_ACTOR_ID: "540992" }
  ]) {
    const denied = f.run({ ...transferred, ...overrides });
    assert.notEqual(denied.status, 0, JSON.stringify(overrides));
    assert.doesNotMatch(denied.output, /deploy=true/);
  }
});

test("legacy merged PR passes only full GitHub-hosted Lab tests on exact main SHA", t => {
  const f = fixture(t, "app.js");
  const good = f.run({ MOCK_LAB_MODE: "postmerge" });
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.output, /deploy=true/);
  assert.match(good.stdout, /passed full post-merge system Lab/);
  const wrongRunner = f.run({ MOCK_MAIN_RUNNER: "quangpro-ci" });
  assert.notEqual(wrongRunner.status, 0);
  assert.doesNotMatch(wrongRunner.output, /deploy=true/);
  for (const mode of ["postmerge-fail", "postmerge-wrong-sha", "missing", "premerge"]) {
    const blocked = f.run({ MOCK_LAB_MODE: mode });
    assert.notEqual(blocked.status, 0, mode);
    assert.doesNotMatch(blocked.output, /deploy=true/, mode);
  }
});

function reusableEvidence(fixture, changes = {}) {
  return JSON.stringify({
    reusable: true,
    reason: "identical_tree",
    prNumber: 7,
    prHead: "b".repeat(40),
    tree: fixture.tree,
    runId: 43,
    runAttempt: 2,
    ...changes
  });
}

test("verified full PR lab authorizes the identical main tree without a duplicate main lab", t => {
  const f = fixture(t, "services/example.js");
  const result = f.run({ MOCK_LAB_MODE: "missing", MOCK_PR_LAB_EVIDENCE: reusableEvidence(f) });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Reused full PR lab run 43 attempt 2/);
  assert.match(result.output, /lab_evidence_source=pull_request/);
  assert.match(result.output, /lab_run_id=43\nlab_run_attempt=2/);
  assert.match(result.output, new RegExp("tested_sha=" + "b".repeat(40)));
  assert.match(result.output, new RegExp("tested_tree=" + f.tree));
  assert.match(result.output, new RegExp("deploy=true\\nsha=" + f.sha));
  assert.doesNotMatch(result.stdout, /passed full post-merge system Lab/);
});

test("reused PR lab cannot bypass main CI, merged provenance or current-main checks", t => {
  const f = fixture(t, "services/example.js");
  for (const patch of [
    { MOCK_FAIL_CI: "true" },
    { MOCK_PR_MERGE_SHA: "e".repeat(40) },
    { MOCK_PR_AUTHOR_ID: "999999" },
    { MOCK_MAIN_SHA: "f".repeat(40) },
    { MOCK_MAIN_ADVANCE_ON_RECHECK: "true" }
  ]) {
    const denied = f.run({ MOCK_LAB_MODE: "missing", MOCK_PR_LAB_EVIDENCE: reusableEvidence(f), ...patch });
    assert.notEqual(denied.status, 0, JSON.stringify(patch));
    assert.doesNotMatch(denied.output, /deploy=true/);
  }
});

test("PR proof must match the independently approved PR and actual checkout tree", t => {
  const f = fixture(t, "services/example.js");
  for (const patch of [
    { prNumber: 8 },
    { prHead: "e".repeat(40) },
    { tree: "e".repeat(40) },
    { runId: 0 },
    { runAttempt: "2" },
    { runAttempt: 1.5 },
    { tree: null }
  ]) {
    const denied = f.run({ MOCK_LAB_MODE: "missing", MOCK_PR_LAB_EVIDENCE: reusableEvidence(f, patch) });
    assert.notEqual(denied.status, 0, JSON.stringify(patch));
    assert.doesNotMatch(denied.output, /deploy=true/);
  }
  for (const evidence of ["{", "null", '"true"', '{"reusable":"true"}']) {
    const denied = f.run({ MOCK_LAB_MODE: "missing", MOCK_PR_LAB_EVIDENCE: evidence });
    assert.notEqual(denied.status, 0, evidence);
    assert.doesNotMatch(denied.output, /deploy=true/);
  }
  const unavailable = f.run({ MOCK_LAB_MODE: "missing", MOCK_PR_LAB_ERROR: "true" });
  assert.notEqual(unavailable.status, 0);
  assert.doesNotMatch(unavailable.output, /deploy=true/);
});

test("an explicit main lab result takes precedence over reusable PR proof", t => {
  const f = fixture(t, "services/example.js");
  const good = f.run({ MOCK_PR_LAB_EVIDENCE: reusableEvidence(f) });
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.output, /lab_evidence_source=main\nlab_run_id=44\nlab_run_attempt=2/);
  assert.match(good.output, new RegExp("tested_sha=" + f.sha));
  assert.equal(good.helperCalls, 0);
  const noPrApi = f.run({ MOCK_PR_LAB_ERROR: "true" });
  assert.equal(noPrApi.status, 0, noPrApi.stderr);
  assert.equal(noPrApi.helperCalls, 0, "valid main proof must not depend on a PR API lookup");
  for (const mode of ["postmerge-fail", "postmerge-cancelled", "postmerge-skipped", "postmerge-pending"]) {
    const denied = f.run({ MOCK_LAB_MODE: mode, MOCK_PR_LAB_EVIDENCE: reusableEvidence(f) });
    assert.notEqual(denied.status, 0, mode);
    assert.doesNotMatch(denied.output, /deploy=true/);
    assert.doesNotMatch(denied.output, /lab_evidence_source=pull_request/);
    assert.equal(denied.helperCalls, 0);
  }
});

test("main lab proof is bound to one complete run attempt and rejected if that run changes", t => {
  const f = fixture(t, "services/example.js");
  for (const patch of [
    { MOCK_MAIN_JOB_RUN_ID: "99" },
    { MOCK_MAIN_JOB_ATTEMPT: "1" },
    { MOCK_MAIN_JOBS_TOTAL: "2" },
    { MOCK_MAIN_NEWER_RUN: "true" },
    { MOCK_MAIN_RUN_RACE: JSON.stringify({ run_attempt: 3 }) },
    { MOCK_MAIN_RUN_RACE: JSON.stringify({ status: "in_progress", conclusion: null }) },
    { MOCK_MAIN_RUN_RACE: JSON.stringify({ conclusion: "failure" }) },
    { MOCK_MAIN_RUN_RACE: JSON.stringify({ head_sha: "e".repeat(40) }) }
  ]) {
    const denied = f.run({ MOCK_PR_LAB_EVIDENCE: reusableEvidence(f), ...patch });
    assert.notEqual(denied.status, 0, JSON.stringify(patch));
    assert.doesNotMatch(denied.output, /deploy=true/);
    assert.equal(denied.helperCalls, 0, "a main attempt mismatch cannot fall back to PR proof");
  }
});

test("PR evidence is freshly evaluated after main proof disappears, and false decisions are cached", t => {
  const f = fixture(t, "services/example.js");
  const changedAfterWait = f.run({
    MOCK_LAB_MODE: "postmerge-disappears",
    MOCK_PR_LAB_EVIDENCE: reusableEvidence(f),
    MOCK_PR_LAB_ERROR_AFTER_WAIT: "true",
    LAB_POLL_ATTEMPTS: "2"
  });
  assert.notEqual(changedAfterWait.status, 0);
  assert.doesNotMatch(changedAfterWait.output, /deploy=true/);
  assert.equal(changedAfterWait.helperCalls, 1);
  const unavailable = f.run({ MOCK_LAB_MODE: "missing", LAB_POLL_ATTEMPTS: "3" });
  assert.notEqual(unavailable.status, 0);
  assert.match(unavailable.stderr, /Timed out awaiting/);
  assert.equal(unavailable.helperCalls, 1, "do not repeat a failed eligibility lookup during fallback polling");
});

test("main Lab appearing during PR verification takes precedence and invalidates cached PR proof", t => {
  const f = fixture(t, "services/example.js");
  const settings = {
    MOCK_LAB_MODE: "missing",
    MOCK_PR_LAB_EVIDENCE: reusableEvidence(f),
    LAB_POLL_ATTEMPTS: "2"
  };
  for (const state of ["failure", "pending"]) {
    const denied = f.run({ ...settings, MOCK_MAIN_APPEARS: state });
    assert.notEqual(denied.status, 0, state);
    assert.doesNotMatch(denied.output, /deploy=true|lab_evidence_source=pull_request/);
    assert.equal(denied.helperCalls, 1);
  }
  const readError = f.run({ ...settings, MOCK_MAIN_RECHECK_ERROR: "true" });
  assert.notEqual(readError.status, 0);
  assert.doesNotMatch(readError.output, /deploy=true|lab_evidence_source=pull_request/);
  const mainPassed = f.run({ ...settings, MOCK_MAIN_APPEARS: "success" });
  assert.equal(mainPassed.status, 0, mainPassed.stderr);
  assert.match(mainPassed.output, /lab_evidence_source=main/);
  assert.doesNotMatch(mainPassed.output, /lab_evidence_source=pull_request/);
  assert.equal(mainPassed.helperCalls, 1);
  const disappeared = f.run({ ...settings, MOCK_MAIN_APPEARS: "transient" });
  assert.equal(disappeared.status, 0, disappeared.stderr);
  assert.match(disappeared.output, /lab_evidence_source=pull_request/);
  assert.equal(disappeared.helperCalls, 2, "PR proof must be freshly resolved if the intervening main run disappears");
});

test("transferred repository admission rejects wrong IDs and stale owner context", t => {
  const f = fixture(t, "app.js");
  for (const override of [
    { MOCK_REPO_ID: "78102346" },
    { MOCK_PUBLIC: "true", MOCK_OWNER_LOGIN: "other" },
    { GITHUB_REPOSITORY: "previous-team/widget" },
    { GITHUB_REPOSITORY: "past-team/widget" }
  ]) {
    const result = f.run(override);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.output, /deploy=true/);
  }
});

test("only the approved public repository and owner-authored exact main may reach AWS", t => {
  const f = fixture(t, "app.js");
  const publicSource = {
    GITHUB_REPOSITORY: "sample-team/widget",
    MOCK_CANONICAL_REPO: "sample-team/widget",
    MOCK_OWNER_ID: "540987",
    MOCK_PR_AUTHOR_ID: "540987",
    MOCK_PUBLIC: "true"
  };
  const good = f.run(publicSource);
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.output, /deploy=true\nsha=[a-f0-9]{40}\npublic_source=true/);
  for (const invalid of [
    { MOCK_REPO_ID: "78102346" },
    { MOCK_OWNER_ID: "540988" },
    { MOCK_OWNER_LOGIN: "another-owner" },
    { MOCK_REPO_FORK: "true" },
    { MOCK_DEFAULT_BRANCH: "other" },
    { MOCK_PR_AUTHOR_ID: "540992" },
    { MOCK_HISTORY_REPO: "another-owner/widget" },
    { MOCK_MAIN_SHA: "f".repeat(40) },
    { MOCK_FAIL_CI: "true" },
    { MOCK_LAB_MODE: "postmerge-fail" }
  ]) {
    const denied = f.run({ ...publicSource, ...invalid });
    assert.notEqual(denied.status, 0, JSON.stringify(invalid));
    assert.doesNotMatch(denied.output, /deploy=true|public_source=true/);
  }
});

test("the AWS PHP verifier requires the pinned public identity and exact successful deploy gate attempt", t => {
  const sha = "a".repeat(40);
  const repository = {
    id: 78102345,
    full_name: "sample-team/widget",
    private: false,
    visibility: "public",
    default_branch: "main",
    fork: false,
    archived: false,
    owner: { id: 540987, login: "sample-team", type: "User" }
  };
  const run = {
    id: 51,
    run_attempt: 2,
    repository,
    path: ".github/workflows/deploy.yml",
    event: "workflow_dispatch",
    head_branch: "main",
    head_sha: sha,
    status: "in_progress"
  };
  const gate = {
    name: "Verify main CI, VPS3 and production release scope",
    run_id: 51,
    run_attempt: 2,
    status: "completed",
    conclusion: "success",
    steps: [{ name: "Verify exact commit and tested PR evidence", conclusion: "success" }]
  };
  const fixtures = [
    { repository, run, jobs: [gate] },
    { repository: { ...repository, owner: { ...repository.owner, id: 1 } }, run, jobs: [gate] },
    { repository: { ...repository, archived: true }, run, jobs: [gate] },
    { repository, run: { ...run, head_sha: "b".repeat(40) }, jobs: [gate] },
    { repository, run, jobs: [{ ...gate, run_attempt: 1 }] },
    { repository, run, jobs: [{ ...gate, conclusion: "skipped" }] },
    { repository, run, jobs: [{ ...gate, steps: [{ ...gate.steps[0], conclusion: "skipped" }] }] },
    { repository, run, jobs: [gate, gate] }
  ];
  const invoke = verifier =>
    spawnSync(
      "php",
      [
        "-r",
        `require $argv[1];
       $fixtures = json_decode(stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);
       $out = [];
       foreach ($fixtures as $item) {
           $out[] = releaseCiApprovedPublicRepository($item['repository']) &&
               releaseCiVerifiedPublicRun($item['run'], $item['jobs'], $argv[2], '51', '2');
       }
       echo json_encode($out, JSON_THROW_ON_ERROR);`,
        verifier,
        sha
      ],
      { input: JSON.stringify(fixtures), encoding: "utf8" }
    );
  const verifier = path.join(root, "scripts/verify-release-ci.php");
  const php = invoke(verifier);
  assert.equal(php.status, 0, php.stderr || php.error?.message);
  assert.deepEqual(JSON.parse(php.stdout), [true, false, false, false, false, false, false, false]);
  const staged = fs.mkdtempSync(path.join(os.tmpdir(), "ismd5-legacy-verifier-"));
  t.after(() => fs.rmSync(staged, { recursive: true, force: true }));
  const stagedVerifier = path.join(staged, "verify-release-ci.php");
  fs.copyFileSync(verifier, stagedVerifier);
  fs.writeFileSync(
    path.join(staged, "verify-release-evidence.php"),
    fs.readFileSync(path.join(root, "scripts/verify-release-evidence.php"), "utf8")
  );
  const legacy = invoke(stagedVerifier);
  assert.equal(legacy.status, 0, legacy.stderr || legacy.error?.message);
  assert.equal(legacy.stdout, php.stdout);
  const otherRepository = {
    ...repository,
    id: 75634210,
    full_name: "example/release-source",
    owner: { id: 2345678, login: "example", type: "Organization" }
  };
  const source = {
    repository: otherRepository.full_name,
    repositoryId: otherRepository.id,
    visibility: "public",
    ownerId: otherRepository.owner.id,
    ownerType: otherRepository.owner.type,
    revision: 2
  };
  const scoped = {
    repository: otherRepository,
    run: { ...run, repository: otherRepository, head_repository: otherRepository },
    jobs: [{ ...gate, head_sha: sha, labels: ["ubuntu-24.04"], steps: [{ ...gate.steps[0], status: "completed" }] }],
    source
  };
  const scopedFixtures = [
    scoped,
    { ...scoped, source: null },
    { ...scoped, source: { ...source, repositoryId: 12345 } },
    { ...scoped, repository: { ...otherRepository, owner: { ...otherRepository.owner, id: 12345 } } },
    { ...scoped, repository: { ...otherRepository, owner: { ...otherRepository.owner, type: "User" } } },
    { ...scoped, repository: { ...otherRepository, fork: true } },
    { ...scoped, repository: { ...otherRepository, disabled: true } },
    { ...scoped, run },
    { ...scoped, run: { ...scoped.run, repository: { ...otherRepository, full_name: "example/other-source" } } },
    { ...scoped, run: { ...scoped.run, repository: { ...otherRepository, private: true } } },
    { ...scoped, run: { ...scoped.run, run_attempt: 1 } },
    { ...scoped, run: { ...scoped.run, head_sha: "b".repeat(40) } }
  ];
  const bound = spawnSync(
    "php",
    [
      "-r",
      `require $argv[1];
       require_once dirname($argv[1]) . '/production-updates.php';
       $fixtures = json_decode(stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);
       $out = [];
       foreach ($fixtures as $item) {
           try {
               $identity = $item['repository'];
               $eligible = productionRequireRepository($identity, $identity['full_name'], source: $item['source']);
               $out[] = $eligible &&
                   releaseCiVerifiedPublicRun($item['run'], $item['jobs'], $argv[2], '51', '2', $item['source']);
           } catch (ProductionUpdateFailure) {
               $out[] = false;
           }
       }
       echo json_encode($out, JSON_THROW_ON_ERROR);`,
      path.join(root, "scripts/verify-release-ci.php"),
      sha
    ],
    { input: JSON.stringify(scopedFixtures), encoding: "utf8" }
  );
  assert.equal(bound.status, 0, bound.stderr || bound.error?.message);
  assert.deepEqual(
    JSON.parse(bound.stdout),
    scopedFixtures.map((_, index) => index === 0)
  );
  const unverifiedContext = spawnSync("php", [path.join(root, "scripts/verify-release-ci.php"), sha], {
    env: { ...process.env, ISMD5_CI_PUBLIC_SOURCE: "true", ISMD5_DEPLOY_WORKFLOW: "0" },
    encoding: "utf8"
  });
  assert.equal(unverifiedContext.status, 1, unverifiedContext.stderr);
  assert.deepEqual(JSON.parse(unverifiedContext.stdout), {
    verified: false,
    reason: "public_source_context_rejected"
  });

  const target = "b".repeat(40);
  const completed = { ...run, status: "completed", conclusion: "success" };
  const deploy = {
    ...gate,
    name: "Deploy to production",
    steps: [{ name: "Deploy verified commit", conclusion: "success" }]
  };
  const journal = {
    sha: target,
    old_sha: sha,
    old_runtime_sha: sha,
    state: "recovery_required",
    backup: { checksummed: true, filesVerified: true }
  };
  const approved = { run: completed, jobs: [gate, deploy], journal };
  const history = [
    approved,
    { ...approved, run: { ...completed, conclusion: "cancelled" } },
    { ...approved, run: { ...completed, repository: { ...repository, id: 42 } } },
    { ...approved, jobs: [gate, { ...deploy, run_attempt: 1 }] },
    { ...approved, jobs: [gate, { ...deploy, steps: [{ ...deploy.steps[0], conclusion: "skipped" }] }] },
    { ...approved, journal: { ...journal, old_sha: target } },
    { ...approved, journal: { ...journal, state: "rolled_back" } },
    { ...approved, journal: { ...journal, backup: { ...journal.backup, filesVerified: false } } },
    { ...approved, journal: { ...journal, previous_editor: { base: sha } } }
  ];
  const recovery = spawnSync(
    "php",
    [
      "-r",
      `require $argv[1];
       $fixtures = json_decode(stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);
       $out = [];
       foreach ($fixtures as $item) {
           $out[] = releaseCiRecoveryJournalMatches($item['journal'], $argv[2], $argv[3]) &&
               releaseCiVerifiedPublicRecovery($item['run'], $item['jobs'], $argv[2], '51', '2');
       }
       echo json_encode($out, JSON_THROW_ON_ERROR);`,
      path.join(root, "scripts/verify-release-ci.php"),
      sha,
      target
    ],
    { input: JSON.stringify(history), encoding: "utf8" }
  );
  assert.equal(recovery.status, 0, recovery.stderr || recovery.error?.message);
  assert.deepEqual(JSON.parse(recovery.stdout), [true, false, false, false, false, false, false, false, false]);
  const recoveryOutsideHost = spawnSync("php", [path.join(root, "scripts/verify-release-ci.php"), sha], {
    env: { ...process.env, ISMD5_PUBLIC_RECOVERY_TARGET: target, ISMD5_PUBLIC_RECOVERY_SOURCE: "invalid" },
    encoding: "utf8"
  });
  assert.equal(recoveryOutsideHost.status, 1, recoveryOutsideHost.stderr);
  assert.deepEqual(JSON.parse(recoveryOutsideHost.stdout), {
    verified: false,
    reason: "public_recovery_context_rejected"
  });
});

test("a cancelled duplicate cannot hide a successful release, but a genuine newer failure still blocks", t => {
  const f = fixture(t, "services/example.js");
  const good = f.run({ MOCK_NEW_CANCELLED: "true" });
  assert.equal(good.status, 0, good.stderr);
  const bad = f.run({ MOCK_NEW_CANCELLED: "true", MOCK_FAIL_CI: "true" });
  assert.notEqual(bad.status, 0);
});

test("a skipped main Kotlin contract cannot authorize production", t => {
  const f = fixture(t, "app.js");
  const result = f.run({ MOCK_SKIP_NATIVE: "true" });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.output, /deploy=true/);
});

test("verified editor App merge still requires hosted PR evidence and exact-main lab", t => {
  const f = fixture(t, "services/example.js");
  const good = f.run({ MOCK_EDITOR: "true" });
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.output, /deploy=true/);
  const publicSource = {
    MOCK_EDITOR: "true",
    MOCK_PUBLIC: "true",
    MOCK_OWNER_ID: "540987",
    GITHUB_REPOSITORY: "sample-team/widget",
    MOCK_CANONICAL_REPO: "sample-team/widget"
  };
  assert.equal(f.run(publicSource).status, 0);
  const metadata = JSON.stringify({
    repositoryId: 78102345,
    appId: "123",
    botId: 1234,
    botLogin: "fixture-app[bot]",
    revision: 3
  });
  const configured = {
    ...publicSource,
    ISMD5_EDITOR_APP_IDENTITY: metadata,
    MOCK_EDITOR_ID: "1234",
    MOCK_EDITOR_LOGIN: "fixture-app[bot]"
  };
  assert.equal(f.run(configured).status, 0);
  for (const patch of [
    { MOCK_EDITOR_ID: "1" },
    { MOCK_EDITOR_LOGIN: "other[bot]" },
    { ISMD5_EDITOR_APP_IDENTITY: "{" },
    { MOCK_EDITOR_MERGER: "1" },
    { MOCK_EDITOR_SKIP: "true" },
    { MOCK_FAIL_CI: "true" },
    { MOCK_LAB_MODE: "missing" }
  ]) {
    const denied = f.run({ ...configured, ...patch });
    assert.notEqual(denied.status, 0, JSON.stringify(patch));
    assert.doesNotMatch(denied.output, /deploy=true/);
  }
  for (const patch of [{ MOCK_EDITOR_MERGER: "1" }, { MOCK_EDITOR_SKIP: "true" }, { MOCK_LAB_MODE: "missing" }]) {
    const bad = f.run({ MOCK_EDITOR: "true", ...patch });
    assert.notEqual(bad.status, 0);
    assert.doesNotMatch(bad.output, /deploy=true/);
  }
  const outside = fixture(t, ".github/workflows/evil.yml").run({ MOCK_EDITOR: "true" });
  assert.notEqual(outside.status, 0);
  assert.doesNotMatch(outside.output, /deploy=true/);
});

test("new main CI requires both routing steps to succeed", t => {
  const f = fixture(t, "app.js");
  const good = f.run({ MOCK_ROUTING: "success" });
  assert.equal(good.status, 0, good.stderr);
  const skipped = f.run({ MOCK_ROUTING: "skipped" });
  assert.notEqual(skipped.status, 0);
  assert.doesNotMatch(skipped.output, /deploy=true/);
});
