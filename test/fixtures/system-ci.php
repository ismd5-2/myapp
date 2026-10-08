<?php
require "scripts/system-ci.php";
$sha = str_repeat("a", 40);
$run = ["id"=>12, "head_sha"=>str_repeat("b",40), "head_branch"=>"main",
 "path"=>".github/workflows/full-ci.yml", "display_title"=>"Full CI ".$sha,
 "event"=>"workflow_dispatch", "status"=>"completed", "conclusion"=>"success"];
function must($value) { if (!$value) throw new RuntimeException("assertion_failed"); }
must(systemCiNormalize([$run], $sha)["conclusion"] === "success");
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
echo "host CI assertions passed";
