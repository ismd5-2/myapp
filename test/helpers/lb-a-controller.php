<?php
require __DIR__.'/../../scripts/lb-a.php';
$c = [
 'environment'=>'staging', 'project'=>'r8-test', 'stateDir'=>'/tmp/lb-state',
 'composeFile'=>'/tmp/compose.yml','envFile'=>'/tmp/stage.env','nginx'=>'/usr/sbin/nginx','port'=>13000,
 'nodes'=>[
  'a'=>['port'=>13001,'sha'=>str_repeat('a',40),'version'=>'1.48.0','image'=>'sha256:'.str_repeat('a',64)],
  'b'=>['port'=>13002,'sha'=>str_repeat('b',40),'version'=>'1.48.0','image'=>'sha256:'.str_repeat('b',64)]
 ]
];
lbValidate($c);
$rejected = 0;
foreach (['mutable_image', 'production_project', 'nginx_injection', 'port_conflict'] as $bad) {
 $input=$c;
 if ($bad==='mutable_image') $input['nodes']['a']['image']='app:latest';
 if ($bad==='production_project') $input['project']='quangitpro';
 if ($bad==='nginx_injection') $input['stateDir']='/tmp/x;}';
 if ($bad==='port_conflict') $input['nodes']['b']['port']=13001;
 try { lbValidate($input); } catch (Throwable $e) { $rejected++; }
}
if ($rejected!==4) throw new RuntimeException('unsafe configuration accepted');
$r=lbConfig($c,['a'=>false,'b'=>true]);
foreach (['server 127.0.0.1:13001 down;', 'server 127.0.0.1:13002;', 'ip_hash;', 'proxy_next_upstream off;',
 'location = /api/core/v1/notifyvn/events { proxy_pass_header X-Accel-Buffering; proxy_pass http://ismd5_http; }',
 'mcp/(?:zalo|telegram|facebook)/assets|api/admin/core/mcp/facebook/agent',
 'client_max_body_size 14m; client_body_timeout 120s; proxy_request_buffering off;',
 'location = /mcp/zalo/events/wait { proxy_read_timeout 315s; proxy_pass http://ismd5_http; }',
 'location = /mcp/telegram/events/wait { proxy_read_timeout 315s; proxy_pass http://ismd5_http; }',
 'location = /mcp/facebook/events/wait { proxy_read_timeout 315s; proxy_pass http://ismd5_http; }',
 'proxy_read_timeout 75s;', 'set_real_ip_from 127.0.0.1;'] as $expected)
 if (strpos($r,$expected)===false) throw new RuntimeException('proxy invariant missing: '.$expected);
if (strpos(lbConfig($c,['a'=>false,'b'=>false]),'set $lb_available 0;')===false)
 throw new RuntimeException('all-unready gate missing');
echo "PASS: controller validates isolation, immutable images, safe config and fail-closed routing\n";
