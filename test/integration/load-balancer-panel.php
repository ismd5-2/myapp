<?php
require __DIR__.'/../../scripts/load-balancer-agent.php';
$dir=$argv[1] ?? '';
if(strpos($dir,'/tmp/admin-lb-routing-')!==0) throw new RuntimeException('isolated_test_state_required');
$c=['environment'=>'staging','project'=>'admin-lb-routing-test','stateDir'=>$dir,
 'composeFile'=>$dir.'/compose.yml','envFile'=>$dir.'/env','nginx'=>'/www/server/nginx/sbin/nginx','port'=>13700,
 'nodes'=>[
 'a'=>['port'=>13701,'sha'=>str_repeat('a',40),'version'=>'1.49.0','image'=>'sha256:'.str_repeat('a',64)],
 'b'=>['port'=>13702,'sha'=>str_repeat('b',40),'version'=>'1.49.0','image'=>'sha256:'.str_repeat('b',64)]]];
$path=$dir.'/manifest.json'; lbSave($path,$c);
function expect($condition,$message) { if(!$condition) throw new RuntimeException($message); }
function mode($path,$value,$primary) {
 $c=lbValidate(lbPanelRead($path));ob_start();
 try {lbMain([__FILE__,$path,'mode',$value,$primary,lbPanelRevision($c)]);}
 finally {ob_end_clean();}
}
try {
 ob_start();lbMain([__FILE__,$path,'start']);ob_end_clean();
 $initial=lbPanelStatus($path);
 expect($initial['controllerFresh'],'controller not acknowledged');
 $replies=[];for($i=0;$i<10;$i++) $replies[]=trim(lbCommand(['curl','--fail','--silent','http://127.0.0.1:13700/']));
 expect(count(array_unique($replies))===2,'balanced routing did not reach both nodes');
 foreach(['a','b'] as $primary) {
  mode($path,'single',$primary);$s=lbPanelStatus($path);expect($s['mode']==='single' && $s['controllerFresh'],'single mode not acknowledged');
  for($i=0;$i<6;$i++) expect(trim(lbCommand(['curl','--fail','--silent','http://127.0.0.1:13700/']))===$primary,'wrong primary received traffic');
 }
 file_put_contents($dir.'/down-a','1');
 $failed=false;try{mode($path,'single','a');}catch(Throwable $e){$failed=true;}
 expect($failed,'unready primary accepted');expect(lbPanelRead($path)['primary']==='b','failed switch changed manifest');
 $failed=false;try{mode($path,'balanced','a');}catch(Throwable $e){$failed=true;}
 expect($failed,'unready peer accepted');unlink($dir.'/down-a');
 mode($path,'balanced','a');
 $old=lbPanelRevision(lbPanelRead($path));mode($path,'single','a');
 $failed=false;ob_start();try{lbMain([__FILE__,$path,'mode','balanced','a',$old]);}catch(Throwable $e){$failed=true;}finally{ob_end_clean();}
 expect($failed,'stale mode revision accepted');
 $failed=false;ob_start();try{lbMain([__FILE__,$path,'drain','a',lbPanelRevision(lbPanelRead($path))]);}catch(Throwable $e){$failed=true;}finally{ob_end_clean();}
 expect($failed,'drain of only routed primary accepted');
 // Run the queued worker against this isolated binding; it never touches the production manifest.
 $job=['id'=>'00000000000000000001-abcdef12','action'=>'enable','node'=>'','status'=>'queued','createdAt'=>gmdate('c'),
 'payload'=>['action'=>'enable','revision'=>lbPanelRevision(lbPanelRead($path))]];
 lbAtomic($dir.'/panel-current.json',json_encode($job));
 lbPanelWorker($path,$job['id']);
 expect(lbPanelRead($dir.'/panel-current.json')['status']==='success','worker did not acknowledge success');
 expect(lbPanelStatus($path)['mode']==='balanced','worker did not apply balanced routing');
 $state=lbPanelRead($dir.'/status.json');$state['checkedAt']=gmdate('c',time()-11);lbAtomic($dir.'/status.json',json_encode($state));
 expect(!lbPanelStatus($path)['controllerFresh'],'stale status accepted');
 echo "PASS actual Nginx balanced/single A/B, readiness refusal, stale revision, last-primary drain and queued worker\n";
} finally {
 if(is_file($dir.'/nginx.pid')) {try{lbNginx($c,'quit');}catch(Throwable $e){}}
}
