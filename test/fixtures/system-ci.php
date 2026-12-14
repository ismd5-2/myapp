<?php
// Standalone invocation must never use the host production evidence/cache path.
if (!getenv('SYSTEM_CI_STATE_FILE')) {
    $fixtureDir = sys_get_temp_dir() . '/system-ci-fixture-' . bin2hex(random_bytes(8));
    mkdir($fixtureDir, 0700, true);
    putenv('SYSTEM_CI_STATE_FILE=' . $fixtureDir . '/ci.json');
    register_shutdown_function(static function() use ($fixtureDir): void {
        foreach (glob($fixtureDir . '/*') ?: [] as $file) unlink($file);
        rmdir($fixtureDir);
    });
}
require "scripts/system-ci.php";
$sha = str_repeat("a", 40);
$run = ["id"=>12, "head_sha"=>str_repeat("b",40), "head_branch"=>"main",
 "repository"=>["id"=>PRODUCTION_REPOSITORY_ID],
 "path"=>".github/workflows/full-ci.yml", "display_title"=>"Full CI ".$sha,
 "event"=>"workflow_dispatch", "status"=>"completed", "conclusion"=>"success"];
function must($value) { if (!$value) throw new RuntimeException("assertion_failed"); }
must(systemCiNormalize([$run], $sha)["conclusion"] === "success");
must(systemCiNormalize([$run], $sha, source: ['repository'=>'fixture-owner/widget','repositoryId'=>987654321])['status'] === 'not_run');
must(systemCiNormalize([array_merge($run, ["display_title"=>"Full CI ".str_repeat("b",40)])], $sha)["status"] === "not_run");
must(systemCiNormalize([array_merge($run, ["event"=>"pull_request"])], $sha)["status"] === "not_run");
$pending=["sha"=>$sha,"requestedAt"=>100,"previousRunId"=>12];
must(systemCiNormalize([$run],$sha,$pending,110)["status"] === "requested");
must(systemCiNormalize([$run],$sha,$pending,230)["status"] === "unknown");
must(systemCiNormalize([$run],$sha,$pending,110)["conclusion"] === null);
$next=array_merge($run,["id"=>13,"status"=>"in_progress","conclusion"=>"success"]);
must(systemCiNormalize([$next],$sha,$pending,110)["conclusion"] === null);
$calls=[];
$api=function($path,$body=null) use (&$calls,$run,$sha) {
 $calls[]=[$path,$body];
 if ($body) {
  must($path === "/actions/workflows/full-ci.yml/dispatches");
  must($body === ["ref"=>"main","inputs"=>["sha"=>$sha,"production"=>true]]);
  return [];
 }
 return ["workflow_runs"=>[$run]];
};
$first=systemCiDispatch($sha,$api);
$second=systemCiDispatch($sha,$api);
must($first["started"] === true && $second["started"] === false);
must(count(array_filter($calls,fn($c)=>$c[1] !== null)) === 1);
must(systemCiStatus($sha,true,$api)["status"] === "requested");
must(systemCiStatus(str_repeat("c",40),true,$api)["status"] === "not_run");
$missing=systemCiStatus($sha,true,function() { throw new RuntimeException("github_evidence_token_missing"); });
must($missing["available"] === false && $missing["reason"] === "token_missing");
try { systemCiDispatch("main",$api); must(false); } catch (RuntimeException $e) { must($e->getMessage()==="invalid_target"); }
// An uncertain HTTP response keeps a reservation and cannot immediately dispatch again.
systemCiWrite([]);
$fail=function($path,$body=null) use ($run) {
 if ($body) throw new RuntimeException("timeout");
 return ["workflow_runs"=>[$run]];
};
try { systemCiDispatch($sha,$fail); must(false); } catch (RuntimeException $e) { must($e->getMessage()==="full_ci_dispatch_unconfirmed"); }
must(systemCiDispatch($sha,$api)["started"] === false);
systemCiWrite([]);
$failed = array_merge($run, ['conclusion'=>'failure', 'run_attempt'=>2]);
$detailApi = function($path) use ($failed) {
 if (str_contains($path, '/jobs?')) {
  must(in_array($path, ['/actions/runs/12/attempts/2/jobs?per_page=100',
      '/actions/runs/12/jobs?filter=all&per_page=100'], true));
  return ['jobs'=>[
   ['run_id'=>12,'run_attempt'=>1,'id'=>99,'name'=>'Old attempt','conclusion'=>'failure'],
   ['run_id'=>12,'run_attempt'=>2,'id'=>100,'name'=>'Full regression checks','conclusion'=>'failure',
    'steps'=>[['name'=>'Run full checks','conclusion'=>'failure'],['name'=>'Cleanup','conclusion'=>'success']]]
  ]];
 }
 return ['workflow_runs'=>[$failed]];
};
$details=systemCiStatus($sha,true,$detailApi);
must($details['conclusion']==='failure' && count($details['failures'])===1);
must($details['failures'][0]['step']==='Run full checks');
must($details['failures'][0]['url']==='https://github.com/sample-team/widget/actions/runs/12/job/100');
must(systemCiStatus($sha,false,$detailApi)['failures']===$details['failures']);
$unavailable=systemCiStatus($sha,true,function($path) use ($failed) {
 if(str_contains($path,'/jobs?')) throw new RuntimeException('private API error');
 return ['workflow_runs'=>[$failed]];
});
must($unavailable['conclusion']==='failure' && $unavailable['failureDetailsUnavailable']===true);
must(systemCiPreserveFailures(systemCiNormalize([$run],$sha),$details)['conclusion']==='success');
must(!isset(systemCiPreserveFailures(systemCiNormalize([$run],$sha),$details)['failures']));
$pendingResult=systemCiPreserveFailures(systemCiNormalize([$failed],$sha,['sha'=>$sha,'requestedAt'=>time(),'previousRunId'=>12]),$details);
must($pendingResult['status']==='requested' && !isset($pendingResult['failures']));
$bounded=systemCiFailures(systemCiNormalize([$failed],$sha),function() {
 return ['jobs'=>[['run_id'=>12,'run_attempt'=>2,'id'=>100,'name'=>str_repeat('ễ',300).'\n','conclusion'=>'failure']]];
});
must($bounded['failures'][0]['job']===str_repeat('ễ',240));
must(json_encode($bounded)!==false);
// The activated repository wins over a stale environment or staged candidate.
$active = ['activeRepository'=>'old-user/widget', 'activeRepositoryId'=>PRODUCTION_REPOSITORY_ID,
           'repository'=>'future-owner/widget', 'status'=>'checking'];
must(releaseEvidenceSelectRepository($active, 'previous-user/widget')==='old-user/widget');
must(releaseEvidenceSelectRepository($active, 'other/repo')==='old-user/widget');
must(releaseEvidenceSelectRepository(['activeRepository'=>'other/repo', 'activeRepositoryId'=>123], 'old-user/widget')==='old-user/widget');
must(releaseEvidenceSelectRepository([], 'previous-user/widget')==='previous-user/widget');
must(releaseEvidenceSelectRepository([], 'future-owner/widget')==='future-owner/widget');
// A cache is keyed by the currently configured repository; a pre-transfer
// cache written for a different repository can never provide a PASS for this one.
putenv('UPDATE_GITHUB_REPOSITORY=former-dev/widget');
systemCiWrite(['sha'=>$sha,'fetchedAt'=>time()]);
must(systemCiRead()['repository']==='former-dev/widget');
must(systemCiRead(['repository'=>'former-dev/widget','repositoryId'=>987654321])===[]);
// Simulate bytes actually written by the previous version, not the new normalizing writer.
file_put_contents(systemCiFile(),json_encode(['repository'=>'former-dev/widget',
 'sha'=>$sha,'fetchedAt'=>time(),'requestedAt'=>time(),'previousRunId'=>999,
 'result'=>['available'=>true,'sha'=>$sha,'status'=>'completed','conclusion'=>'success']]));
putenv('UPDATE_GITHUB_REPOSITORY=previous-user/widget');
must(systemCiRead()===[]);
$readCount=0;
$newStatus=systemCiStatus($sha,false,function() use (&$readCount) {
 $readCount++;
 return ['workflow_runs'=>[]];
});
must($newStatus['status']==='not_run' && $readCount===1);
must(systemCiRead()['repository']==='previous-user/widget');
file_put_contents(systemCiFile(),json_encode(['sha'=>$sha,'fetchedAt'=>time(),
 'result'=>['available'=>true,'sha'=>$sha,'status'=>'completed','conclusion'=>'success']]));
must(systemCiRead()===[]);
$progress = systemCiJobs(systemCiNormalize([$next], $sha), function() {
 return ['jobs'=>[
  ['run_id'=>13,'run_attempt'=>1,'id'=>201,'name'=>'Regression','status'=>'in_progress',
   'steps'=>[['number'=>7,'name'=>'Run full checks','status'=>'in_progress','started_at'=>'2026-10-11T00:00:00Z']]],
  ['run_id'=>13,'run_attempt'=>2,'id'=>202,'name'=>'Wrong attempt']
 ]];
});
must(count($progress['jobs'])===1 && $progress['jobs'][0]['steps'][0]['status']==='in_progress');
must($progress['jobs'][0]['steps'][0]['number']===7);
$down=systemCiJobs($progress,function(){throw new RuntimeException('private error');});
must($down['jobDetailsUnavailable']===true && $down['status']==='in_progress');
// Same-SHA retries reserve a new attempt of the exact failed run, and keep prior passes.
systemCiWrite([]);
$failedLatest = array_merge($failed, ['created_at'=>gmdate('c'), 'updated_at'=>gmdate('c'), 'head_sha'=>$sha]);
$calls = [];
$retryApi = static function ($path, $body = null) use ($failedLatest, &$calls) {
    if ($body !== null) {
        $calls[] = [$path, $body];
        return [];
    }
    if (str_contains($path, '/jobs?')) return ['jobs'=>[]];
    return ['workflow_runs'=>[$failedLatest]];
};
must(systemCiDispatch($sha, $retryApi, 12, 2)['started'] === true);
must(systemCiDispatch($sha, $retryApi, 12, 2)['started'] === false);
must($calls === [['/actions/runs/12/rerun-failed-jobs', ['enable_debug_logging'=>false]]]);
$nextAttempt = array_merge($failedLatest, ['run_attempt'=>3,'conclusion'=>'success']);
must(systemCiNormalize([$nextAttempt], $sha, systemCiRead())['conclusion'] === 'success');
$kept = systemCiJobs(systemCiNormalize([$nextAttempt], $sha), static fn() => [
    'jobs'=>[
        ['run_id'=>12,'run_attempt'=>1,'id'=>50,'name'=>'Release','conclusion'=>'success'],
        ['run_id'=>12,'run_attempt'=>2,'id'=>51,'name'=>'Browser','conclusion'=>'failure'],
        ['run_id'=>12,'run_attempt'=>3,'id'=>52,'name'=>'Browser','conclusion'=>'success']
    ]
]);
must(array_column($kept['jobs'], 'id') === [50, 52]);

// A corrected, deployed SHA requires a different run. Only a listed, recent failure can seed it.
systemCiWrite([]);
$corrected = str_repeat('c', 40);
must(systemCiStatus($corrected, true, $retryApi)['previousFailure'] === ['runId'=>12, 'attempt'=>2, 'sha'=>$sha]);
try {
    systemCiDispatch($corrected, $retryApi, 13, 2);
    must(false);
} catch (RuntimeException $e) { must($e->getMessage() === 'full_ci_retry_stale'); }
must(systemCiDispatch($corrected, $retryApi, 12, 2)['started'] === true);
must($calls[1] === ['/actions/workflows/full-ci.yml/dispatches', [
    'ref'=>'main', 'inputs'=>['sha'=>$corrected, 'production'=>true, 'resume_run'=>'12']
]]);
echo "host CI assertions passed";
