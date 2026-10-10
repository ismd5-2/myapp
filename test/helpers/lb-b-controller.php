<?php
require __DIR__.'/lb-a-controller.php';
$c['nodes']['b']['dockerHost']='ssh://root@192.0.2.2';
$c['nodes']['b']['envFile']='/tmp/lb-b.env';
lbValidate($c);
if (lbDockerPrefix($c,'a') !== ['docker']) throw new RuntimeException('local_transport_changed');
if (lbDockerPrefix($c,'b') !== ['timeout','180','docker','--host','ssh://root@192.0.2.2'])
    throw new RuntimeException('remote_transport_missing');
foreach (['tcp://192.0.2.2:2375','ssh://root@192.0.2.2;id','ssh://root@host/path'] as $host) {
    $bad=$c; $bad['nodes']['b']['dockerHost']=$host;
    try { lbValidate($bad); throw new LogicException('unsafe_remote_accepted'); }
    catch (RuntimeException $e) { if ($e instanceof LogicException) throw $e; }
}
$bad=$c; $bad['nodes']['b']['envFile']='/tmp/env;id';
try { lbValidate($bad); throw new LogicException('unsafe_env_accepted'); }
catch (RuntimeException $e) { if ($e instanceof LogicException) throw $e; }
echo "PASS: explicit SSH-only host binding, node-specific env and local transport preserved\n";
