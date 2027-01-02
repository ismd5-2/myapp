"use strict";
require("../helpers/repository-env");

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const php = spawnSync("php", ["-r", "exit(PHP_VERSION_ID >= 80100 ? 0 : 1);"]);
test(
  "GitHub lists keep run attempts, full SHAs and valid UTF-8 on mixed GitHub pages",
  { skip: php.status !== 0 },
  () => {
    const script = String.raw`
    require 'scripts/production-updates.php';
    function check($ok,$label) { if (!$ok) throw new RuntimeException($label); }
    $sha = str_repeat('e',40);
    $long = 'a'.str_repeat('đ',150);
    $repo = productionRepository();
    $api = static function($step,$path) use ($sha,$long,$repo) {
      return match ($path) {
        '' => ['id'=>PRODUCTION_REPOSITORY_ID,'private'=>true,'full_name'=>$repo,'default_branch'=>'main'],
        '/commits?per_page=15&page=1' => [['sha'=>$sha,'commit'=>['message'=>$long."\nbody"]]],
        '/tags?per_page=15&page=1' => [['name'=>'v1','commit'=>['sha'=>$sha]]],
        '/releases?per_page=15&page=1' => [['name'=>'','tag_name'=>'v1','prerelease'=>true]],
        '/issues?per_page=15&page=1&state=all' => array_fill(0,15,['title'=>'PR','pull_request'=>[]]),
        '/pulls?per_page=15&page=1&state=all' => [
          ['title'=>'Merged','merged_at'=>'2026-12-01','state'=>'closed','head'=>['ref'=>'fix/ui','sha'=>$sha]],
          ['title'=>'Closed','state'=>'closed'], ['title'=>'Draft','draft'=>true,'state'=>'open']
        ],
        '/actions/runs?per_page=15&page=1' => ['workflow_runs'=>[
          ['id'=>21,'name'=>'Tests','head_sha'=>$sha,'run_attempt'=>3,'head_branch'=>'fix/ui','conclusion'=>'failure',
            'event'=>'pull_request','path'=>'.github/workflows/ci.yml','html_url'=>'https://github.com/elsewhere/project/actions/runs/21']
        ]],
        default => throw new RuntimeException('unexpected path '.$path)
      };
    };
    $runs = githubCenterPage('runs',1,$api);
    $run = $runs['rows'][0];
    check($runs['visibility']==='private' && $run['runId']===21 && $run['attempt']===3 && $run['sha']===$sha,'run identity');
    check($run['ref']==='fix/ui' && $run['controllable'] && $run['url']==='','run controls and scoped link');
    $commit = githubCenterPage('commits',1,$api)['rows'][0];
    check(strlen($commit['title'])===259 && $commit['sha']===$sha && json_encode($commit)!==false,'UTF-8 truncation');
    check(githubCenterPage('tags',1,$api)['rows'][0]['sha']===$sha,'full tag SHA');
    $release=githubCenterPage('releases',1,$api)['rows'][0];
    check($release['title']==='v1' && $release['status']==='prerelease','unnamed prerelease');
    $issues = githubCenterPage('issues',1,$api);
    check($issues['rows']===[] && $issues['next'],'mixed page can continue');
    $pulls = githubCenterPage('pulls',1,$api)['rows'];
    check(array_column($pulls,'status')===['merged','closed','draft'] && $pulls[0]['ref']==='fix/ui','pull states');
  `;
    const result = spawnSync("php", ["-r", script], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  }
);

test("GitHub Center writes are scoped to the verified repo and fence stale sources", { skip: php.status !== 0 }, () => {
  const script = String.raw`
    require 'scripts/production-updates.php';
    function check($ok, $name) {
        if (!$ok) throw new RuntimeException($name);
    }
    function expectFailure($work, $reason) {
        try { $work(); } catch (RuntimeException $error) {
            check($error->getMessage() === $reason, 'unexpected failure: '.$error->getMessage());
            return;
        }
        throw new RuntimeException('write unexpectedly accepted');
    }
    $calls = [];
    $sha = str_repeat('a', 40);
    $state = 'active';
    $api = function ($step, $path, $payload = null, $method = null) use (&$calls, $sha, &$state) {
        if ($step === 'read_studio_workflow') return ['id'=>33,'path'=>'.github/workflows/admission-shadow.yml','state'=>$state];
        if ($step === 'set_studio_workflow') {
            check($method==='PUT' && $path==='/actions/workflows/33/disable','optional workflow mutation');
            $state='disabled_manually';
            return [];
        }
        $calls[] = [$step, $path, $payload, $method];
        if ($step === 'verify_repository') return [
            'id' => PRODUCTION_REPOSITORY_ID, 'private' => true,
            'full_name' => productionRepository(), 'default_branch' => 'main'
        ];
        if ($step === 'read_branch') return ['ref' => 'refs/heads/main', 'object' => ['sha' => $sha]];
        if ($step === 'create_branch') return ['ref' => $payload['ref'], 'object' => ['sha' => $payload['sha']]];
        if ($step === 'create_pull_request') return ['number' => 42, 'draft' => $payload['draft']];
        if ($step === 'read_issue') return $path === '/issues/7'
            ? ['number' => 7, 'state' => 'open'] : ['number' => 8, 'pull_request' => []];
        if ($step === 'update_issue') return ['number' => 7, 'state' => $payload['state']];
        if ($step === 'comment_issue') return ['id' => 100];
        if ($step === 'read_workflow_run') {
            $id = (int) basename($path);
            return ['id' => $id, 'event' => 'pull_request', 'repository' => ['id' => PRODUCTION_REPOSITORY_ID],
                'path' => $id === 12 ? '.github/workflows/deploy.yml' : '.github/workflows/ci.yml',
                'run_attempt' => 2, 'head_sha' => $sha,
                'status' => $id === 13 ? 'in_progress' : 'completed', 'conclusion' => $id === 14 ? 'cancelled' : 'failure'];
        }
        if ($step === 'read_workflow_jobs') return ['total_count' => 1, 'jobs' => [
            ['id' => 55, 'run_id' => 11, 'name' => 'CI', 'conclusion' => 'failure',
                'steps' => [['name' => 'Install dependencies', 'conclusion' => 'failure']]]
        ]];
        if (in_array($step, ['rerun_workflow_jobs','rerun_workflow_run','cancel_workflow_run'], true)) return [];
        throw new RuntimeException('unexpected request');
    };
    $plan = ['action'=>'selected_unit_tests','sha'=>$sha,'files'=>['test/unit/workflow-studio.test.js'],
        'caseId'=>'', 'requestId'=>str_repeat('e',24), 'repositoryId'=>PRODUCTION_REPOSITORY_ID,
        'generation'=>productionSourceIdentity(releaseEvidenceSource())['generation']];
    $dispatchCount = 0;
    $dispatch = function ($step,$path,$payload=null) use($api,&$dispatchCount,$plan){
        if($step!=='dispatch_selected_tests')return $api($step,$path,$payload);
        check($path==='/actions/workflows/ci-selected.yml/dispatches','fixed dispatch path');
        check($payload['ref']==='main' && $payload['inputs']['sha']===$plan['sha'] &&
             json_decode($payload['inputs']['files'],true)===$plan['files'],'commit and selection');
        $dispatchCount++;
        return [];
    };
    foreach([['files'=>['test/unit/android-system.test.js']],['files'=>['test/unit/../bad.test.js']],
        ['files'=>[]],['caseId'=>'--all'],['repositoryId'=>0],['generation'=>'old']] as $bad)
        expectFailure(fn()=>githubCenterWrite(json_encode(array_replace($plan,$bad)),$dispatch),'github_workflow_not_allowed');
    expectFailure(fn()=>githubCenterWrite(json_encode(array_replace($plan,['sha'=>str_repeat('d',40)])),$dispatch),'github_workflow_state_changed');
    check(githubCenterWrite(json_encode($plan),$dispatch)['accepted'] === true && $dispatchCount===1,'one dispatch');
    $calls=[];
    $toggle=['action'=>'optional_workflow_state','workflowId'=>33,'repositoryId'=>PRODUCTION_REPOSITORY_ID,'sha'=>$sha,'file'=>'admission-shadow.yml','enabled'=>false];
    expectFailure(fn()=>githubCenterWrite(json_encode(array_replace($toggle,['file'=>'deploy.yml'])),$api),'github_workflow_not_allowed');
    expectFailure(fn()=>githubCenterWrite(json_encode(array_replace($toggle,['sha'=>str_repeat('b',40)])),$api),'github_workflow_state_changed');
    check(githubCenterWrite(json_encode($toggle),$api)['accepted'],'state transition verified');
    expectFailure(fn()=>githubCenterWrite(json_encode($toggle),$api),'github_workflow_state_changed');
    $branch = ['action' => 'branch_create', 'base' => 'main', 'branch' => 'work/fix', 'sha' => $sha];
    check(githubCenterWrite(json_encode($branch), $api)['sha'] === $sha, 'branch result');
    check(end($calls)[2]['ref'] === 'refs/heads/work/fix', 'branch ref');
    expectFailure(fn() => githubCenterWrite(json_encode(array_replace($branch, ['sha' => str_repeat('b', 40)])), $api), 'github_branch_changed');
    check(end($calls)[0] === 'read_branch', 'stale branch wrote to GitHub');
    expectFailure(fn() => githubCenterWrite(json_encode(array_replace($branch, ['branch' => 'main'])), $api), 'github_request_invalid');
    expectFailure(fn() => githubCenterWrite(json_encode(['action' => 'issue_close', 'number' => 8]), $api), 'github_request_invalid');
    check(end($calls)[0] === 'read_issue', 'pull request received issue update');
    $out = githubCenterWrite(json_encode(['action' => 'issue_close', 'number' => 7]), $api);
    check($out['state'] === 'closed' && end($calls)[3] === 'PATCH', 'issue state');
    $out = githubCenterWrite(json_encode(['action' => 'issue_comment', 'number' => 7, 'body' => ' Review ']), $api);
    check($out['comment'] === 100 && end($calls)[2]['body'] === 'Review', 'comment');
    $out = githubCenterWrite(json_encode(['action' => 'draft_pr', 'head' => 'work/fix', 'title' => 'Fix']), $api);
    check($out['number'] === 42 && end($calls)[2]['draft'] && end($calls)[2]['base'] === 'main', 'draft PR');
    $out = githubCenterRun(11, $api);
    check($out['total'] === 1 && $out['jobs'][0]['steps'][0]['status'] === 'failure', 'workflow jobs');
    check(githubCenterWrite(json_encode(['action' => 'run_rerun_failed', 'runId' => 11]), $api)['accepted'], 'rerun');
    check(end($calls)[1] === '/actions/runs/11/rerun-failed-jobs', 'rerun path');
    expectFailure(fn() => githubCenterWrite(json_encode(['action' => 'run_rerun_failed', 'runId' => 12]), $api), 'github_workflow_not_allowed');
    check(end($calls)[0] === 'read_workflow_run', 'deploy workflow received rerun');
    check(githubCenterWrite(json_encode(['action' => 'run_cancel', 'runId' => 13]), $api)['accepted'], 'cancel');
    $bound = ['action' => 'run_cancel', 'runId' => 13, 'runAttempt' => 2, 'runSha' => $sha];
    check(githubCenterWrite(json_encode($bound), $api)['accepted'], 'current attempt accepts stop');
    expectFailure(fn() => githubCenterWrite(json_encode(array_replace($bound, ['runAttempt' => 1])), $api), 'github_workflow_state_changed');
    check(end($calls)[0] === 'read_workflow_run', 'stale attempt cannot send cancellation');
    $restart = array_replace($bound, ['action' => 'run_rerun', 'runId' => 14]);
    check(githubCenterWrite(json_encode($restart), $api)['accepted'], 'cancelled attempt can rerun');
    check(end($calls)[1] === '/actions/runs/14/rerun', 'rerun all jobs path');
    expectFailure(fn() => githubCenterWrite(json_encode(array_replace($restart, ['runSha' => str_repeat('b', 40)])), $api), 'github_workflow_state_changed');
    check(end($calls)[0] === 'read_workflow_run', 'stale commit cannot rerun');
  `;
  const result = spawnSync("php", ["-r", script], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("GitHub Center previews scoped refs and refuses stale pull-request diff pages", { skip: php.status !== 0 }, () => {
  const script = String.raw`
    require 'scripts/production-updates.php';
    function check($yes, $label) {
        if (!$yes) throw new RuntimeException($label);
    }
    $base = str_repeat('a',40); $head = str_repeat('b',40);
    $patch = str_repeat('đ', 2600);
    $row = ['filename'=>'new.txt','previous_filename'=>'old.txt','status'=>'renamed','additions'=>1,'deletions'=>2,'patch'=>$patch];
    $calls = []; $diffReads=0; $move=false;
    $api=function($step,$path) use (&$calls,&$diffReads,&$move,$base,$head,$row) {
      $calls[]=$path;
      if ($path === '') return ['id'=>PRODUCTION_REPOSITORY_ID,'private'=>true,'full_name'=>productionRepository(),'default_branch'=>'main'];
      if ($path === '/compare/main...work%2Ffeature?per_page=15&page=1')
        return ['ahead_by'=>2,'behind_by'=>1,'total_commits'=>20,'files'=>[$row],
          'commits'=>[['sha'=>$head,'commit'=>['message'=>"change\nmore"]]]];
      if ($path === '/pulls/42') return ['number'=>42,'base'=>['sha'=>$base,'repo'=>['id'=>PRODUCTION_REPOSITORY_ID]],
        'head'=>['sha'=>($move && $diffReads>0 ? str_repeat('c',40) : $head)],'changed_files'=>21];
      if ($path === '/pulls/42/files?per_page=20&page=1') { $diffReads++; return array_fill(0,20,$row); }
      if ($path === '/pulls/42/files?per_page=20&page=2') { $diffReads++; return [$row]; }
      throw new RuntimeException("unexpected path: ".$path);
    };
    $out=githubCenterDetail(['kind'=>'compare','base'=>'main','head'=>'work/feature'],$api);
    check($out['ahead']===2 && $out['behind']===1 && $out['limited'],'comparison counts');
    check($out['files'][0]['previous']==='old.txt' && $out['files'][0]['shortened'],'rename and text cap');
    check($out['commits'][0]['title']==='change' && preg_match('//u',$out['files'][0]['patch'])===1,'commit title and valid UTF-8');
    $p1=githubCenterDetail(['kind'=>'pull','number'=>42,'page'=>1],$api);
    $p2=githubCenterDetail(['kind'=>'pull','number'=>42,'page'=>2,'revision'=>$p1['revision']],$api);
    check($p1['next'] && !$p2['next'] && count($p2['files'])===1 && $p1['head']===$head,'exact PR pages');
    $move=true;
    try { githubCenterDetail(['kind'=>'pull','number'=>42,'page'=>2,'revision'=>$p1['revision']],$api); throw new LogicException('unfenced revision'); }
    catch (ProductionUpdateFailure $e) { check($e->getMessage()==='github_pull_changed','stale page error'); }
    $diffReads=0;
    try { githubCenterDetail(['kind'=>'pull','number'=>42,'page'=>1],$api); throw new LogicException('unfenced fetch'); }
    catch (ProductionUpdateFailure $e) { check($e->getMessage()==='github_pull_changed','mid-request drift'); }
    $before=count($calls);
    try { githubCenterDetail(['kind'=>'compare','base'=>'../private','head'=>'main'],$api); throw new LogicException('unfenced comparison'); }
    catch (RuntimeException $e) { check($e->getMessage()==='github_request_invalid','ref validation'); }
    check(count($calls)===$before,'invalid refs do not contact GitHub');
  `;
  const result = spawnSync("php", ["-r", script], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("GitHub Center only accepts stdin for the fixed structured operations", async t => {
  const original = process.env.UPDATE_SSH_ENABLED;
  process.env.UPDATE_SSH_ENABLED = "false";
  t.after(() => {
    if (original === undefined) delete process.env.UPDATE_SSH_ENABLED;
    else process.env.UPDATE_SSH_ENABLED = original;
  });
  const updates = require("../../services/systemUpdates");
  for (const command of ["github-center-issue", "github-center-action", "github-center-detail"])
    await assert.rejects(updates.run(command, "{}"), { i18nKey: "errors.service_unavailable" });
  await assert.rejects(updates.run("github-center pulls 1", "{}"), { i18nKey: "errors.validation" });
  await assert.rejects(updates.run("github-center-detail extra", "{}"), { i18nKey: "errors.validation" });
});

test("GitHub Center renders configuration only and cannot embed update/deploy UI", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.resolve(__dirname, "../..");
  const ui = fs.readFileSync(path.join(root, "admin-assets/js/admin-github-center.js"), "utf8");
  const configuration = fs.readFileSync(path.join(root, "admin-assets/js/admin-github-configuration.js"), "utf8");
  const updates = fs.readFileSync(path.join(root, "admin-assets/js/admin-updates.js"), "utf8");
  const router = fs.readFileSync(path.join(root, "routers/adminUpdates.js"), "utf8");
  const host = fs.readFileSync(path.join(root, "scripts/production-updates.php"), "utf8");
  assert.match(ui, /renderGithubConfiguration/);
  assert.match(configuration, /github-center-repository/);
  assert.match(configuration, /request\("\/setup"/);
  assert.match(configuration, /appCard\.dataset\.githubAppConfig/);
  assert.doesNotMatch(updates, /setupCard\.dataset\.productionSetup|appCard\.dataset\.githubAppConfig/);
  assert.doesNotMatch(ui, /renderSystemUpdates|admin-updates[.]js|production-deploy/);
  assert.ok(router.includes("/system/updates/github/config"));
  assert.match(router, /res\.apiSuccess\(await services\.systemUpdates\.readSetup\(\)\)/);
  assert.ok(host.includes("productionInstallationToken(repositoryId: $id)"));
  assert.ok(host.includes("productionRepoPath($source['repository'])"));
});

test("GitHub Center loads the active repository without a legacy-name flash and stages config without deployment", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const vm = require("node:vm");
  const root = path.resolve(__dirname, "../..");
  const elements = [];
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.events = {};
      this.dataset = {};
      this.style = {};
      this.classList = { toggle() {}, add() {}, remove() {} };
      this.isConnected = true;
      this.value = "";
      elements.push(this);
    }
    append(...children) {
      this.children.push(...children);
    }
    prepend(...children) {
      this.children.unshift(...children);
    }
    replaceChildren(...children) {
      this.children = children;
    }
    setAttribute() {}
    focus() {}
    addEventListener(name, callback) {
      this.events[name] = callback;
    }
  }
  let configuration = {
    version: 2,
    revision: 1,
    observedAt: Date.now(),
    identity: { configuredName: "old-user/widget", canonicalName: "old-user/widget", status: "current" },
    setup: {
      repository: "old-user/widget",
      activeRepository: "old-user/widget",
      status: "active",
      appConfigured: true,
      restorableProfile: {
        repository: "old-user/widget",
        revision: 7,
        expiresAt: Math.floor(Date.now() / 1000) + 3600
      }
    }
  };
  const repositories = [
    {
      repositoryId: "123",
      repository: "old-user/widget",
      visibility: "private",
      owner: "old-user",
      ownerId: "381",
      defaultBranch: "main"
    },
    {
      repositoryId: "456",
      repository: "old-user/public-stage",
      visibility: "public",
      owner: "old-user",
      ownerId: "381",
      defaultBranch: "main"
    }
  ];
  let sourceDraft = {
    revision: 0,
    draft: null,
    current: { status: "unverified", repository: "old-user/widget" },
    previous: {
      status: "recorded",
      repository: "old-user/previous",
      connectionSha: "f".repeat(40),
      runId: 92,
      attempt: 1,
      expiresAt: Math.floor(Date.now() / 1000) + 3600
    }
  };
  const selection = "f".repeat(64);
  const calls = [];
  const App = {
    t: key => key,
    actionMenu: () => new Element("div"),
    formatDateTime: value => String(value),
    toast() {},
    ensureRecentAuth: async () => true,
    confirm: async () => true,
    request: async (url, options = {}) => {
      calls.push({ url, options });
      if (url === "/api/admin/system/updates/github/config") return { data: configuration };
      if (url === "/api/admin/system/updates/github-app") return { data: { revision: 1, hasKey: true } };
      if (url.startsWith("/api/admin/system/updates/github?"))
        return { data: { repository: "old-user/widget", branch: "main", rows: [], next: false } };
      if (url === "/api/admin/system/updates/repositories?source=active&page=1")
        return { data: { installationId: "24", page: 1, hasNext: true, repositories } };
      if (url === "/api/admin/system/updates/repositories?source=active&page=1&repositoryId=456")
        return {
          data: {
            repository: repositories[1],
            mainSha: "a".repeat(40),
            selection,
            sourceApproval: { status: "missing" },
            checks: { protectedMain: true, deployWorkflow: true, connectionWorkflow: true, publicEnvironment: true }
          }
        };
      if (url === "/api/admin/system/updates/repository-source") {
        if (options.method === "POST") {
          assert.equal(options.body.revision, sourceDraft.revision);
          assert.match(options.body.operationId, /^[0-9a-f]{32}$/);
          if (options.body.action === "verify-current") {
            sourceDraft.current = {
              status: "verified",
              repository: "old-user/widget",
              visibility: "private",
              mainSha: "b".repeat(40),
              connectionSha: "c".repeat(40),
              runId: 123,
              attempt: 2,
              checkedAt: Math.floor(Date.now() / 1000)
            };
            return { data: sourceDraft };
          }
          if (options.body.action === "prepare-transition") {
            assert.ok(sourceDraft.draft);
            sourceDraft.transition = {
              runtimeSha: "d".repeat(40),
              targetSha: "a".repeat(40),
              history: "ancestor",
              githubChecksPassed: true,
              checkedAt: Math.floor(Date.now() / 1000),
              stale: false
            };
            return { data: sourceDraft };
          }
          if (options.body.action === "check-destination") {
            assert.ok(sourceDraft.transition);
            sourceDraft.transition.connectionCheckedAt = Math.floor(Date.now() / 1000);
            sourceDraft.transition.releasePolicyReason = "repository_id_mismatch";
            sourceDraft.transition.canStage = false;
            sourceDraft.transition.sourceApproval = { status: "verified" };
            sourceDraft.transition.canCheckActions = true;
            return { data: sourceDraft };
          }
          if (options.body.action === "check-actions") {
            sourceDraft.transition.actions = sourceDraft.transition.actions
              ? { status: "verified", runId: 908, attempt: 1 }
              : { status: "unconfirmed" };
            return { data: sourceDraft };
          }
          if (options.body.action === "save") {
            assert.equal(options.body.source, "active");
            assert.equal(options.body.repositoryId, "456");
            assert.equal(options.body.selection, selection);
          }
          sourceDraft = {
            ...sourceDraft,
            revision: sourceDraft.revision + 1,
            draft:
              options.body.action === "save"
                ? { repository: repositories[1], source: "active", mainSha: "a".repeat(40), stale: false }
                : null
          };
        }
        return { data: sourceDraft };
      }
      if (url === "/api/admin/system/updates/setup") {
        configuration = {
          ...configuration,
          revision: 2,
          observedAt: Date.now(),
          setup: {
            repository: options.body.repository,
            activeRepository: "old-user/widget",
            appConfigured: true,
            status: "verified_waiting_activation",
            candidateId: "ISMD5_PROD_AAAAAAAAAAAAAAAA_",
            expiresAt: Math.floor(Date.now() / 1000) + 3600,
            canActivate: true,
            restore: options.body.action === "restore"
          }
        };
        return { data: configuration };
      }
      throw Error("unexpected request: " + url);
    }
  };
  const context = {
    AbortController,
    URLSearchParams,
    crypto: require("node:crypto"),
    setTimeout,
    clearTimeout,
    location: { origin: "https://quangit.pro", search: "" },
    window: { App },
    App,
    document: { createElement: tag => new Element(tag), addEventListener() {}, removeEventListener() {} }
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(root, "admin-assets/js/admin-github-configuration.js"), "utf8"),
    context
  );
  vm.runInNewContext(fs.readFileSync(path.join(root, "admin-assets/js/admin-github-center.js"), "utf8"), context);
  const host = new Element("section");
  context.window.renderAdminFullCi = () => () => {};
  const dispose = context.window.renderGithubCenter(host, {
    has: grant => grant === "updates.write" || grant === "secrets.write"
  });
  const config = host.children.find(child => child.id === "github-configuration");
  assert.equal(config.tag, "details");
  config.open = true;
  config.events.toggle();
  const field = elements.find(el => el.id === "github-center-repository");
  assert.ok(field);
  assert.equal(field.value, "", "no legacy repository can be shown before API response");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(field.value, "old-user/widget");
  const activeLink = elements.find(el => el.tag === "a" && el.href === "https://github.com/old-user/widget");
  assert.ok(activeLink, "link must match the active production repository");
  const catalog = elements.find(
    el => el.tag === "details" && el.children[0]?.textContent === "update_management.setup.catalog_title"
  );
  catalog.open = true;
  catalog.ontoggle();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(elements.find(el => el.tag === "button" && el.textContent === "old-user/widget"));
  await elements.find(el => el.tag === "button" && el.textContent === "old-user/public-stage").onclick();
  assert.ok(elements.find(el => el.textContent === "update_management.setup.catalog_candidate"));
  assert.ok(elements.find(el => el.textContent === "update_management.setup.catalog_source_approval_missing"));
  assert.equal(field.value, "old-user/widget", "a different repository's preflight does not change the setup field");
  assert.equal(
    calls.some(call => call.options.method === "POST"),
    false
  );
  const verifyCurrent = elements.find(
    el => el.tag === "button" && el.textContent === "update_management.setup.catalog_verify_current"
  );
  await verifyCurrent.onclick();
  assert.ok(elements.find(el => el.textContent?.includes("update_management.setup.catalog_current_verified")));
  assert.ok(elements.find(el => el.textContent?.includes("cccccccc · #123/2")));
  assert.ok(elements.find(el => el.textContent?.includes("update_management.setup.catalog_previous_source")));
  assert.ok(elements.find(el => el.textContent?.includes("old-user/previous · ffffffff · #92/1")));
  assert.ok(elements.find(el => el.textContent?.includes("update_management.setup.catalog_previous_recorded")));
  assert.equal(sourceDraft.revision, 0, "verifying the current source does not change the draft revision");
  const saveSource = elements.find(
    el => el.tag === "button" && el.textContent === "update_management.setup.catalog_save_draft"
  );
  assert.ok(saveSource);
  await saveSource.onclick();
  assert.equal(sourceDraft.draft.repository.repositoryId, "456");
  const saved = elements.find(el => el.textContent?.includes("update_management.setup.catalog_saved_draft"));
  assert.ok(saved?.textContent.includes(repositories[1].repository));
  const prepare = elements.find(
    el => el.tag === "button" && el.textContent === "update_management.setup.catalog_prepare_transition"
  );
  await prepare.onclick();
  assert.equal(sourceDraft.transition.history, "ancestor");
  const receipt = elements.find(el => el.textContent?.includes("update_management.setup.catalog_transition_ancestor"));
  assert.ok(receipt?.textContent.includes("dddddddd") && receipt.textContent.includes("aaaaaaaa"));
  assert.equal(sourceDraft.revision, 1, "checking the transition does not change the draft revision");
  const checkDestination = elements.find(
    el => el.tag === "button" && el.textContent === "update_management.setup.catalog_check_destination"
  );
  await checkDestination.onclick();
  assert.ok(sourceDraft.transition.connectionCheckedAt);
  assert.ok(elements.find(el => el.textContent?.includes("update_management.setup.catalog_destination_checked_at")));
  assert.ok(elements.find(el => el.textContent?.includes("update_management.setup.catalog_release_policy_blocked")));
  assert.ok(elements.find(el => el.textContent === "update_management.setup.catalog_source_approval_verified"));
  const startActions = elements.find(el => el.textContent === "update_management.setup.catalog_check_actions");
  await startActions.onclick();
  assert.ok(elements.find(el => el.textContent === "update_management.setup.catalog_actions_unconfirmed"));
  const refreshActions = elements.find(el => el.textContent === "update_management.setup.catalog_refresh_actions");
  await refreshActions.onclick();
  assert.ok(elements.find(el => el.textContent?.includes("update_management.setup.catalog_actions_verified · #908/1")));
  assert.ok(elements.find(el => el.href === "https://github.com/old-user/public-stage/actions/runs/908"));
  assert.equal(calls.filter(call => call.options.body?.action === "check-actions").length, 2);
  const stageLabel = "update_management.setup.catalog_stage_verified";
  assert.ok(!elements.some(el => el.tag === "button" && el.textContent === stageLabel));
  assert.equal(sourceDraft.revision, 1);
  const discardSource = elements.find(
    el => el.tag === "button" && el.textContent === "update_management.setup.catalog_discard_draft"
  );
  await discardSource.onclick();
  assert.equal(sourceDraft.draft, null);
  assert.equal(field.value, "old-user/widget", "source drafts do not mutate the running production selection");
  const restore = elements.find(el => el.dataset.setupAction === "restore");
  assert.equal(restore.disabled, false);
  restore.onclick();
  await new Promise(resolve => setImmediate(resolve));
  const submit = calls.filter(call => call.url === "/api/admin/system/updates/setup");
  assert.equal(submit.length, 1);
  assert.equal(submit[0].options.body.action, "restore");
  assert.equal(submit[0].options.body.repository, "old-user/widget");
  assert.equal(submit[0].options.body.restoreRevision, 7);
  assert.match(submit[0].options.body.requestId, /^[0-9a-f]{32}$/);
  assert.equal(submit[0].options.body.confirm, "PRODUCTION_SETUP");
  sourceDraft = {
    ...sourceDraft,
    revision: 3,
    draft: { repository: repositories[0], source: "active", mainSha: "a".repeat(40), stale: false },
    transition: { ...sourceDraft.transition, canStage: true, canCheckActions: false, releasePolicyReason: null }
  };
  catalog.ontoggle();
  await new Promise(resolve => setImmediate(resolve));
  const verified = elements.find(el => el.tag === "button" && el.textContent === stageLabel);
  assert.ok(verified);
  await verified.onclick();
  const staged = calls.filter(call => call.url === "/api/admin/system/updates/setup").at(-1);
  assert.equal(staged.options.body.action, "stage");
  assert.equal(staged.options.body.repository, repositories[0].repository);
  assert.equal(staged.options.body.sourceRevision, 3);
  assert.equal(staged.options.body.confirm, "PRODUCTION_SETUP");
  assert.equal(
    calls.some(call => /\/(deploy|ci)$/.test(call.url)),
    false
  );
  dispose();
});
