<?php
// Host-only controller for an explicitly configured, isolated LB-A Compose project.
function lbAtomic($path, $data) {
    $temp = $path.'.'.getmypid().'.tmp';
    if (file_put_contents($temp, $data) === false || !rename($temp, $path)) throw new RuntimeException('atomic_write_failed');
}
function lbCommand($args) {
    $command = implode(' ', array_map('escapeshellarg', $args));
    exec($command.' 2>&1', $out, $code);
    if ($code !== 0) throw new RuntimeException('command_failed: '.implode("\n", $out));
    return implode("\n", $out);
}
function lbValidate($c) {
    if (isset($c['enabled']) && !is_bool($c['enabled'])) throw new RuntimeException('invalid_enabled');
    if (isset($c['primary']) && !in_array($c['primary'], ['a','b'], true)) throw new RuntimeException('invalid_primary');
    if (!in_array($c['environment'] ?? '', ['staging', 'production'], true)) throw new RuntimeException('environment_required');
    if (!preg_match('/^[a-z][a-z0-9-]{2,40}$/', $c['project'] ?? '') || $c['project'] === 'quangitpro')
        throw new RuntimeException('separate_project_required');
    foreach (['stateDir', 'composeFile', 'envFile', 'nginx'] as $key)
        if (empty($c[$key]) || $c[$key][0] !== '/' || preg_match('/[\s;{}]/', $c[$key])) throw new RuntimeException('absolute_safe_path_required: '.$key);
    if (!is_int($c['port']) || $c['port'] < 1024 || $c['port'] > 65535) throw new RuntimeException('invalid_lb_port');
    if (array_keys($c['nodes'] ?? []) !== ['a', 'b']) throw new RuntimeException('two_explicit_nodes_required');
    foreach ($c['nodes'] as $id => $n) {
        if (isset($n['dockerHost']) &&
            !preg_match('/^ssh:\/\/[a-z_][a-z0-9_-]*@(?:[0-9]{1,3}\.){3}[0-9]{1,3}(?::[0-9]{1,5})?$/', $n['dockerHost']))
            throw new RuntimeException('invalid_docker_host: '.$id);
        foreach (['composeFile','envFile'] as $key)
            if (isset($n[$key]) && ($n[$key][0] !== '/' || preg_match('/[\s;{}]/', $n[$key])))
                throw new RuntimeException('absolute_safe_path_required: '.$id.'.'.$key);
        if (!is_int($n['port']) || $n['port'] < 1024 || $n['port'] > 65535 ||
            !preg_match('/^[a-f0-9]{40}$/', $n['sha'] ?? '') || !preg_match('/^\d+\.\d+\.\d+$/', $n['version'] ?? '') ||
            !preg_match('/^(sha256:[a-f0-9]{64}|[a-zA-Z0-9._\/:\-]+@sha256:[a-f0-9]{64})$/', $n['image'] ?? ''))
            throw new RuntimeException('invalid_pinned_node: '.$id);
    }
    if (count(array_unique([$c['port'], $c['nodes']['a']['port'], $c['nodes']['b']['port']])) !== 3)
        throw new RuntimeException('port_conflict');
    return $c;
}
function lbProbe($node) {
    $ctx = stream_context_create(['http' => ['timeout' => 2, 'ignore_errors' => true]]);
    $body = @file_get_contents('http://127.0.0.1:'.$node['port'].'/api/system/ready', false, $ctx);
    $status = $http_response_header[0] ?? '';
    $r = json_decode($body ?: '', true);
    return strpos($status, ' 200 ') !== false && ($r['ready'] ?? false) === true &&
        ($r['release']['identity'] ?? '') === 'known' &&
        ($r['release']['releaseSha'] ?? '') === $node['sha'] &&
        ($r['release']['coreVersion'] ?? '') === $node['version'] &&
        ($r['checks']['addons'] ?? '') === 'ready' && ($r['checks']['node'] ?? '') === 'serving';
}
function lbConfig($c, $ready) {
    $s = $c['stateDir'];
    $members = function() use ($c, $ready) {
        $rows = '';
        foreach ($c['nodes'] as $id => $n) $rows .= 'server 127.0.0.1:'.$n['port'].($ready[$id] ? '' : ' down').";\n";
        return $rows;
    };
    $available = in_array(true, $ready, true) ? 1 : 0;
    $revision = hash("sha256", json_encode([$c["nodes"], $ready]));
    return "worker_processes 1;\npid $s/nginx.pid;\nerror_log $s/error.log warn;\nevents { worker_connections 512; }\n".
        "http { access_log $s/access.log;\nmap \$http_upgrade \$connection_upgrade { default upgrade; '' close; }\n".
        "map \$http_x_forwarded_proto \$lb_scheme { default \$scheme; https https; }\n".
        "upstream ismd5_http {\n".$members()."}\nupstream ismd5_socket { ip_hash;\n".$members()."}\n".
        "server { listen unix:$s/control.sock; location = /membership { return 200 \"$revision\"; }}\n".
        "server { listen 127.0.0.1:".$c['port']."; server_name _;\n".
        "set_real_ip_from 127.0.0.1; real_ip_header X-Forwarded-For; real_ip_recursive on;\n".
        "client_max_body_size 20m; set \$lb_available $available; if (\$lb_available = 0) { return 503; }\n".
        ($c["environment"] === "staging" ? "add_header X-R8-Upstream \$upstream_addr always;\n" : "").
        "proxy_http_version 1.1; proxy_set_header Host \$http_host;\n".
        "proxy_set_header X-Forwarded-For \$remote_addr; proxy_set_header X-Forwarded-Proto \$lb_scheme;\n".
        "proxy_set_header X-Real-IP \$remote_addr; proxy_set_header Upgrade \$http_upgrade;\n".
        "proxy_set_header Connection \$connection_upgrade; proxy_read_timeout 75s; proxy_send_timeout 75s;\n".
        "proxy_next_upstream off;\n".
        "location /socket.io/ { proxy_pass http://ismd5_socket; }\n".
        "location ~ ^/(?:mcp/(?:zalo|telegram|facebook)/assets|api/admin/core/mcp/facebook/agent)$ { client_max_body_size 14m; client_body_timeout 120s; proxy_request_buffering off; proxy_read_timeout 120s; proxy_send_timeout 120s; proxy_pass http://ismd5_http; }\n".
        "location = /mcp/zalo/events/wait { proxy_read_timeout 315s; proxy_pass http://ismd5_http; }\n".
        "location = /mcp/telegram/events/wait { proxy_read_timeout 315s; proxy_pass http://ismd5_http; }\n".
        "location = /mcp/facebook/events/wait { proxy_read_timeout 315s; proxy_pass http://ismd5_http; }\n".
        "location = /api/core/v1/notifyvn/events { proxy_pass_header X-Accel-Buffering; proxy_pass http://ismd5_http; }\n".
        "location / { proxy_pass http://ismd5_http; }\n}}\n";
}
function lbNginx($c, $op) {
    $args = [$c['nginx'], '-p', $c['stateDir'].'/', '-c', $c['stateDir'].'/nginx.conf'];
    if ($op === 'test') $args[] = '-t';
    elseif ($op !== 'start') array_push($args, '-s', $op);
    return lbCommand($args);
}
function lbListeners($c) {
    $master=trim(file_get_contents($c['stateDir'].'/nginx.pid'));
    if (!ctype_digit($master)) throw new RuntimeException('nginx_pid_invalid');
    $sockets=[]; $listening=[];
    foreach(['/proc/net/tcp','/proc/net/tcp6'] as $net) foreach(file($net) ?: [] as $row) {
        $fields=preg_split('/\s+/',trim($row));
        if(($fields[3] ?? '')==='0A') $listening['socket:['.$fields[9].']']=true;
    }
    foreach(file('/proc/net/unix') ?: [] as $row) {
        $fields=preg_split('/\s+/',trim($row));
        if(($fields[3] ?? '')==='00010000') $listening['socket:['.$fields[6].']']=true;
    }
    foreach(glob('/proc/'.$master.'/fd/*') ?: [] as $fd) {
        $target=@readlink($fd);
        if ($target && isset($listening[$target])) $sockets[$target]=true;
    }
    $children=trim(@file_get_contents('/proc/'.$master.'/task/'.$master.'/children') ?: '');
    return ['children'=>preg_split('/\s+/', $children, -1, PREG_SPLIT_NO_EMPTY),'sockets'=>$sockets];
}
function lbReleased($old) {
    foreach($old['children'] ?? [] as $pid)
        foreach(glob('/proc/'.$pid.'/fd/*') ?: [] as $fd)
            if(isset($old['sockets'][@readlink($fd)])) return false;
    return true;
}
function lbApplied($c, $ready, $old = []) {
    $revision = hash("sha256", json_encode([$c["nodes"], $ready]));
    $deadline = microtime(true)+5;
    do {
        $out=[]; $code=0;
        $args=["curl","--silent","--fail","--max-time","1","--unix-socket",$c["stateDir"]."/control.sock","http://localhost/membership"];
        exec(implode(" ",array_map("escapeshellarg",$args)), $out, $code);
        if ($code===0 && trim(implode("",$out))===$revision && lbReleased($old)) return;
        usleep(50000);
    } while(microtime(true)<$deadline);
    throw new RuntimeException("nginx_membership_not_applied");
}
function lbTick($c, $start = false) {
    $ready = [];
    $probes = [];
    foreach ($c['nodes'] as $id => $n) {
        $probes[$id] = lbProbe($n);
        $ready[$id] = empty($n['excluded']) && $probes[$id] &&
            (($c['enabled'] ?? true) || $id === ($c['primary'] ?? 'a'));
    }
    $path = $c['stateDir'].'/nginx.conf';
    $next = lbConfig($c, $ready);
    $before = is_file($path) ? file_get_contents($path) : null;
    if ($before !== $next) {
        lbAtomic($path, $next);
        try { lbNginx($c, 'test'); if (!$start) { $old=lbListeners($c); lbNginx($c, 'reload'); lbApplied($c, $ready, $old); } }
        catch (Throwable $e) { if ($before !== null) lbAtomic($path, $before); throw $e; }

    }
    if (!$start && $before===$next) {
        try { lbApplied($c, $ready); }
        catch (Throwable $e) { $old=lbListeners($c); lbNginx($c,'reload'); lbApplied($c,$ready,$old); }
    }
    if ($start) { lbNginx($c, 'start'); lbApplied($c, $ready); }
    lbAtomic($c['stateDir'].'/status.json', json_encode(['checkedAt'=>gmdate('c'), 'ready'=>$ready, 'probes'=>$probes])."\n");
    return $ready;
}
function lbDockerPrefix($c, $id) {
    $args = ['docker'];
    if (!empty($c['nodes'][$id]['dockerHost'])) {
        // Docker SSH transport uses the operator's pinned known_hosts; no public daemon port.
        $args = ['timeout','180','docker','--host',$c['nodes'][$id]['dockerHost']];
    }
    return $args;
}
function lbDocker($c, $id, $tail) {
    return lbCommand(array_merge(lbDockerPrefix($c, $id), $tail));
}
function lbCompose($c, $tail) {
    $service = end($tail);
    $id = $service === 'app-b' ? 'b' : 'a';
    $node = $c['nodes'][$id];

    // A transient override pins each service to its own immutable image. No secrets copied into state.
    $f = $c['stateDir'].'/images.yml';
    lbAtomic($f, "services:\n  app-a:\n    image: ".$c['nodes']['a']['image']."\n  app-b:\n    image: ".$c['nodes']['b']['image']."\n");
    return lbCommand(array_merge(lbDockerPrefix($c, $id), ['compose','--project-name',$c['project'],
        '--env-file',$node['envFile'] ?? $c['envFile'],
        '-f',$node['composeFile'] ?? $c['composeFile'],'-f',$f,'--profile','lb-a'], $tail));
}
function lbSave($path, $c) { lbAtomic($path, json_encode($c, JSON_PRETTY_PRINT|JSON_UNESCAPED_SLASHES)."\n"); }
function lbDrain($path, &$c, $id) {
    if (!isset($c['nodes'][$id])) throw new RuntimeException('invalid_node');
    $peer = $id === 'a' ? 'b' : 'a';
    if (!empty($c['nodes'][$peer]['excluded']) || !lbProbe($c['nodes'][$peer])) throw new RuntimeException('healthy_peer_required');
    $c['nodes'][$id]['excluded'] = true;
    lbSave($path, $c);
    lbTick($c); // Remove from both upstreams before stopping claims and disconnecting sockets.
    $container = trim(lbCompose($c, ['ps','-q','app-'.$id]));
    if (!preg_match('/^[a-f0-9]{12,64}$/', $container)) throw new RuntimeException('container_not_found');
    lbDocker($c, $id, ['kill','--signal=SIGUSR2',$container]);
    usleep(500000);
    return lbTick($c);
}
function lbImage($image, $sha, $c = null, $id = 'a') {
    if (!preg_match('/^(sha256:[a-f0-9]{64}|[a-zA-Z0-9._\/:\-]+@sha256:[a-f0-9]{64})$/', $image))
        throw new RuntimeException('immutable_image_required');
    $doc = json_decode($c ? lbDocker($c, $id, ['image','inspect',$image]) : lbCommand(['docker','image','inspect',$image]), true);
    if (!in_array('RELEASE_SHA='.$sha, $doc[0]['Config']['Env'] ?? [], true)) throw new RuntimeException('artifact_sha_mismatch');
}
function lbReplace($path, &$c, $id, $image, $sha, $version) {
    if (!isset($c['nodes'][$id])) throw new RuntimeException('invalid_node');
    if (!preg_match('/^[a-f0-9]{40}$/', $sha) || !preg_match('/^\d+\.\d+\.\d+$/', $version)) throw new RuntimeException('invalid_release');
    lbImage($image, $sha, $c, $id);
    if ($c['environment'] === 'production')
        lbCommand(['php', __DIR__.'/verify-release-ci.php', $sha]);
    lbDrain($path, $c, $id);
    $old = $c['nodes'][$id];
    unset($old['previous']);
    $old['excluded'] = false;
    $c['nodes'][$id] = array_merge($old, ['image'=>$image,'sha'=>$sha,'version'=>$version,'excluded'=>true,'previous'=>$old]);
    lbSave($path, $c);
    try {
        lbCompose($c, ['up','-d','--no-deps','--force-recreate','app-'.$id]);
        $deadline = time()+max(10,min(120,(int)($c['waitSeconds'] ?? 120)));
        while (!lbProbe($c['nodes'][$id])) {
            if (time()>=$deadline) throw new RuntimeException('replacement_not_ready');
            usleep(500000);
        }
        $c['nodes'][$id]['excluded'] = false;
        lbSave($path, $c);
        return lbTick($c);
    } catch (Throwable $error) {
        // Restore the previous artifact; readiness/schema mismatch keeps it outside routing.
        $c['nodes'][$id] = $old;
        $c['nodes'][$id]['excluded'] = true;
        lbSave($path, $c);
        lbCompose($c, ['up','-d','--no-deps','--force-recreate','app-'.$id]);
        $deadline = time()+120;
        while (!lbProbe($c['nodes'][$id]) && time()<$deadline) usleep(500000);
        if (lbProbe($c['nodes'][$id])) {
            $c['nodes'][$id]['excluded'] = false;
            lbSave($path, $c);
        }
        lbTick($c);
        throw $error;
    }
}
function lbMain($argv) {
    $path = $argv[1] ?? '';
    $operation = $argv[2] ?? 'status';
    $c = lbValidate(json_decode(file_get_contents($path), true));
    if (!is_dir($c['stateDir']) && !mkdir($c['stateDir'], 0700, true)) throw new RuntimeException('state_directory_failed');
    if ($operation === 'watch') {
        while (true) {
            try { lbMain([$argv[0], $path, 'sync']); }
            catch (Throwable $e) { fwrite(STDERR, $e->getMessage()."\n"); }
            sleep(2);
        }
    }
    $guard = fopen($c['stateDir'].'/controller.lock', 'c');
    if (!flock($guard, LOCK_EX)) throw new RuntimeException('controller_lock_failed');
    try {
        $c = lbValidate(json_decode(file_get_contents($path), true));
        switch ($operation) {
            case 'start': $result = lbTick($c, true); break;
            case 'sync':
                if(isset($argv[3]) && $argv[3]!==hash('sha256',json_encode($c))) throw new RuntimeException('revision_conflict');
                $result = lbTick($c); break;
            case 'stop': $result = lbNginx($c, 'quit'); break;
            case 'mode':
                $mode=$argv[3] ?? ''; $primary=$argv[4] ?? '';
                if (!in_array($mode,['balanced','single'],true) || !in_array($primary,['a','b'],true))
                    throw new RuntimeException('invalid_mode');
                if (($argv[5] ?? '') !== hash('sha256',json_encode($c))) throw new RuntimeException('revision_conflict');
                if ($mode==='balanced') {
                    foreach($c['nodes'] as $n) {
                        if(!empty($n['excluded']) || !lbProbe($n)) throw new RuntimeException('two_ready_nodes_required');
                        if($c['environment']==='production') lbCommand(['php',__DIR__.'/verify-release-ci.php',$n['sha']]);
                    }
                } elseif (!empty($c['nodes'][$primary]['excluded']) || !lbProbe($c['nodes'][$primary]))
                    throw new RuntimeException('healthy_primary_required');
                $old=$c; $c['enabled']=$mode==='balanced'; $c['primary']=$primary;
                try { $result=lbTick($c); lbSave($path,$c); }
                catch(Throwable $e) { lbTick($old); throw $e; }
                break;
            case 'drain':
                if(isset($argv[4]) && $argv[4]!==hash('sha256',json_encode($c))) throw new RuntimeException('revision_conflict');
                if(!($c['enabled'] ?? true) && ($argv[3] ?? '')===($c['primary'] ?? 'a')) throw new RuntimeException('healthy_peer_required');
                $result = lbDrain($path, $c, $argv[3] ?? ''); break;
            case 'resume':
                if(($argv[4] ?? '')!==hash('sha256',json_encode($c))) throw new RuntimeException('revision_conflict');
                $id=$argv[3] ?? ''; $n=$c['nodes'][$id] ?? null;
                if(!$n) throw new RuntimeException('invalid_node');
                $result=lbReplace($path,$c,$id,$n['image'],$n['sha'],$n['version']); break;
            case 'replace':
                $result = lbReplace($path, $c, $argv[3] ?? '', $argv[4] ?? '', $argv[5] ?? '', $argv[6] ?? '');
                break;
            case 'rollback':
                $id = $argv[3] ?? '';
                $old = $c['nodes'][$id]['previous'] ?? null;
                if (!$old) throw new RuntimeException('previous_artifact_missing');
                $result = lbReplace($path, $c, $id, $old['image'], $old['sha'], $old['version']);
                break;
            case 'status': $result = json_decode(@file_get_contents($c['stateDir'].'/status.json') ?: '{}', true); break;
            default: throw new RuntimeException('unknown_operation');
        }
        echo json_encode(['operation'=>$operation,'result'=>$result])."\n";
    } finally { flock($guard, LOCK_UN); fclose($guard); }
}
if (realpath($argv[0] ?? '') === __FILE__) {
    try { lbMain($argv); }
    catch (Throwable $e) { fwrite(STDERR, $e->getMessage()."\n"); exit(1); }
}
