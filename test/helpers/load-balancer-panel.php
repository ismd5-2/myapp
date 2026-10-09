<?php
require __DIR__.'/../../scripts/load-balancer-agent.php';
function check($ok,$message) { if(!$ok) throw new RuntimeException($message); }
foreach([
 ['action'=>'stop','revision'=>str_repeat('a',64)],
 ['action'=>'enable','revision'=>'stale'],
 ['action'=>'drain','node'=>'c','revision'=>str_repeat('a',64)],
 ['action'=>'enable','revision'=>str_repeat('a',64),'path'=>'/etc/passwd']
] as $v) {
 $rejected=false; try { lbPanelPayload(rtrim(strtr(base64_encode(json_encode($v)),'+/','-_'),'=')); } catch(Throwable $e) {$rejected=true;}
 check($rejected,'unsafe payload accepted');
}
$c=['environment'=>'staging','project'=>'panel-test','stateDir'=>'/tmp/lb-panel-test',
 'composeFile'=>'/tmp/compose.yml','envFile'=>'/tmp/panel.env','nginx'=>'/usr/sbin/nginx','port'=>13000,
 'enabled'=>false,'primary'=>'b','nodes'=>[
 'a'=>['port'=>13001,'sha'=>str_repeat('a',40),'version'=>'1.48.0','image'=>'sha256:'.str_repeat('a',64)],
 'b'=>['port'=>13002,'sha'=>str_repeat('b',40),'version'=>'1.48.0','image'=>'sha256:'.str_repeat('b',64)]]];
lbValidate($c);
check(lbPanelStatus('/tmp/nonexistent-lb-panel-'.getmypid().'.json')['configured']===false,'missing manifest reported configured');
$dir=sys_get_temp_dir().'/panel-unit-'.bin2hex(random_bytes(4));mkdir($dir,0700);
$c['stateDir']=$dir;file_put_contents($dir.'/manifest.json',json_encode($c));
$state=lbPanelStatus($dir.'/manifest.json');
check(!$state['controllerFresh'] && !$state['proxyActive'],'absent proxy reported healthy');
check($state['mode']==='single' && $state['primary']==='b','single mode lost');
check(count($state['nodes'])===2 && $state['nodes'][0]['ready']===null,'unknown readiness fabricated');
$c['enabled']='yes';$bad=false;try{lbValidate($c);}catch(Throwable $e){$bad=true;}
check($bad,'untyped toggle accepted');unlink($dir.'/manifest.json');rmdir($dir);
echo "PASS host control input, freshness and unconfigured gates\n";
