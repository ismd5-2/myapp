"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const root = path.join(__dirname, "../..");
const fixture = String.raw`
require 'scripts/production-updates.php';
putenv('UPDATE_GITHUB_REPOSITORY=issbase64/myapp');
$run = ['repository'=>['id'=>1414460988], 'id'=>123, 'run_attempt'=>2,
    'path'=>'.github/workflows/ci.yml', 'head_sha'=>str_repeat('a',40),
    'event'=>'pull_request', 'head_branch'=>'feature/ci-progress',
    'status'=>'completed', 'conclusion'=>'failure', 'created_at'=>'2026-12-05T10:00:00Z',
    'run_started_at'=>'2026-12-05T10:01:00Z', 'updated_at'=>'2026-12-05T10:03:00Z'];
$job = ['id'=>7, 'run_id'=>123, 'run_attempt'=>2, 'head_sha'=>$run['head_sha'],
    'name'=>'Focused unit checks', 'labels'=>['ubuntu-24.04'], 'runner_name'=>'private-runner-name',
    'status'=>'completed', 'conclusion'=>'failure', 'started_at'=>'2026-12-05T10:01:00Z',
    'completed_at'=>'2026-12-05T10:03:00Z',
    'check_run_url'=>'https://api.github.com/repos/issbase64/myapp/check-runs/7',
    'steps'=>[
        ['number'=>1,'name'=>'Checkout source','status'=>'completed','conclusion'=>'success'],
        ['number'=>2,'name'=>'Run focused unit tests','status'=>'completed','conclusion'=>'failure',
            'started_at'=>'2026-12-05T10:01:05Z','completed_at'=>'2026-12-05T10:02:55Z'],
        ['number'=>3,'name'=>'Upload diagnostics','status'=>'completed','conclusion'=>'success']
    ]];
$jobs = [$job];
$annotations = [];
$calls = [];
$denied = false;
$total = null;
$api = function ($step, $path) use (&$run, &$jobs, &$annotations, &$calls, &$denied, &$total) {
    $calls[] = $path;
    if ($path === '') return ['id'=>1414460988,'private'=>true,
        'full_name'=>'issbase64/myapp','default_branch'=>'main'];
    if ($path === '/actions/runs/123/attempts/2') return $run;
    if ($path === '/actions/runs/123/attempts/2/jobs?per_page=100')
        return ['total_count'=>$total ?? count($jobs),'jobs'=>$jobs];
    if (preg_match('~^/check-runs/[1-9][0-9]*/annotations\?per_page=30$~D', $path)) {
        if ($denied) throw new ProductionUpdateFailure('read_ci_annotations','github_permission_denied',403);
        return $annotations;
    }
    throw new RuntimeException('Unexpected fixture request: '.$path);
};
`;
function php(body) {
  const out = spawnSync("php", ["-r", fixture + body], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 512 * 1024
  });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stderr, "");
  return JSON.parse(out.stdout);
}
test("host CI progress preserves exact names, failed step and sanitized assertion diagnostics after cleanup", () => {
  const out = php(String.raw`
$annotations = [
    ['annotation_level'=>'warning','message'=>'Unrelated warning'],
    ['annotation_level'=>'failure','message'=>'Process completed with exit code 1.'],
    ['annotation_level'=>'failure','title'=>'Login assertion','path'=>'test/login.test.js','start_line'=>184,
        'message'=>"\x1b[31mExpected HTTP 401, got 500.\x1b[0m\nAuthorization: Bearer ".'ghp_'.str_repeat('a',40)]
];
$jobs[] = array_replace($job, ['id'=>8,'status'=>'in_progress','conclusion'=>null,
    'steps'=>[['number'=>4,'name'=>'Install dependencies','status'=>'in_progress','conclusion'=>null]]]);
$jobs[] = array_replace($job, ['id'=>9,'run_attempt'=>1]);
$jobs[] = array_replace($job, ['id'=>10,'head_sha'=>str_repeat('b',40)]);
$jobs[] = $job;
echo json_encode(['data'=>ciEconomyJobs(123,2,$api),'run'=>ciEconomyExactRun(123,2,$api)['run'],'calls'=>$calls]);
`);
  const { data, run, calls } = out;
  assert.equal(data.jobs.length, 2);
  assert.equal(data.totalJobs, 5);
  assert.equal(data.truncated, true);
  assert.ok(Number.isFinite(Date.parse(data.checkedAt)));
  assert.equal(run.event, "pull_request");
  assert.equal(run.branch, "feature/ci-progress");
  assert.equal(data.jobs[0].name, "Focused unit checks");
  assert.equal(data.jobs[0].failedStep.number, 2);
  assert.equal(data.jobs[0].failedStep.name, "Run focused unit tests");
  assert.equal(data.jobs[0].failedStep.finishedAt, "2026-12-05T10:02:55Z");
  assert.equal(data.jobs[0].steps[2].conclusion, "success");
  assert.equal(data.jobs[0].errors[0].message, "Expected HTTP 401, got 500.\n[redacted]");
  assert.equal(data.jobs[0].errors[0].path, "test/login.test.js");
  assert.equal(data.jobs[0].errors[0].line, 184);
  assert.equal(data.jobs[0].errors[0].source, "annotation");
  assert.equal(data.jobs[0].diagnosticsUnavailable, false);
  assert.equal(data.jobs[1].activeStep, 4);
  assert.equal(data.jobs[1].steps[0].name, "Install dependencies");
  assert.equal(calls.filter(p => p.includes("/annotations")).length, 1);
  assert.doesNotMatch(JSON.stringify(data), /private-runner-name|ghp_|Bearer|\u001b|check_run_url/);
});
test("host CI diagnostics reject external check URLs and degrade cleanly when Checks access is denied", () => {
  const out = php(String.raw`
$denied = true;
$jobs = [
    array_replace($job, ['id'=>6,'check_run_url'=>'https://api.github.com/repos/another/repo/check-runs/6']),
    $job,
    array_replace($job, ['id'=>8,'check_run_url'=>'https://api.github.com/repos/issbase64/myapp/check-runs/8'])
];
echo json_encode(['data'=>ciEconomyJobs(123,2,$api),'calls'=>$calls]);
`);
  assert.equal(out.data.jobs.length, 3);
  assert.ok(out.data.jobs.every(j => j.conclusion === "failure" && j.failedStep.number === 2));
  assert.ok(out.data.jobs.every(j => j.diagnosticsUnavailable && j.errors.length === 0));
  assert.deepEqual(
    out.calls.filter(p => p.includes("/annotations")),
    ["/check-runs/7/annotations?per_page=30"]
  );
});
test("host annotation reads and returned errors stay bounded across many failures", () => {
  const out = php(String.raw`
$jobs = [];
for ($i=1; $i<=6; $i++) $jobs[] = array_replace($job, ['id'=>$i,
    'check_run_url'=>'https://api.github.com/repos/issbase64/myapp/check-runs/'.$i]);
for ($i=1; $i<=20; $i++) $annotations[] = ['annotation_level'=>'failure',
    'title'=>'Assertion '.$i,'message'=>'Expected value did not match actual value '.$i];
echo json_encode(['data'=>ciEconomyJobs(123,2,$api),'calls'=>$calls]);
`);
  assert.equal(out.calls.filter(p => p.includes("/annotations")).length, 4);
  assert.ok(out.data.jobs.slice(0, 4).every(j => j.errors.length === 8 && !j.diagnosticsUnavailable));
  assert.ok(out.data.jobs.slice(4).every(j => j.errors.length === 0 && j.diagnosticsUnavailable));
  assert.ok(out.data.jobs.every(j => j.failedStep.number === 2));
});
test("large CI matrices fit the host transport without dropping job counts or failed-step identity", () => {
  const out = php(String.raw`
$jobs = [];
for ($i=1; $i<=100; $i++) {
    $steps = [];
    for ($number=1; $number<=125; $number++) $steps[] = [
        'number'=>$number,'name'=>str_repeat('kiểm thử ',30),'status'=>'completed',
        'conclusion'=>$number === 124 ? 'failure' : 'success',
        'started_at'=>'2026-12-05T10:01:00Z','completed_at'=>'2026-12-05T10:02:00Z'
    ];
    $jobs[] = array_replace($job, ['id'=>$i,'name'=>str_repeat('Công việc ',30),
        'steps'=>$steps,'check_run_url'=>'']);
}
$data = ciEconomyJobs(123,2,$api);
$raw = json_encode($data);
echo json_encode(['bytes'=>strlen($raw),'count'=>count($data['jobs']),'total'=>$data['totalJobs'],
    'truncated'=>$data['truncated'],'jobs'=>array_map(fn($j)=>[
        'totalSteps'=>$j['totalSteps'],'stepsTruncated'=>$j['stepsTruncated'],
        'steps'=>count($j['steps']),'failed'=>$j['failedStep']['number']
    ],$data['jobs'])]);
`);
  assert.ok(out.bytes < 230000, String(out.bytes));
  assert.equal(out.count, 100);
  assert.equal(out.total, 100);
  assert.equal(out.truncated, false);
  assert.ok(out.jobs.every(j => j.totalSteps === 125 && j.stepsTruncated && j.failed === 124));
  assert.ok(out.jobs.every(j => j.steps > 0));
});
test("host CI rejects a stale attempt before reading jobs and sanitizes multiline private-key errors", () => {
  const out = php(String.raw`
$run['run_attempt'] = 1;
$reason = '';
try { ciEconomyJobs(123,2,$api); } catch (RuntimeException $error) { $reason = $error->getMessage(); }
$text = ciEconomyText("Build error\n-----BEGIN PRIVATE KEY-----\nprivate-material\n-----END PRIVATE KEY-----\npostgres://u:p@db\npassword=hidden",1200);
echo json_encode(['reason'=>$reason,'calls'=>$calls,'text'=>$text]);
`);
  assert.equal(out.reason, "github_request_invalid");
  assert.equal(out.calls.some(p => p.includes("/jobs")), false);
  assert.doesNotMatch(out.text, /private-material|u:p|hidden/);
  assert.match(out.text, /Build error/);
});
