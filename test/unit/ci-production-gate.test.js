"use strict";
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
  'const repo = process.env.MOCK_CANONICAL_REPO || "issbase64/myapp";',
  'const mode = process.env.MOCK_LAB_MODE || "postmerge";',
  'const failCI = process.env.MOCK_FAIL_CI === "true";',
  'const bot=process.env.MOCK_EDITOR==="true", branch="editor/"+"d".repeat(24);',
  'const editorPR={number:7,merged:true,state:"closed",merged_at:"2026-11-06",merge_commit_sha:sha,user:{id:Number(process.env.MOCK_EDITOR_ID||359040838),login:process.env.MOCK_EDITOR_LOGIN||"quangit-production-updates[bot]",type:"Bot"},merged_by:{id:Number(process.env.MOCK_EDITOR_MERGER||process.env.MOCK_EDITOR_ID||359040838),type:"Bot"},head:{repo:{id:1414460988,private:process.env.MOCK_PUBLIC!=="true",full_name:repo},sha:head,ref:branch},base:{repo:{id:1414460988,private:process.env.MOCK_PUBLIC!=="true",full_name:repo},sha:"a".repeat(40),ref:"main"},labels:[]};',
  'const failLab = process.env.MOCK_FAIL_LAB === "true";',
  'const print = value => process.stdout.write(typeof value === "string" ? value + "\\n" : JSON.stringify(value) + "\\n");',
  'const steps = ["Verify exact PR head and normalize tracked file modes", "Unit and static checks", "Verify dedicated disposable MongoDB replica set", "Database-transfer unit and MongoDB integration", "Database-transfer real Chromium regression"].map(name=>({name,conclusion:"success"}));',
  'if (call.split("/").length === 3) print({id:Number(process.env.MOCK_REPO_ID || 1414460988),private:process.env.MOCK_PUBLIC!=="true",visibility:process.env.MOCK_PUBLIC==="true"?"public":"private",full_name:repo,default_branch:process.env.MOCK_DEFAULT_BRANCH || "main",fork:process.env.MOCK_REPO_FORK==="true",archived:false,owner:{id:process.env.MOCK_OWNER_ID_MISSING==="true"?undefined:JSON.parse(process.env.MOCK_OWNER_ID || "361284320"),login:process.env.MOCK_OWNER_LOGIN || repo.split("/")[0],type:"User"}});',
  'else if (call.endsWith("/branches/main")) print(sha);',
  'else if (call.includes("/actions/workflows/ci.yml/runs")) print({workflow_runs:[{id:42,head_sha:sha,head_branch:"main",event:"push",status:"completed",conclusion:failCI?"failure":"success"},...(process.env.MOCK_NEW_CANCELLED==="true"?[{id:45,head_sha:sha,head_branch:"main",event:"workflow_dispatch",status:"completed",conclusion:"cancelled"}]:[])]});',
  'else if (call.includes("/actions/runs/42/jobs") && process.env.MOCK_ROUTING) print({jobs:[{name:"Fast checks",status:"completed",conclusion:"success"},{name:"CI scope and admission routing",status:"completed",conclusion:"success",steps:[{name:"Determine conservative PR contract scope",conclusion:"success"},{name:"Select exact-head admission backend",conclusion:process.env.MOCK_ROUTING}]}]});',
  'else if (call.includes("/actions/runs/42/jobs")) print({jobs:[{name:"Fast checks",status:"completed",conclusion:"success"},{name:"Native contract tests",status:"completed",conclusion:"success",steps:[{name:"Run native Kotlin contract and TLS tests",conclusion:process.env.MOCK_SKIP_NATIVE==="true"?"skipped":"success"}]}]});',
  'else if (bot && call.endsWith("/pulls/7")) print(editorPR);',
  'else if (bot && call.includes("/actions/runs?event=pull_request")) print({total_count:1,workflow_runs:[{id:50,run_attempt:2,path:".github/workflows/ci.yml",head_sha:head,head_branch:branch,event:"pull_request",status:"completed",conclusion:"success"}]});',
  'else if (bot && call.includes("/actions/runs/50/attempts/2/jobs")) print({total_count:2,jobs:[{id:51,run_id:50,run_attempt:2,name:"Fast checks",status:"completed",conclusion:"success",steps:["Run targeted PR checks","Verify checked-in Test Registry","Verify required exact-head feature suites"].map(name=>({name,conclusion:process.env.MOCK_EDITOR_SKIP==="true"?"skipped":"success"}))},{id:52,run_id:50,run_attempt:2,name:"Native contract tests",status:"completed",conclusion:"success"}]});',
  'else if (call.includes("/pulls?")) {',
  "  const baseRepo={id:Number(process.env.MOCK_PR_BASE_REPO_ID || 1414460988),full_name:repo};",
  "  const headRepo={id:Number(process.env.MOCK_PR_HEAD_REPO_ID || 1414460988),full_name:process.env.MOCK_HISTORY_REPO || repo};",
  '  const user={login:process.env.MOCK_PR_OWNER || repo.split("/")[0],id:Number(process.env.MOCK_PR_AUTHOR_ID || 361284320),type:"User"};',
  '  const item={merged_at:"2026-11-06",merge_commit_sha:process.env.MOCK_PR_MERGE_SHA || sha,base:{ref:"main",repo:baseRepo},user,head:{repo:headRepo,sha:head,ref:"feat/test"}};',
  '  if(bot) print([editorPR]); else if (call.includes("/commits/")) print(process.env.MOCK_EMPTY_ASSOCIATION==="true"?[]:process.env.MOCK_AMBIGUOUS_ASSOCIATION==="true"?[item,item]:[item]);',
  '  else if (process.env.MOCK_FALLBACK_NONE==="true") print([]);',
  '  else print(process.env.MOCK_FALLBACK_DUPLICATE==="true"?[item,item]:[item]);',
  "}",
  'else if (call.includes("/actions/workflows/quangpro-lab-ci.yml/runs")) {',
  '  if (call.includes("event=pull_request")) print({workflow_runs:mode==="premerge"?[{id:43,event:"pull_request",display_title:"Lab CI "+head,head_branch:"feat/test",status:"completed",conclusion:failLab?"failure":"success"}]:[]});',
  '  else if (call.includes("event=workflow_dispatch")) print({workflow_runs:mode.startsWith("postmerge")?[{id:44,event:"workflow_dispatch",head_sha:mode==="postmerge-wrong-sha"?"f".repeat(40):sha,display_title:"Lab CI "+sha,head_branch:"main",actor:{login:process.env.MOCK_LAB_ACTOR || "github-actions[bot]",id:Number(process.env.MOCK_LAB_ACTOR_ID || 41898282)},status:"completed",conclusion:(mode==="postmerge-fail"||failLab)?"failure":"success"}]:[]});',
  "  else process.exit(9);",
  "}",
  'else if (call.includes("/actions/runs/43/jobs") || call.includes("/actions/runs/44/jobs")) print({jobs:[{name:"Quangpro system validation",status:"completed",conclusion:"success",steps}]});',
  'else { process.stderr.write("Unexpected mock API: "+call+"\\n"); process.exit(9); }',
  ""
].join("\n");

function git(dir, args) {
  const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function fixture(t, changedFile) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "quangit-production-gate-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.name", "QuangIT CI"]);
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
  fs.copyFileSync(path.join(root, "scripts/ci-editor-policy.cjs"), path.join(scripts, "ci-editor-policy.cjs"));
  const output = path.join(dir, "output");
  return {
    sha,
    run(overrides = {}) {
      fs.writeFileSync(output, "");
      const env = {
        ...process.env,
        PATH: bin + path.delimiter + process.env.PATH,
        GH_TOKEN: "test-only-no-network",
        QUANGIT_EDITOR_APP_IDENTITY: "",
        GITHUB_REPOSITORY: "issbase64/myapp",
        GITHUB_OUTPUT: output,
        TARGET_SHA: sha,
        MOCK_MAIN_SHA: sha,
        MOCK_PR_SHA: "b".repeat(40),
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
      return { ...result, output: fs.readFileSync(output, "utf8") };
    }
  };
}

test("release gate always verifies evidence; VPS1 decides cumulative app scope", t => {
  const f = fixture(t, ".github/workflows/example.yml");
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.output, /deploy=true/);
  assert.match(result.stdout, /passed full post-merge VPS3 lab/);
  const deploy = fs.readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
  const controller = fs.readFileSync(path.join(root, "scripts/ci/aws-source-release.py"), "utf8");
  assert.match(deploy, /no_app_changes\)/);
  assert.match(deploy, /QUANGIT_PRODUCTION_RUN_ID-\$QUANGIT_PRODUCTION_RUN_ATTEMPT/);
  assert.match(controller, /self\.old, self\.sha, "1414460988"/);
  assert.match(controller, /release_scope_runtime_not_verified/);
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
    { MOCK_PR_AUTHOR_ID: "359439210", MOCK_PR_OWNER: "renamed-first-owner" },
    { MOCK_PR_AUTHOR_ID: "360131300", MOCK_PR_OWNER: "renamed-previous-owner" },
    { MOCK_PR_AUTHOR_ID: "361284320", MOCK_PR_OWNER: "renamed-current-owner" },
    { MOCK_OWNER_ID: "987654321", MOCK_PR_AUTHOR_ID: "987654321", MOCK_PR_OWNER: "new-owner" }
  ]) {
    const allowed = f.run(overrides);
    assert.equal(allowed.status, 0, JSON.stringify(overrides) + allowed.stderr);
    assert.match(allowed.output, /deploy=true/);
  }
  for (const author of ["349183249", "357435610", "346914831", "0"]) {
    const denied = f.run({ MOCK_PR_AUTHOR_ID: author, MOCK_PR_OWNER: "issbase64" });
    assert.notEqual(denied.status, 0, author);
    assert.doesNotMatch(denied.output, /deploy=true/);
  }
  for (const overrides of [
    { MOCK_OWNER_ID_MISSING: "true" },
    { MOCK_OWNER_ID: "null" },
    { MOCK_OWNER_ID: "0" },
    { MOCK_OWNER_ID: "-1" },
    { MOCK_OWNER_ID: "1.5" },
    { MOCK_OWNER_ID: '"361284320"' }
  ]) {
    const denied = f.run(overrides);
    assert.notEqual(denied.status, 0, JSON.stringify(overrides));
    assert.match(denied.stderr, /Repository owner ID missing or invalid/);
    assert.doesNotMatch(denied.output, /deploy=true/);
  }
  const formerSlug = f.run({ GITHUB_REPOSITORY: "issha3/myapp" });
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
    GITHUB_REPOSITORY: "issmd5/myapp",
    MOCK_CANONICAL_REPO: "issmd5/myapp",
    MOCK_OWNER_ID: "360131300",
    MOCK_HISTORY_REPO: "issha4/myapp",
    MOCK_PR_OWNER: "issha4",
    MOCK_PR_AUTHOR_ID: "359439210"
  };
  for (const fallback of ["false", "true"]) {
    const result = f.run({ ...transfer, MOCK_EMPTY_ASSOCIATION: fallback });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.output, /deploy=true/);
  }
  for (const overrides of [
    { MOCK_PR_AUTHOR_ID: "359439211" },
    { MOCK_PR_BASE_REPO_ID: "1414460989" },
    { MOCK_PR_HEAD_REPO_ID: "1414460989" },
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
    GITHUB_REPOSITORY: "new-owner/myapp",
    MOCK_CANONICAL_REPO: "new-owner/myapp",
    MOCK_OWNER_ID: "987654321",
    MOCK_OWNER_LOGIN: "new-owner",
    MOCK_PR_AUTHOR_ID: "360131300",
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
    { MOCK_PR_AUTHOR_ID: "999999", MOCK_PR_OWNER: "new-owner" },
    { MOCK_LAB_ACTOR: "new-owner", MOCK_LAB_ACTOR_ID: "999999" },
    { MOCK_LAB_ACTOR: "previous-owner", MOCK_LAB_ACTOR_ID: "360131300" }
  ]) {
    const denied = f.run({ ...transferred, ...overrides });
    assert.notEqual(denied.status, 0, JSON.stringify(overrides));
    assert.doesNotMatch(denied.output, /deploy=true/);
  }
});

test("legacy merged PR passes only full VPS3 post-merge tests on exact main SHA", t => {
  const f = fixture(t, "app.js");
  const good = f.run({ MOCK_LAB_MODE: "postmerge" });
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.output, /deploy=true/);
  assert.match(good.stdout, /passed full post-merge VPS3 lab/);
  for (const mode of ["postmerge-fail", "postmerge-wrong-sha", "missing", "premerge"]) {
    const blocked = f.run({ MOCK_LAB_MODE: mode });
    assert.notEqual(blocked.status, 0, mode);
    assert.doesNotMatch(blocked.output, /deploy=true/, mode);
  }
});

test("transferred repository admission rejects wrong IDs, public visibility and old owner context", t => {
  const f = fixture(t, "app.js");
  for (const override of [
    { MOCK_REPO_ID: "1414460989" },
    { MOCK_PUBLIC: "true" },
    { GITHUB_REPOSITORY: "ismd5/myapp" },
    { GITHUB_REPOSITORY: "isrsa/myapp" }
  ]) {
    const result = f.run(override);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.output, /deploy=true/);
  }
});

test("only the approved public repository and owner-authored exact main may reach AWS", t => {
  const f = fixture(t, "app.js");
  const publicSource = {
    GITHUB_REPOSITORY: "ismd5-2/myapp",
    MOCK_CANONICAL_REPO: "ismd5-2/myapp",
    MOCK_OWNER_ID: "362780920",
    MOCK_PR_AUTHOR_ID: "362780920",
    MOCK_PUBLIC: "true"
  };
  const good = f.run(publicSource);
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.output, /deploy=true\nsha=[a-f0-9]{40}\npublic_source=true/);
  for (const invalid of [
    { MOCK_REPO_ID: "1414460989" },
    { MOCK_OWNER_ID: "362780921" },
    { MOCK_OWNER_LOGIN: "another-owner" },
    { MOCK_REPO_FORK: "true" },
    { MOCK_DEFAULT_BRANCH: "other" },
    { MOCK_PR_AUTHOR_ID: "360131300" },
    { MOCK_HISTORY_REPO: "another-owner/myapp" },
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
    id: 1414460988,
    full_name: "ismd5-2/myapp",
    private: false,
    visibility: "public",
    default_branch: "main",
    fork: false,
    archived: false,
    owner: { id: 362780920, login: "ismd5-2", type: "User" }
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
  const staged = fs.mkdtempSync(path.join(os.tmpdir(), "quangit-legacy-verifier-"));
  t.after(() => fs.rmSync(staged, { recursive: true, force: true }));
  const stagedVerifier = path.join(staged, "verify-release-ci.php");
  fs.copyFileSync(verifier, stagedVerifier);
  fs.writeFileSync(
    path.join(staged, "verify-release-evidence.php"),
    "<?php const PRODUCTION_REPOSITORY_ID = 1414460988;"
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
    env: { ...process.env, QUANGIT_CI_PUBLIC_SOURCE: "true", QUANGIT_DEPLOY_WORKFLOW: "0" },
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
    env: { ...process.env, QUANGIT_PUBLIC_RECOVERY_TARGET: target, QUANGIT_PUBLIC_RECOVERY_SOURCE: "invalid" },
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
    MOCK_OWNER_ID: "362780920",
    GITHUB_REPOSITORY: "ismd5-2/myapp",
    MOCK_CANONICAL_REPO: "ismd5-2/myapp"
  };
  assert.equal(f.run(publicSource).status, 0);
  const metadata = JSON.stringify({
    repositoryId: 1414460988,
    appId: "123",
    botId: 1234,
    botLogin: "fixture-app[bot]",
    revision: 3
  });
  const configured = {
    ...publicSource,
    QUANGIT_EDITOR_APP_IDENTITY: metadata,
    MOCK_EDITOR_ID: "1234",
    MOCK_EDITOR_LOGIN: "fixture-app[bot]"
  };
  assert.equal(f.run(configured).status, 0);
  for (const patch of [
    { MOCK_EDITOR_ID: "1" },
    { MOCK_EDITOR_LOGIN: "other[bot]" },
    { QUANGIT_EDITOR_APP_IDENTITY: "{" },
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
