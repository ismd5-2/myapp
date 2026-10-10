<?php
// Explicit cross-host staging acceptance, separate from Full CI. Requires the disposable project prepared by the runbook.
require __DIR__.'/../../scripts/lb-a.php';
function check($ok, $message) { if (!$ok) throw new RuntimeException($message); }
function waitStage($fn, $seconds=30) {
    $deadline=microtime(true)+$seconds;
    while (!$fn()) { if (microtime(true)>$deadline) throw new RuntimeException('staging_wait_timeout'); usleep(200000); }
}
function httpStage($base,$path,$method='GET',$body=null,$cookie='',$csrf='', $extra=[]) {
    $headers=['Content-Type: application/json'];
    if ($cookie) $headers[]='Cookie: '.$cookie;
    if ($csrf) $headers[]='X-CSRF-Token: '.$csrf;
    $headers=array_merge($headers,$extra);
    $opts=['http'=>['method'=>$method,'header'=>implode("\r\n",$headers),'ignore_errors'=>true,'timeout'=>8,'follow_location'=>0],
           'ssl'=>['verify_peer'=>false,'verify_peer_name'=>false]];
    if ($body!==null) $opts['http']['content']=json_encode($body);
    $text=@file_get_contents($base.$path,false,stream_context_create($opts));
    $responseHeaders=$http_response_header ?? [];
    preg_match('/\s(\d{3})\s/',$responseHeaders[0] ?? '',$m);
    return ['status'=>(int)($m[1] ?? 0),'body'=>$text,'json'=>json_decode($text ?: '',true),'headers'=>$responseHeaders];
}
function csrfStage($base,$token='') {
    $r=httpStage($base,'/api/system/csrf-token');
    check($r['status']===200,'csrf_failed: '.$r['status']);
    $csrf=$r['json']['data']['csrfToken'];
    return [$csrf, 'csrf_token='.$csrf.($token?'; auth_token='.$token:'')];
}
function fixtureStage($c, $action, $args=[]) {
    $root=dirname(__DIR__,2);
    $out=lbCommand(array_merge(['docker','run','--rm','--user','0','--network','quangit-r8-multi_default',
      '--add-host','mongo:172.30.89.1','--add-host','redis:172.30.89.1','--memory=256m','--cpus=.5','--env-file',$c['envFile'],
      '-e','MONGO_URI=mongodb://mongo:27017/app_lb_a','-e','REDIS_URL=redis://redis:6379','-e','REDIS_PREFIX=lb-a',
      '-e','CACHE_DRIVER=redis','-e','REALTIME_DRIVER=redis','-e','ADDON_SHARED_STORAGE=true',
      '-e','ADDON_ROOT=/tmp/r8-fixture-addons','-e','CLUSTER_EXPECTED_NODES=2',
      '-e','STORAGE_SHARED_LOCAL=true','-e','CUSTOM_ASSETS_SHARED=true',
      '-v',$root.':'.$root.':ro','-w',$root,'--entrypoint','node',$c['nodes']['a']['image'],
      'test/helpers/lb-a-fixture.js',$action],$args));
    check(preg_match('/R8_RESULT=(.+)/',$out,$m)===1,'fixture_result_missing');
    return json_decode($m[1],true);
}
function configStage($path, $fn) {
    $c=json_decode(file_get_contents($path),true);
    $lock=fopen($c['stateDir'].'/controller.lock','c');
    flock($lock,LOCK_EX);
    try { $c=json_decode(file_get_contents($path),true); $fn($c); lbSave($path,$c); }
    finally { flock($lock,LOCK_UN); fclose($lock); }
}
$path=$argv[1] ?? '';
$c=lbValidate(json_decode(file_get_contents($path),true));
check($c['environment']==='staging' && $c['project']==='quangit-r8-multi' && !empty($c['nodes']['b']['dockerHost']),'disposable_staging_project_required');
check(preg_match('~^[^ ]+ /tmp/r8-multi-shared nfs4? ~m',file_get_contents('/proc/mounts'))===1,'verified_cross_host_NFS_mount_required');
$root=dirname(__DIR__,2);
$base='http://127.0.0.1:'.$c['port'];
$s=$c['stateDir'];
$fixtureLog=file_get_contents($argv[2] ?? '/tmp/r8-fixture-seed.log');
check(preg_match('/R8_RESULT=(.+)/',$fixtureLog,$match)===1,'seed_fixture_first');
$f=json_decode($match[1],true);
$pass=[];
$report=function($message) use (&$pass) { $pass[]=$message; echo 'PASS: '.$message."\n"; };
try {
    waitStage(function()use($c){return lbProbe($c['nodes']['a'])&&lbProbe($c['nodes']['b']);});
    lbCommand(["php",$root."/scripts/lb-a.php",$path,"sync"]);
    $seen=[];
    for($i=0;$i<8;$i++) {
        $r=httpStage($base,'/api/system/health');
        check($r['status']===200,'balanced_health_failed');
        $seen[$r['json']['node']['label']]=true;
    }
    check(count($seen)===2,'HTTP_not_balanced');
    foreach(['a','b'] as $id) {
        $node='http://127.0.0.1:'.$c['nodes'][$id]['port'];
        $r=httpStage($node,'/api/auth/me','GET',null,'auth_token='.$f['token']);
        check($r['status']===200 && $r['json']['data']['user']['email']==='lb-admin@example.invalid','cross_node_auth_failed');
    }
    for($i=0;$i<6;$i++)check(httpStage($base,'/api/auth/me','GET',null,'auth_token='.$f['token'])['status']===200,'balanced_auth_failed');
    $report('HTTP balances both nodes; same Mongo-backed session authorizes A/B and LB');
    [$csrf,$cookie]=csrfStage('http://127.0.0.1:13001',$f['token']);
    $png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8n0AAAAASUVORK5CYII=';
    $upload=httpStage('http://127.0.0.1:13001','/api/auth/avatar','POST',['data'=>'data:image/png;base64,'.$png],$cookie,$csrf);
    check($upload['status']===200,'upload_A_failed: '.$upload['body']);
    $url=$upload['json']['data']['user']['avatar'];
    check(httpStage('http://127.0.0.1:13002',$url)['body']===base64_decode($png),'upload_A_read_B_mismatch');
    $report('HTTP avatar upload at A reads identical bytes at B from verified cross-host shared filesystem');
    [$csrf,$cookie]=csrfStage('http://127.0.0.1:13001',$f['token']);
    $created=httpStage('http://127.0.0.1:13001','/api/addons/url-shortener/run','POST',
      ['action'=>'save','title'=>'LB fixture','targetUrl'=>'https://example.invalid/r8','slug'=>'r8-fixture-link-'.time(),'passwordMode'=>'remove'],$cookie,$csrf);
    check($created['status']===200 && !isset($created['json']['data']['error']),'addon_mutation_failed: '.$created['body']);
    [$csrf,$cookie]=csrfStage('http://127.0.0.1:13002',$f['token']);
    $list=httpStage('http://127.0.0.1:13002','/api/addons/url-shortener/run','POST',['action'=>'list'],$cookie,$csrf);
    check(count($list['json']['data']['links'] ?? [])>=1,'addon_data_not_shared');
    [$csrf,$cookie]=csrfStage('http://127.0.0.1:13002',$f['peerToken']);
    $other=httpStage('http://127.0.0.1:13002','/api/addons/url-shortener/run','POST',['action'=>'list'],$cookie,$csrf);
    check($other['status']===200 && count($other['json']['data']['links'] ?? [])===0,'addon_owner_isolation_failed');
    $report('Official addon package active on A/B; native data shared and owner isolated');
    // Test the real two-proxy chain using a disposable TLS edge that overwrites incoming XFF/proto.
    lbCommand(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost',
      '-keyout',$s.'/edge.key','-out',$s.'/edge.crt']);
    $edge="worker_processes 1; pid $s/edge.pid; error_log $s/edge-error.log; events {worker_connections 64;} ".
      "http { access_log off; server {listen 127.0.0.1:13443 ssl; ssl_certificate $s/edge.crt; ssl_certificate_key $s/edge.key; ".
      "location / {proxy_pass http://127.0.0.1:13000; proxy_http_version 1.1; proxy_set_header Host \$http_host; ".
      "proxy_set_header X-Forwarded-For \$remote_addr; proxy_set_header X-Forwarded-Proto \$scheme; proxy_next_upstream off;}}}";
    lbAtomic($s.'/edge.conf',$edge);
    lbCommand([$c['nginx'],'-p',$s.'/','-c',$s.'/edge.conf']);
    waitStage(function(){return httpStage('https://127.0.0.1:13443','/api/system/csrf-token')['status']===200;},10);
    [$csrf,$cookie]=csrfStage('https://127.0.0.1:13443');
    $login=httpStage('https://127.0.0.1:13443','/api/auth/login','POST',
      ['identifier'=>'lb-admin@example.invalid','password'=>'r8-test-password'],$cookie,$csrf,
      ['X-Forwarded-For: 198.51.100.99','X-Forwarded-Proto: http']);
    check($login['status']===200,'TLS_login_failed: '.$login['body']);
    $authCookie=array_values(array_filter($login['headers'],function($h){return stripos($h,'Set-Cookie: auth_token=')===0;}));
    check(count($authCookie)===1 && stripos($authCookie[0],'; secure')!==false && stripos($authCookie[0],'; httponly')!==false,
      'HTTPS_cookie_flags_missing');
    $report('TLS edge + inner LB preserve HTTPS/Secure/HttpOnly auth cookies despite forged client headers');
    // Wrong expected SHA is excluded independently of Docker health. Both wrong => fail closed.
    $oldB=$c['nodes']['b']['sha'];
    configStage($path,function(&$cfg){$cfg['nodes']['b']['sha']=str_repeat('f',40);});
    echo lbCommand(['php',$root.'/scripts/lb-a.php',$path,'sync']).PHP_EOL;
    for($i=0;$i<6;$i++){$r=httpStage($base,'/api/system/health');check($r['status']===503 || ($r['json']['node']['label'] ?? '')==='lb-a','wrong_SHA_routed: '.json_encode($r));}
    waitStage(function()use($base){return (httpStage($base,'/api/system/health')['json']['node']['label'] ?? '')==='lb-a';});
    configStage($path,function(&$cfg){$cfg['nodes']['a']['sha']=str_repeat('f',40);});
    echo lbCommand(['php',$root.'/scripts/lb-a.php',$path,'sync']).PHP_EOL;
    check(httpStage($base,'/api/system/health')['status']===503,'all_unready_not_failed_closed');
    configStage($path,function(&$cfg)use($c){$cfg['nodes']=$c['nodes'];});
    echo lbCommand(['php',$root.'/scripts/lb-a.php',$path,'sync']).PHP_EOL;
    $report('Wrong release removed from HTTP/socket upstreams; no eligible node returns 503');
    $bad=fixtureStage($c,'missing-addon');
    waitStage(function()use($base){return httpStage($base,'/api/system/ready')['status']===503;},30);
    fixtureStage($c,'restore-addon',[$bad['digest']]);
    waitStage(function()use($base){return httpStage($base,'/api/system/ready')['status']===200;},30);
    $report('Missing addon package makes readiness fail and controller withdraws routing; digest restoration recovers');
    // Real Engine.IO polling, Socket.IO auth, WebSocket probe upgrade, private Redis event and drain reconnect.
    foreach(['socket-ready','socket-event','socket-result'] as $name)@unlink($s.'/'.$name.'.json');
    lbAtomic($s.'/socket-fixture.json',json_encode($f));
    $socketArgs=['docker','run','--rm','--user','0','--network','host','--memory=128m','--cpus=.5',
      '-v',$root.':'.$root.':ro','-v',$s.':/fixture','-w',$root,'--entrypoint','node',$c['nodes']['a']['image'],
      'test/helpers/lb-a-socket.js','drain'];
    $socket=proc_open($socketArgs,[0=>['file','/dev/null','r'],1=>['file',$s.'/socket.log','w'],2=>['file',$s.'/socket.log','a']],$pipes);
    waitStage(function()use($s){return is_file($s.'/socket-ready.json');},20);
    fixtureStage($c,'emit',[$f['adminId']]);
    waitStage(function()use($s){return is_file($s.'/socket-event.json');},20);
    $owner=json_decode(file_get_contents($s.'/socket-ready.json'),true)['owner'];
    lbCommand(['php',$root.'/scripts/lb-a.php',$path,'drain',$owner]);
    waitStage(function()use($s){return is_file($s.'/socket-result.json');},20);
    check(proc_close($socket)===0,'socket_client_failed');
    $report('Polling + WebSocket upgrade, private cross-node event, drain transport close and reconnect to peer PASS');
    // While owner is drained, the surviving worker completes a queued lifecycle operation exactly once.
    $queued=fixtureStage($c,'queue',[$f['adminId']]);
    waitStage(function()use($c,$queued){return fixtureStage($c,'queue-result',[$queued['jobId']])['status']==='completed';},30);
    $job=fixtureStage($c,'queue-result',[$queued['jobId']]);
    check($job['attempts']===1,'duplicate_job_claim');
    $old=$c['nodes'][$owner];
    lbCommand(['php',$root.'/scripts/lb-a.php',$path,'replace',$owner,$old['image'],$old['sha'],$old['version']]);
    $report('Surviving node completes queued storage scan once; drained node recreated and returns ready');
    // Abrupt node loss: monitor removes it; surviving node serves HTTP and persisted media.
    $container=trim(lbCompose($c,['ps','-q','app-a']));
    lbCommand(array_merge(lbDockerPrefix($c,'a'),['kill',$container]));
    waitStage(function()use($s){return (json_decode(file_get_contents($s.'/status.json'),true)['ready']['a'] ?? true)===false;},15);
    for($i=0;$i<6;$i++)check(httpStage($base,'/api/system/health')['json']['node']['label']==='lb-b','lost_node_routed');
    check(httpStage($base,$url)['body']===base64_decode($png),'confirmed_upload_lost');
    lbCompose($c,['up','-d','--no-deps','app-a']);
    waitStage(function()use($c){return lbProbe($c['nodes']['a']);},45);
    $report('Abrupt node loss removed within bounded probe window; peer serves API/media; restart recovers');
    $after=[];
    foreach(['a','b'] as $id)$after[$id]=trim(lbDocker($c,$id,['image','inspect','--format','{{.Id}}','quangit-r8-multi:after']));
    // Concurrent light HTTP observer measures availability during sequential replace and rollback.
    $observe=proc_open(['php',__DIR__.'/../helpers/lb-a-observer.php',$base,$s.'/observer-stop',$s.'/observer.json'],
      [0=>['file','/dev/null','r'],1=>['file',$s.'/observer.log','w'],2=>['file',$s.'/observer.log','a']],$pipes);
    configStage($path,function(&$cfg){$cfg['waitSeconds']=20;});
    $rejected=false;
    try { lbCommand(['php',$root.'/scripts/lb-a.php',$path,'replace','a',$after['a'],str_repeat('2',40),'9.9.9']); }
    catch(Throwable $e) { $rejected=strpos($e->getMessage(),'replacement_not_ready')!==false; }
    check($rejected,'incompatible_replacement_not_rejected');
    $restored=json_decode(file_get_contents($path),true);
    check($restored['nodes']['a']['image']===$c['nodes']['a']['image'] && lbProbe($restored['nodes']['a']),
      'failed_replacement_not_restored');
    configStage($path,function(&$cfg){unset($cfg['waitSeconds']);});
    $report('Unready replacement excluded; previous pinned artifact automatically recreated and ready');
    foreach(['a','b'] as $id)lbCommand(['php',$root.'/scripts/lb-a.php',$path,'replace',$id,$after[$id],str_repeat('2',40),'1.50.0']);
    foreach(['a','b'] as $id)lbCommand(['php',$root.'/scripts/lb-a.php',$path,'rollback',$id]);
    file_put_contents($s.'/observer-stop','stop');
    check(proc_close($observe)===0,'rolling_observer_failed');
    $observed=json_decode(file_get_contents($s.'/observer.json'),true);
    check($observed['requests']>10 && $observed['errors']===0,'rolling_HTTP_errors');
    $report('Sequential immutable-image SHA replacement and rollback: '.$observed['requests'].' light HTTP probes, zero errors');
    fixtureStage($c,'revoke',[$f['adminId']]);
    foreach(['a','b'] as $id) {
      $r=httpStage('http://127.0.0.1:'.$c['nodes'][$id]['port'],'/api/auth/me','GET',null,'auth_token='.$f['token']);
      check($r['status']===401,'revoked_session_allowed');
    }
    $report('Mongo session revocation enforced on both nodes');
    lbAtomic($s.'/acceptance.json',json_encode(['checkedAt'=>gmdate('c'),'milestone'=>'LB-B cross-host staging','pass'=>$pass,
      'artifactNote'=>'core 1.50.0 exact baseline image plus synthetic replacement SHA; no production certification; shared infrastructure remains a single point of failure'],JSON_PRETTY_PRINT));
} finally {
    if (isset($observe) && is_resource($observe)) { file_put_contents($s.'/observer-stop','stop'); proc_close($observe); }
    if(is_file($s.'/edge.pid')) {
      try{lbCommand([$c['nginx'],'-p',$s.'/','-c',$s.'/edge.conf','-s','quit']);}catch(Throwable $e){}
    }
}