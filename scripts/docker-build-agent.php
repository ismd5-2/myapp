<?php
declare(strict_types=1);
/** D4: isolated host-owned Compose build jobs. Default deny; never git pull or arbitrary shell. */
function d4Dir(): string {
    $dir = defined('D4_STATE_DIR') ? D4_STATE_DIR : STATE_DIR . '/docker-build';
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) throw new RuntimeException('storage_unavailable');
    return $dir;
}
function d4Valid(string $project, string $service, string $mode): void {
    if (!preg_match('/^[a-z0-9][a-z0-9_-]{1,35}$/', $project) ||
        !preg_match('/^[a-z0-9][a-z0-9_-]{0,35}$/', $service) ||
        !in_array($mode, ['build', 'update'], true)) throw new RuntimeException('invalid_build_target');
}
function d4Run(array $args, string $cwd = ''): string {
    // Built only from server-owned allowlist and fixed Docker subcommands.
    if ($cwd !== '' && !is_dir($cwd)) throw new RuntimeException('source_unavailable');
    $line = ($cwd ? 'cd ' . escapeshellarg($cwd) . ' && ' : '')
        . implode(' ', array_map('escapeshellarg', $args)) . ' 2>&1';
    exec($line, $lines, $exit);
    if ($exit !== 0) throw new RuntimeException('build_preflight_unavailable');
    return trim(implode("\n", $lines));
}
// Existing approvals refer to a canonical project directory. Never change
// that directory merely because the product display name changed.
function d4ProjectRoot(string $project): string {
    $current = '/opt/ismd5-docker-builds/' . $project;
    $previous = '/opt/quangit-docker-builds/' . $project;
    if ((file_exists($previous) || is_link($previous)) && (file_exists($current) || is_link($current)))
        throw new RuntimeException('source_not_canonical');
    return is_dir($previous) ? $previous : $current;
}
function d4Policy(string $project, string $service, string $mode): array {
    d4Valid($project, $service, $mode);
    $file = d4Dir() . '/policy.json';
    if (is_link($file)) throw new RuntimeException('build_policy_invalid');
    if (is_file($file)) {
        $policy = readJson($file);
        if (!is_array($policy) || !is_array($policy['targets'] ?? null))
            throw new RuntimeException('build_policy_invalid');
    } else {
        // Operator-approved project/service, never source paths or image refs from the browser.
        $path = d4Dir() . '/approvals.json';
        if (is_link($path)) throw new RuntimeException('build_policy_invalid');
        $policy = readJson($path);
        if (is_file($path) && (!is_array($policy) || !is_array($policy['targets'] ?? null)))
            throw new RuntimeException('build_policy_invalid');
        $policy ??= ['targets' => []];
    }
    foreach ($policy['targets'] as $entry) {
        if (!is_array($entry) || ($entry['project'] ?? '') !== $project ||
            ($entry['service'] ?? '') !== $service ||
            ($entry['allowBuild'] ?? false) !== true ||
            ($mode === 'update' && ($entry['allowUpdate'] ?? false) !== true)) continue;
        $dir = (string) ($entry['projectDir'] ?? '');
        $real = realpath($dir);
        if (!$real || $real !== $dir || is_link($dir)) throw new RuntimeException('source_not_canonical');
        // Production app modifications are exclusively handled by the established deploy pipeline.
        if ($real === APP_DIR && $mode === 'update') throw new RuntimeException('use_existing_release_pipeline');
        if ($real !== APP_DIR && strpos($real, '/opt/ismd5-docker-builds/') !== 0 && $real !== d4ProjectRoot($project) &&
            !(defined('D4_TEST_ROOT') && strpos($real, D4_TEST_ROOT . '/') === 0))
            throw new RuntimeException('source_root_not_allowlisted');
        if ($real === APP_DIR && ($entry['allowProductionBuild'] ?? false) !== true)
            throw new RuntimeException('critical_build_blocked');
        $compose = $real . '/compose.yml';
        if (!is_file($compose) || is_link($compose) || realpath($compose) !== $compose)
            throw new RuntimeException('compose_unavailable');
        $image = (string) ($entry['imageRef'] ?? '');
        if (!preg_match('/^[a-z0-9][a-z0-9_.:\/-]{2,150}$/', $image) || strpos($image, '@') !== false)
            throw new RuntimeException('image_ref_invalid');
        return ['project' => $project, 'service' => $service, 'projectDir' => $real,
            'compose' => $compose, 'imageRef' => $image, 'mode' => $mode];
    }
    throw new RuntimeException('service_not_allowlisted');
}
function d4ManagedSource(string $project, string $service, string $mode): array {
    d4Valid($project, $service, $mode);
    // No production or critical infrastructure in the managed self-service build pool.
    if ($project === 'quangitpro' ||
        preg_match('/(?:^|[-_])(app|mongo|redis|mysql|postgres|database|cache|proxy|nginx|traefik|gateway|storage|backup|agent|init|permissions)(?:[-_]|$)/i', $service))
        throw new RuntimeException('critical_build_blocked');
    $root = defined('D4_TEST_ROOT') ? D4_TEST_ROOT . '/source' : d4ProjectRoot($project);
    if (!is_dir($root) || realpath($root) !== $root || is_link($root))
        throw new RuntimeException('managed_build_source_unavailable');
    $compose = $root . '/compose.yml';
    if (!is_file($compose) || is_link($compose) || realpath($compose) !== $compose)
        throw new RuntimeException('compose_unavailable');
    $entry = ['project' => $project, 'service' => $service,
        'projectDir' => $root, 'compose' => $compose, 'mode' => $mode];
    $raw = d4Run(d4Compose($entry, ['config', '--format', 'json']));
    $config = json_decode($raw, true);
    $svc = $config['services'][$service] ?? null;
    if (!is_array($svc) || !isset($svc['build']) || !is_string($svc['image'] ?? null))
        throw new RuntimeException('not_a_buildable_image_service');
    $image = $svc['image'];
    $context = is_array($svc['build']) ? ($svc['build']['context'] ?? '') : $svc['build'];
    if (!preg_match('/^[a-z0-9][a-z0-9_.:\\/-]{2,150}$/', $image) || strpos($image, '@') !== false ||
        realpath((string) $context) !== $root)
        throw new RuntimeException('context_mismatch');
    if ($mode === 'update' && empty($svc['healthcheck']))
        throw new RuntimeException('update_requires_healthcheck');
    // A clean, pinned source prevents opportunistic changes after approval.
    d4Source($entry);
    return $entry + ['imageRef' => $image];
}
function d4Approval(string $project, string $service, string $mode, string $release, string $action): array {
    d4Valid($project, $service, $mode);
    if (!preg_match('/^[a-f0-9]{40}$/', $release) ||
        !in_array($action, ['grant', 'revoke'], true))
        throw new RuntimeException('invalid_build_approval');
    $dir = d4Dir();
    $lock = fopen($dir . '/start.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) throw new RuntimeException('build_host_busy');
    $deploy = null;
    try {
        $deploy = fopen(defined('D4_DEPLOY_LOCK') ? D4_DEPLOY_LOCK : '/tmp/quangit-deploy.lock', 'c');
        if (!$deploy || !flock($deploy, LOCK_EX | LOCK_NB)) throw new RuntimeException('deploy_or_worker_busy');
        if (git(['rev-parse', 'HEAD']) !== $release) throw new RuntimeException('release_changed');
        $manual = $dir . '/policy.json';
        if (is_file($manual) || is_link($manual)) throw new RuntimeException('explicit_build_policy_active');
        $path = $dir . '/approvals.json';
        if (is_link($path)) throw new RuntimeException('build_policy_invalid');
        $policy = readJson($path);
        if (is_file($path) && (!is_array($policy) || !is_array($policy['targets'] ?? null)))
            throw new RuntimeException('build_policy_invalid');
        $entries = $policy['targets'] ?? [];
        if (count($entries) > 100) throw new RuntimeException('build_policy_invalid');
        $previous = null;
        $other = [];
        foreach ($entries as $entry) {
            if (!is_array($entry)) throw new RuntimeException('build_policy_invalid');
            if (($entry['project'] ?? '') === $project && ($entry['service'] ?? '') === $service)
                $previous = $entry;
            else $other[] = $entry;
        }
        if ($action === 'grant') {
            $source = d4ManagedSource($project, $service, $mode);
            $entry = ['project' => $project, 'service' => $service,
                'projectDir' => $source['projectDir'], 'imageRef' => $source['imageRef'],
                'allowBuild' => true, 'allowUpdate' => $mode === 'update' ||
                    (($previous['imageRef'] ?? '') === $source['imageRef'] &&
                     ($previous['allowUpdate'] ?? false) === true)];
            $other[] = $entry;
        } elseif ($previous && $mode === 'update' && ($previous['allowBuild'] ?? false) === true) {
            $previous['allowUpdate'] = false;
            $other[] = $previous;
        }
        if (count($other) > 100) throw new RuntimeException('build_policy_full');
        $tmp = tempnam($dir, '.d4-approval-');
        if (!$tmp) throw new RuntimeException('storage_unavailable');
        chmod($tmp, 0600);
        try {
            writeJson($tmp, ['targets' => $other]);
            if (!rename($tmp, $path)) throw new RuntimeException('storage_unavailable');
        } finally {
            if (is_file($tmp)) unlink($tmp);
        }
        return ['status' => $action === 'grant' ? 'approved' : 'revoked',
            'host' => (string) gethostname(), 'project' => $project, 'service' => $service,
            'mode' => $mode];
    } finally {
        if (is_resource($deploy)) { flock($deploy, LOCK_UN); fclose($deploy); }
        flock($lock, LOCK_UN); fclose($lock);
    }
}
function d4Compose(array $entry, array $rest): array {
    return array_merge(['timeout', '110', 'docker', 'compose', '--project-directory', $entry['projectDir'],
        '-f', $entry['compose'], '-p', $entry['project']], $rest);
}
function d4Source(array $entry): string {
    $dir = $entry['projectDir'];
    $sha = d4Run(['git', '-C', $dir, 'rev-parse', 'HEAD']);
    if (!preg_match('/^[a-f0-9]{40}$/', $sha) ||
        d4Run(['git', '-C', $dir, 'status', '--porcelain', '--untracked-files=normal']) !== '')
        throw new RuntimeException('source_dirty_or_unpinned');
    return $sha;
}
function d4Preflight(array $entry): void {
    $root = d4Run(['docker', 'info', '--format', '{{.DockerRootDir}}']);
    if (!is_dir($root)) throw new RuntimeException('docker_root_unavailable');
    $lines = preg_split('/\R/', d4Run(['df', '-Pk', $root]));
    $columns = preg_split('/\s+/', trim((string) end($lines)));
    $inodes = preg_split('/\R/', d4Run(['df', '-Pi', $root]));
    $ic = preg_split('/\s+/', trim((string) end($inodes)));
    $memory = (string) file_get_contents('/proc/meminfo');
    preg_match('/^MemAvailable:\s+(\d+)\s+kB/m', $memory, $m);
    if ((int) ($columns[3] ?? 0) < 1048576 || (int) ($ic[3] ?? 0) < 1000 ||
        (int) ($m[1] ?? 0) < 350000) throw new RuntimeException('insufficient_build_resources');
}
function d4Image(string $ref): string {
    try {
        $id = d4Run(['timeout', '5', 'docker', 'image', 'inspect', '--format', '{{.Id}}', $ref]);
        return preg_match('/^sha256:[a-f0-9]{64}$/', $id) ? $id : 'none';
    } catch (Throwable $error) { return 'none'; }
}
function d4Container(array $entry): string {
    $id = d4Run(d4Compose($entry, ['ps', '-q', $entry['service']]));
    return preg_match('/^[a-f0-9]{64}$/', $id) ? $id : 'none';
}
function d4Preview(string $project, string $service, string $mode): array {
    $e = d4Policy($project, $service, $mode);
    $json = d4Run(d4Compose($e, ['config', '--format', 'json']));
    $config = json_decode($json, true);
    $svc = $config['services'][$service] ?? null;
    if (!is_array($svc) || !array_key_exists('build', $svc) ||
        (string) ($svc['image'] ?? '') !== $e['imageRef'])
        throw new RuntimeException('not_a_buildable_image_service');
    $context = is_array($svc['build']) ? ($svc['build']['context'] ?? '') : $svc['build'];
    if (realpath((string) $context) !== $e['projectDir'])
        throw new RuntimeException('context_mismatch');
    if ($mode === 'update' && empty($svc['healthcheck'])) throw new RuntimeException('update_requires_healthcheck');
    $sourceSha = d4Source($e);
    $beforeImage = d4Image($e['imageRef']);
    $beforeContainer = d4Container($e);
    if ($mode === 'update' && ($beforeImage === 'none' || $beforeContainer === 'none'))
        throw new RuntimeException('rollback_baseline_missing');
    d4Preflight($e);
    return [
        'host' => (string) gethostname(), 'project' => $project, 'service' => $service,
        'mode' => $mode, 'sourceSha' => $sourceSha, 'imageRef' => $e['imageRef'],
        'beforeImage' => $beforeImage, 'beforeContainer' => $beforeContainer,
        'impact' => $mode === 'build' ? 'no_container_change' : 'service_recreated',
        'rollbackEligible' => $mode === 'update' && $beforeImage !== 'none',
        'checkedAt' => gmdate('c')
    ];
}
function d4File(string $jobId): string {
    if (!preg_match('/^[a-f0-9]{24}$/', $jobId)) throw new RuntimeException('invalid_build_job');
    return d4Dir() . '/' . $jobId . '.json';
}
function d4Write(string $jobId, array $job): void {
    $file = d4File($jobId);
    $tmp = $file . '.' . getmypid() . '.next';
    if (file_put_contents($tmp, json_encode($job, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)) === false)
        throw new RuntimeException('receipt_write_failed');
    chmod($tmp, 0600);
    if (!rename($tmp, $file)) throw new RuntimeException('receipt_rename_failed');
}
function d4Status(string $jobId): array {
    $data = readJson(d4File($jobId));
    if (!$data || ($data['jobId'] ?? '') !== $jobId) return ['status' => 'missing', 'jobId' => $jobId];
    if (in_array($data['status'] ?? '', ['queued', 'running'], true) &&
        time() - (int) ($data['updatedEpoch'] ?? 0) > 300) {
        $data['status'] = 'unknown';
        $data['code'] = 'worker_interrupted';
    }
    $file = d4Dir() . '/' . $jobId . '.log';
    $raw = is_file($file) ? (string) file_get_contents($file) : '';
    $data['logTail'] = substr($raw, -12000);
    return $data;
}
function d4Start(string $jobId, string $release, string $project, string $service, string $mode,
                 string $sourceSha, string $oldImage, string $oldContainer): array {
    d4File($jobId); d4Valid($project, $service, $mode);
    if (!preg_match('/^[a-f0-9]{40}$/', $release) ||
        !preg_match('/^[a-f0-9]{40}$/', $sourceSha) ||
        !preg_match('/^(none|sha256:[a-f0-9]{64})$/', $oldImage) ||
        !preg_match('/^(none|[a-f0-9]{64})$/', $oldContainer)) throw new RuntimeException('invalid_build_identity');
    $guard = fopen(d4Dir() . '/start.lock', 'c');
    if (!$guard || !flock($guard, LOCK_EX | LOCK_NB)) throw new RuntimeException('build_host_busy');
    try {
        if (is_file(d4File($jobId))) return d4Status($jobId);
        if (git(['rev-parse', 'HEAD']) !== $release) throw new RuntimeException('release_changed');
        // Preview is repeated on host, under the start guard; no stale/tracked source build.
        $preview = d4Preview($project, $service, $mode);
        if ($preview['sourceSha'] !== $sourceSha || $preview['beforeImage'] !== $oldImage ||
            $preview['beforeContainer'] !== $oldContainer)
            throw new RuntimeException('preview_stale');
        $job = $preview + ['jobId' => $jobId, 'status' => 'queued', 'code' => 'accepted',
            'startedAt' => gmdate('c'), 'updatedEpoch' => time(), 'releaseSha' => $release];
        d4Write($jobId, $job);
        // Independent host-side PHP worker remains alive across app/container restart.
        $cmd = 'nohup ' . escapeshellarg(PHP_BINARY) . ' '
            . escapeshellarg(RUNTIME_DIR . '/update-agent.php')
            . ' --docker-build-worker ' . escapeshellarg($jobId) . ' >/dev/null 2>&1 &';
        exec($cmd);
        return $job;
    } finally { flock($guard, LOCK_UN); fclose($guard); }
}
function d4Logged(array $args, array $entry, string $file, int $seconds): void {
    $seconds = max(1, min(180, $seconds));
    $args[1] = (string) $seconds;
    $cmd = 'cd ' . escapeshellarg($entry['projectDir']) . ' && '
        . implode(' ', array_map('escapeshellarg', $args));
    // Drain both streams continuously; keep only a bounded rolling 128 KiB host log.
    $process = proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    if (!is_resource($process)) throw new RuntimeException('docker_build_command_unavailable');
    fclose($pipes[0]);
    stream_set_blocking($pipes[1], false);
    stream_set_blocking($pipes[2], false);
    $text = is_file($file) ? (string) file_get_contents($file) : '';
    $text = substr($text, -120000);
    $deadline = microtime(true) + $seconds + 10;
    $flush = 0.0;
    try {
        while (microtime(true) < $deadline) {
            $read = [];
            foreach ([1, 2] as $i) if (!feof($pipes[$i])) $read[] = $pipes[$i];
            if (!$read) break;
            $write = null; $except = null;
            $ready = stream_select($read, $write, $except, 0, 250000);
            if ($ready === false) break;
            foreach ($read as $pipe) {
                $chunk = fread($pipe, 8192);
                if ($chunk === false || $chunk === '') continue;
                $text .= $chunk;
                if (strlen($text) > 131072)
                    $text = "[D4 LOG TRUNCATED: newest output retained]\n" . substr($text, -120000);
            }
            if (microtime(true) - $flush > 1.0) {
                file_put_contents($file, $text, LOCK_EX);
                chmod($file, 0600);
                $flush = microtime(true);
            }
        }
        if (microtime(true) >= $deadline) proc_terminate($process);
    } finally {
        fclose($pipes[1]); fclose($pipes[2]);
        file_put_contents($file, $text, LOCK_EX);
        chmod($file, 0600);
    }
    $exit = proc_close($process);
    if ($exit !== 0) throw new RuntimeException('docker_build_command_failed');
}
function d4Worker(string $jobId): void {
    $job = readJson(d4File($jobId));
    if (!$job || ($job['status'] ?? '') !== 'queued') return;
    $lock = fopen(d4Dir() . '/worker.lock', 'c');
    $deploy = fopen(defined('D4_DEPLOY_LOCK') ? D4_DEPLOY_LOCK : '/tmp/quangit-deploy.lock', 'c');
    if (!$lock || !$deploy || !flock($lock, LOCK_EX | LOCK_NB) || !flock($deploy, LOCK_EX | LOCK_NB)) {
        $job['status'] = 'failed'; $job['code'] = 'deploy_or_worker_busy';
        $job['updatedEpoch'] = time(); d4Write($jobId, $job); return;
    }
    $log = d4Dir() . '/' . $jobId . '.log';
    try {
        $entry = d4Policy($job['project'], $job['service'], $job['mode']);
        $fresh = d4Preview($job['project'], $job['service'], $job['mode']);
        if ($fresh['sourceSha'] !== $job['sourceSha'] ||
            $fresh['beforeImage'] !== $job['beforeImage'] ||
            $fresh['beforeContainer'] !== $job['beforeContainer'] ||
            git(['rev-parse', 'HEAD']) !== $job['releaseSha']) throw new RuntimeException('source_or_target_changed');
        $job['status'] = 'running'; $job['code'] = 'building';
        $job['updatedEpoch'] = time(); d4Write($jobId, $job);
        d4Logged(d4Compose($entry, ['build', $job['service']]), $entry, $log, 180);
        $job['afterImage'] = d4Image($entry['imageRef']);
        if ($job['afterImage'] === 'none') throw new RuntimeException('built_image_missing');
        if ($job['mode'] === 'update') {
            $job['code'] = 'recreating'; $job['updatedEpoch'] = time(); d4Write($jobId, $job);
            try {
                d4Logged(d4Compose($entry, ['up', '-d', '--no-deps', '--no-build',
                    '--force-recreate', $job['service']]), $entry, $log, 75);
                $healthy = false;
                for ($i = 0; $i < 20; $i++) {
                    $container = d4Container($entry);
                    if ($container !== 'none') {
                        try {
                            $health = d4Run(['timeout', '5', 'docker', 'inspect', '--format',
                                '{{.State.Health.Status}}', $container]);
                            if ($health === 'healthy') { $healthy = true; break; }
                        } catch (Throwable $ignored) {}
                    }
                    sleep(2);
                }
                if (!$healthy) throw new RuntimeException('readiness_failed');
            } catch (Throwable $failure) {
                $job['code'] = 'readiness_failed_rollback';
                try {
                    // Re-tag retained old image and recreate via the same Compose config/volumes.
                    d4Logged(['timeout', '15', 'docker', 'image', 'tag',
                        $job['beforeImage'], $entry['imageRef']], $entry, $log, 15);
                    d4Logged(d4Compose($entry, ['up', '-d', '--no-deps', '--no-build',
                        '--force-recreate', $job['service']]), $entry, $log, 75);
                    $job['rollback'] = 'unknown';
                    for ($r = 0; $r < 15; $r++) {
                        $restoredId = d4Container($entry);
                        if ($restoredId !== 'none') {
                            $restoredImage = d4Run(['timeout', '5', 'docker', 'inspect',
                                '--format', '{{.Image}}', $restoredId]);
                            $restoredHealth = d4Run(['timeout', '5', 'docker', 'inspect',
                                '--format', '{{.State.Health.Status}}', $restoredId]);
                            if ($restoredImage === $job['beforeImage'] && $restoredHealth === 'healthy') {
                                $job['rollback'] = 'succeeded';
                                break;
                            }
                        }
                        sleep(2);
                    }
                    // Rollback concerns only the Compose image, not schema or data migrations.
                } catch (Throwable $rollbackError) { $job['rollback'] = 'unknown'; }
                throw $failure;
            }
        }
        $job['status'] = 'succeeded';
        $job['code'] = $job['mode'] === 'build' ? 'image_built_container_unchanged' : 'service_updated_healthy';
    } catch (Throwable $error) {
        $job['status'] = 'failed';
        if (!in_array($job['code'] ?? '', ['readiness_failed_rollback'], true))
            $job['code'] = 'build_or_update_failed';
    } finally {
        $job['finishedAt'] = gmdate('c'); $job['updatedEpoch'] = time();
        d4Write($jobId, $job);
        flock($deploy, LOCK_UN); fclose($deploy);
        flock($lock, LOCK_UN); fclose($lock);
    }
}
