<?php
declare(strict_types=1);
// Fixed host binding: the browser never supplies executable paths, secrets or shell commands.
require_once __DIR__.'/lb-a.php';
require_once __DIR__.'/vps-host-common.php';
function lbPanelRead(string $file): array {
    $v=json_decode(@file_get_contents($file) ?: '{}', true);
    return is_array($v) ? $v : [];
}
function lbPanelJob(array $job): array {
    if(in_array($job['status'] ?? '', ['queued','running'],true) &&
        time()-strtotime($job['createdAt'] ?? '')>30 && !lbPanelAlive($job)) {
        $job['status']='failed'; $job['error']='worker_interrupted';
    }
    return $job;
}
function lbPanelAlive(array $job): bool {
    $pid=$job['pid'] ?? 0;
    if(!is_int($pid) || $pid<1) return false;
    $cmd=@file_get_contents('/proc/'.$pid.'/cmdline') ?: '';
    return strpos($cmd,'--worker')!==false && strpos($cmd,$job['id'] ?? 'invalid')!==false;
}
function lbPanelRevision(array $c): string { return hash('sha256', json_encode($c)); }
function lbPanelPayload(string $encoded): array {
    if (strlen($encoded)>2048 || !preg_match('/^[A-Za-z0-9_-]+$/', $encoded)) throw new RuntimeException('invalid_payload');
    $raw=base64_decode(strtr($encoded, '-_', '+/'), true);
    $v=json_decode($raw ?: '', true);
    if (!is_array($v) || !in_array($v['action'] ?? '', ['enable','disable','drain','resume','sync'], true) ||
        !preg_match('/^[a-f0-9]{64}$/', $v['revision'] ?? '') ||
        array_diff(array_keys($v), ['action','revision','node','primary']) ||
        (in_array($v['action'], ['drain','resume'], true) && !in_array($v['node'] ?? '', ['a','b'], true)) ||
        ($v['action']==='disable' && !in_array($v['primary'] ?? '', ['a','b'], true)))
        throw new RuntimeException('invalid_payload');
    return $v;
}
function lbPanelStatus(string $path): array {
    if (!is_file($path)) return ['available'=>true,'configured'=>false,'reason'=>'manifest_missing','nodes'=>[],'history'=>[]];
    $c=lbValidate(lbPanelRead($path));
    $state=lbPanelRead($c['stateDir'].'/status.json');
    $age=time()-strtotime($state['checkedAt'] ?? '1970-01-01');
    $pid=trim(@file_get_contents($c['stateDir'].'/nginx.pid') ?: '');
    $active=preg_match('/^[0-9]+$/', $pid) && is_dir('/proc/'.$pid);
    $fresh=$active && $age>=0 && $age<=10;
    if($fresh) {
        try {
            $actual=lbCommand(['curl','--silent','--fail','--max-time','1','--unix-socket',
                $c['stateDir'].'/control.sock','http://localhost/membership']);
            $fresh=trim($actual)===hash('sha256',json_encode([$c['nodes'],$state['ready'] ?? []]));
        } catch(Throwable $e) { $fresh=false; }
    }
    $nodes=[];
    foreach ($c['nodes'] as $id=>$n) $nodes[]=[
        'id'=>$id,'port'=>$n['port'],'sha'=>$n['sha'],'version'=>$n['version'],
        'excluded'=>!empty($n['excluded']), 'ready'=>$state['probes'][$id] ?? $state['ready'][$id] ?? null,
        'routed'=>$fresh ? ($state['ready'][$id] ?? false) : false
    ];
    $history=[];
    foreach (array_reverse(glob($c['stateDir'].'/panel-job-*.json') ?: []) as $file) {
        $v=lbPanelJob(lbPanelRead($file));
        if ($v) $history[]=array_intersect_key($v,array_flip(['id','action','node','status','createdAt','finishedAt','error']));
        if(count($history)>=20) break;
    }
    return ['available'=>true,'configured'=>true,'scope'=>$c['environment'],'mode'=>($c['enabled'] ?? true) ? 'balanced' : 'single',
        'primary'=>$c['primary'] ?? 'a','revision'=>lbPanelRevision($c),'checkedAt'=>$state['checkedAt'] ?? null,
        'controllerFresh'=>$fresh,'proxyActive'=>$active,'nodes'=>$nodes,'history'=>$history,
        'job'=>lbPanelJob(lbPanelRead($c['stateDir'].'/panel-current.json')) ?: null];
}
function lbPanelRequest(string $path, string $encoded): array {
    $managed=lbPanelRead('/var/lib/' . VF_FLEET . '/primary/profile.json');
    if(!empty($managed['ingressActive']))throw new RuntimeException('managed_fleet_active');
    $payload=lbPanelPayload($encoded);
    $c=lbValidate(lbPanelRead($path));
    $guard=fopen($c['stateDir'].'/panel.lock','c');
    if (!$guard || !flock($guard, LOCK_EX|LOCK_NB)) throw new RuntimeException('controller_busy');
    try {
        $current=lbPanelRead($c['stateDir'].'/panel-current.json');
        if(in_array($current['status'] ?? '', ['queued','running'],true)) {
            $age=time()-strtotime($current['createdAt']);
            if($age<30 || lbPanelAlive($current)) throw new RuntimeException('controller_busy');
        }
        if(lbPanelRevision($c)!==$payload['revision']) throw new RuntimeException('revision_conflict');
        $status=lbPanelStatus($path);
        if(!$status['controllerFresh']) throw new RuntimeException('controller_not_running');
        $id=sprintf('%020d', (int)(microtime(true)*1000000)).'-'.bin2hex(random_bytes(4));
        $job=['id'=>$id,'action'=>$payload['action'],'node'=>$payload['node'] ?? $payload['primary'] ?? '',
            'status'=>'queued','createdAt'=>gmdate('c'),'payload'=>$payload];
        lbAtomic($c['stateDir'].'/panel-current.json',json_encode($job));
        lbAtomic($c['stateDir'].'/panel-job-'.$id.'.json',json_encode($job));
        $cmd=implode(' ',array_map('escapeshellarg',['php',__FILE__,'--worker',$id]));
        exec($cmd.' </dev/null >>'.escapeshellarg($c['stateDir'].'/panel.log').' 2>&1 &');
        return ['accepted'=>true,'job'=>array_intersect_key($job,array_flip(['id','action','node','status','createdAt']))];
    } finally { flock($guard,LOCK_UN); fclose($guard); }
}
function lbPanelWorker(string $path, string $id): void {
    if(!preg_match('/^[0-9]{20}-[a-f0-9]{8}$/',$id)) throw new RuntimeException('invalid_job');
    $c=lbValidate(lbPanelRead($path));
    $guard=fopen($c['stateDir'].'/panel.lock','c');
    if(!$guard || !flock($guard,LOCK_EX)) throw new RuntimeException('controller_busy');
    $job=lbPanelRead($c['stateDir'].'/panel-current.json');
    if(($job['id'] ?? '')!==$id) { fclose($guard); return; }
    $job['pid']=getmypid(); $job['status']='running';
    $save=function() use (&$job,$c) {
        lbAtomic($c['stateDir'].'/panel-current.json',json_encode($job));
        lbAtomic($c['stateDir'].'/panel-job-'.$job['id'].'.json',json_encode($job));
    };
    $save();
    try {
        $v=$job['payload'];
        if(lbPanelRevision(lbValidate(lbPanelRead($path)))!==$v['revision']) throw new RuntimeException('revision_conflict');
        $args=[__DIR__.'/lb-a.php',$path,$v['action']];
        if(in_array($v['action'], ['enable','disable'],true)) $args[2]='mode';
        if($v['action']==='enable') array_push($args,'balanced','a',$v['revision']);
        elseif($v['action']==='disable') array_push($args,'single',$v['primary'],$v['revision']);
        elseif(in_array($v['action'],['drain','resume'],true)) array_push($args,$v['node'],$v['revision']);
        elseif($v['action']==='sync') array_push($args,$v['revision']);
        ob_start();
        try { lbMain($args); } finally { ob_end_clean(); }
        $job['status']='success';
    } catch(Throwable $e) { $job['status']='failed'; $job['error']=preg_replace('/[^a-zA-Z0-9_:-]/','_',substr($e->getMessage(),0,160)); }
    unset($job['payload']); $job['finishedAt']=gmdate('c'); $save();
    foreach(array_slice(glob($c['stateDir'].'/panel-job-*.json') ?: [],0,-100) as $old) unlink($old);
    flock($guard,LOCK_UN); fclose($guard);
}
function lbPanelDispatch(string $command): array {
    $path='/www/server/app-update/load-balancer.json';
    if($command==='lb-status') return lbPanelStatus($path);
    if(preg_match('/^lb-control ([A-Za-z0-9_-]{1,2048})$/',$command,$m)) return lbPanelRequest($path,$m[1]);
    throw new RuntimeException('command_not_allowed');
}
if(realpath($argv[0] ?? '')===__FILE__ && ($argv[1] ?? '')==='--worker') {
    lbPanelWorker('/www/server/app-update/load-balancer.json',$argv[2] ?? '');
}
