<?php
declare(strict_types=1);
// The existing updater host runs PHP7.4; do not require a host PHP upgrade.
require_once __DIR__ . '/verify-release-evidence.php';
function aoStarts(string $value, string $prefix): bool { return strncmp($value, $prefix, strlen($prefix)) === 0; }
function aoContains(string $value, string $part): bool { return strpos($value, $part) !== false; }
function aoRepo(): string {
    $repo = (string) (aoConfig()['repository'] ?? '/www/wwwroot/quangit.pro');
    if (!aoStarts($repo, '/') || aoContains($repo, '..') || !is_dir($repo)) throw new RuntimeException('repository_not_configured');
    return $repo;
}
function aoGit(array $args, int $max = 262144): string {
    return aoCommand(array_merge(['git', '-C', aoRepo()], $args), 5, $max);
}
function aoSha($value): string {
    if (!is_string($value) || !preg_match('/^[a-f0-9]{40}$/D', $value)) throw new RuntimeException('invalid_sha');
    if (aoGit(['rev-parse', '--verify', $value . '^{commit}']) !== $value) throw new RuntimeException('unknown_sha');
    return $value;
}
function aoPath($value): string {
    if (!is_string($value) || $value === '' || strlen($value) > 4096 || aoContains($value, "\0") || aoContains($value, '\\') || aoStarts($value, '/') || aoStarts($value, '-')) throw new RuntimeException('invalid_path');
    foreach (explode('/', $value) as $part) if ($part === '' || $part === '..' || $part === '.' || aoStarts($part, '.') || in_array($part, ['node_modules', 'backups', 'addon-data', 'leader-scanner', 'android'], true)) throw new RuntimeException('invalid_path');
    return $value;
}
function aoGitFile(string $sha, string $path, bool $unlimited = false): array {
    $spec = $sha . ':' . $path;
    try { $mode = aoGit(['ls-tree', $sha, '--', $path]); } catch (Throwable $e) { return ['exists' => false, 'content' => null, 'sha256' => null]; }
    if ($mode === '') return ['exists' => false, 'content' => null, 'sha256' => null];
    if (!preg_match('/^100(?:644|755) blob /D', $mode)) throw new RuntimeException('not_regular_file');
    // Preserve trailing whitespace: command() is unsuitable for file contents.
    $pipes = []; $process = proc_open(['/usr/bin/timeout', '5', 'git', '-C', aoRepo(), 'show', $spec], [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'a']], $pipes);
    if (!is_resource($process)) throw new RuntimeException('git_read');
    if ($unlimited) ini_set("memory_limit", "-1");
    $content = stream_get_contents($pipes[1], $unlimited ? -1 : 2097153); fclose($pipes[1]);
    if (proc_close($process) !== 0 || (!$unlimited && strlen((string) $content) > 2097152) || aoContains((string) $content, "\0") || !preg_match('//u', (string) $content)) throw new RuntimeException('binary_or_limit');
    return ['exists' => true, 'content' => $content, 'sha256' => hash('sha256', (string) $content)];
}
function aoGithubRead(string $endpoint): array {
    if (!in_array($endpoint, ['/pulls?state=open&per_page=30', '/actions/runs?event=pull_request&per_page=30'], true)) throw new RuntimeException('github_endpoint');
    static $repository = null;
    if ($repository === null) {
        $candidate = releaseEvidenceRepository();
        $info = releaseEvidenceApi('');
        if (($info['id'] ?? 0) !== PRODUCTION_REPOSITORY_ID || ($info['full_name'] ?? '') !== $candidate
            || ($info['private'] ?? false) !== true) throw new RuntimeException('github_unverified_repository');
        $repository = $candidate;
    }
    $file = getenv('UPDATE_GITHUB_TOKEN_FILE') ?: '/www/server/app-update/github-token';
    $token = is_file($file) ? trim((string) file_get_contents($file)) : '';
    if ($token === '' || preg_match('/[\r\n]/', $token)) throw new RuntimeException('github_not_configured');
    $context = stream_context_create(['http' => ['method' => 'GET', 'timeout' => 3, 'ignore_errors' => true,
        'header' => "Accept: application/vnd.github+json\r\nUser-Agent: Admin-Operations\r\nAuthorization: Bearer " . $token . "\r\n"],
        'ssl' => ['verify_peer' => true, 'verify_peer_name' => true]]);
    $raw = @file_get_contents('https://api.github.com/repos/' . $repository . $endpoint, false, $context, 0, 1048577);
    if ($raw === false || strlen($raw) > 1048576 || !preg_match('~^HTTP/\S+ 200~', $http_response_header[0] ?? '')) throw new RuntimeException('github_unavailable');
    $value = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
    if (!is_array($value)) throw new RuntimeException('github_invalid_response');
    return $value;
}
function aoBranches(): array {
    $raw = aoGit(['for-each-ref', '--sort=-committerdate', '--count=100', '--format=%(refname:short)%09%(objectname)%09%(committerdate:iso8601-strict)', 'refs/heads', 'refs/remotes/origin']);
    $items = [];
    foreach (preg_split('/\R/', $raw) as $line) {
        $parts = explode("\t", $line); if (count($parts) !== 3) continue;
        $items[] = ['branch' => $parts[0], 'sha' => $parts[1], 'committedAt' => $parts[2]];
    }
    $prs = aoTry(function () {
        $records = aoGithubRead('/pulls?state=open&per_page=30');
        $runs = aoTry(fn() => aoGithubRead('/actions/runs?event=pull_request&per_page=30'));
        $checks = [];
        foreach ($runs['data']['workflow_runs'] ?? [] as $run) {
            $key = ($run['head_sha'] ?? '') . ':' . ($run['path'] ?? '');
            if (isset($checks[$key])) continue;
            $checks[$key] = ['sha' => $run['head_sha'], 'name' => $run['name'] ?? '', 'status' => $run['status'] ?? '', 'conclusion' => $run['conclusion'] ?? '', 'url' => $run['html_url'] ?? ''];
        }
        return array_map(fn($record) => ['number' => $record['number'], 'title' => $record['title'], 'branch' => $record['head']['ref'], 'sha' => $record['head']['sha'], 'url' => $record['html_url'],
            'checks' => array_values(array_filter($checks, fn($check) => $check['sha'] === $record['head']['sha'])), 'checkCoverage' => 'latest_30_workflow_runs_not_merge_authorization'], array_slice($records, 0, 30));
    });
    return ['measuredAt' => gmdate('c'), 'items' => $items, 'pullRequests' => $prs, 'desiredSha' => aoGit(['rev-parse', 'refs/remotes/origin/main']), 'checkoutSha' => aoGit(['rev-parse', 'HEAD']), 'coverage' => 'local_refs_max_100_no_automatic_fetch_github_prs_30_runs_30'];
}
function aoStageGuard(string $id, callable $action) {
    $slot = hexdec(substr(aoToken($id), 0, 2)) % 32;
    $handle = fopen(aoState() . '/stage-slot-' . $slot . '.lock', 'c');
    if (!$handle || !flock($handle, LOCK_EX)) throw new RuntimeException('staging_lock');
    try { return $action(); } finally { flock($handle, LOCK_UN); fclose($handle); }
}
function aoLockDigest(string $content): string {
    $lock = json_decode($content, true, 512, JSON_THROW_ON_ERROR);
    // Release numbers do not change installed dependencies. Every resolved
    // dependency, integrity hash and lockfile setting remains part of the pin.
    unset($lock['version'], $lock['packages']['']['version']);
    return hash('sha256', json_encode($lock, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
}
function aoStageList(array $input): array {
    $owner = aoToken($input['owner'] ?? null); $items = [];
    foreach (glob(aoState() . '/stage-*.json') ?: [] as $file) {
        $record = aoRead($file);
        if (($record['owner'] ?? '') === $owner) $items[] = $record;
    }
    usort($items, fn($a, $b) => strcmp($b['createdAt'] ?? '', $a['createdAt'] ?? ''));
    return ['items' => array_slice($items, 0, 50), 'measuredAt' => gmdate('c')];
}
function aoStageOrigin(): string {
    $origin = (string) (aoConfig()['stagingOrigin'] ?? 'http://localhost:3000');
    if (!preg_match('~^http://(?:localhost|127\.0\.0\.1):([0-9]{2,5})$~D', $origin, $parts) || (int) $parts[1] < 1024 || (int) $parts[1] > 65535) throw new RuntimeException('staging_loopback_origin_required');
    return $origin;
}
function aoStageBase(): string {
    $dir = defined('AO_STAGING_DIR') ? AO_STAGING_DIR : '/var/lib/quangit-staging';
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) throw new RuntimeException('staging_state_unavailable');
    return $dir;
}
function aoStageNames(string $id): array {
    $id = aoToken($id); $name = 'quangit-stage-' . $id;
    return ['app' => $name . '-app', 'mongo' => $name . '-mongo', 'redis' => $name . '-redis', 'network' => $name . '-net', 'data' => $name . '-data', 'uploads' => $name . '-uploads', 'addons' => $name . '-addons'];
}
function aoStagePreviewFirewall(string $id, string $operation): void {
    $interface = 'qed' . substr(aoToken($id), 0, 12);
    $rule = ['INPUT', '-i', $interface, '-m', 'conntrack', '!', '--ctstate', 'ESTABLISHED,RELATED',
        '-m', 'comment', '--comment', 'quangit-editor-preview-' . $id, '-j', 'DROP'];
    $current = aoTry(fn() => aoCommand(array_merge(['iptables', '-w', '3', '-C'], $rule), 5));
    if ($operation === 'apply' && $current['state'] !== 'available')
        aoCommand(array_merge(['iptables', '-w', '3', '-I'], $rule), 5);
    if ($operation === 'remove' && $current['state'] === 'available')
        aoCommand(array_merge(['iptables', '-w', '3', '-D'], $rule), 5);
}

function aoStageRemove(array $record): array {
    // Failure to inspect Docker is not proof that a resource has disappeared.
    $preview = !empty($record['previewOrigin']);
    aoCommand(['docker', 'info', '--format', '{{.ID}}'], $preview ? 10 : 2);
    $names = aoStageNames($record['id']);
    foreach (['app', 'mongo', 'redis'] as $kind) {
        try {
            $raw = json_decode(aoCommand(['docker', 'inspect', $names[$kind]], 2), true)[0] ?? [];
            if (($raw['Config']['Labels']['quangit.operations.stage'] ?? '') !== $record['id']) throw new RuntimeException('staging_identity_mismatch');
            aoCommand(['docker', 'rm', '-f', $names[$kind]], $preview ? 15 : 5);
        } catch (Throwable $error) {
            $exists = aoTry(fn() => aoCommand(['docker', 'inspect', $names[$kind]], 2));
            if ($exists['state'] === 'available') throw $error;
        }
    }
    foreach (['data', 'uploads', 'addons'] as $kind) {
        $volume = aoTry(fn() => json_decode(aoCommand(['docker', 'volume', 'inspect', $names[$kind]], 2), true)[0]);
        if ($volume['state'] === 'available') {
            if (($volume['data']['Labels']['quangit.operations.stage'] ?? '') !== $record['id']) throw new RuntimeException('staging_identity_mismatch');
            aoCommand(['docker', 'volume', 'rm', $names[$kind]], $preview ? 10 : 3);
        }
    }
    $net = aoTry(fn() => json_decode(aoCommand(['docker', 'network', 'inspect', $names['network']], 2), true)[0]);
    if ($net['state'] === 'available') {
        if (($net['data']['Labels']['quangit.operations.stage'] ?? '') !== $record['id']) throw new RuntimeException('staging_identity_mismatch');
        aoCommand(['docker', 'network', 'rm', $names['network']], $preview ? 10 : 3);
    }
    if ($preview) {
        $label = 'label=quangit.operations.stage=' . $record['id'];
        foreach ([['ps', '-aq'], ['volume', 'ls', '-q'], ['network', 'ls', '-q']] as $listing) {
            if (aoCommand(array_merge(['docker'], $listing, ['--filter', $label]), 10) !== '')
                throw new RuntimeException('staging_cleanup_incomplete');
        }
        aoStagePreviewFirewall($record['id'], 'remove');
    }
    $dir = aoStageBase() . '/' . $record['id'];
    if (is_dir($dir) && !is_link($dir)) aoCommand(['rm', '-rf', '--', $dir], 3);
    aoCapacityRelease(['id' => $record['id'], 'owner' => $record['owner']]);
    return ['id' => $record['id'], 'status' => 'stopped', 'stoppedAt' => gmdate('c')];
}
function aoStageStart(array $input, ?string $previewOrigin = null, array $previewPins = []): array {
    $config = aoConfig();
    if ($previewOrigin === null && ($config['stagingEnabled'] ?? false) !== true) throw new RuntimeException('staging_not_configured');
    $origin = $previewOrigin ?? aoStageOrigin();
    $id = aoToken($input['id'] ?? null); $owner = aoToken($input['owner'] ?? null);
    $requestedSha = $input['sha'] ?? null;
    if (!is_string($requestedSha) || !preg_match('/^[a-f0-9]{40}$/D', $requestedSha)) throw new RuntimeException('invalid_sha');
    try { $sha = aoSha($requestedSha); }
    catch (Throwable $error) {
        if (($config['stagingAllowFetch'] ?? false) !== true) throw $error;
        // Fetch only an exact object from the root-configured repository origin.
        // No URL/ref/checkout or FETCH_HEAD is supplied by the API caller.
        aoCommand(['git', '-C', aoRepo(), 'fetch', '--no-tags', '--no-write-fetch-head', 'origin', $requestedSha], 15);
        $sha = aoSha($requestedSha);
    }
    $ttl = (int) ($input['ttlSeconds'] ?? 1800);
    if ($ttl < 60 || $ttl > 3600) throw new RuntimeException('invalid_ttl');
    $image = (string) ($previewPins['stagingImage'] ?? $config['stagingImage'] ?? '');
    if (!preg_match('/^sha256:[a-f0-9]{64}$/D', $image)) throw new RuntimeException('pinned_staging_image_required');
    $file = aoState() . '/stage-' . $id . '.json';
    $existing = aoRead($file);
    if ($existing) {
        if (($existing['owner'] ?? '') !== $owner || ($existing['sha'] ?? '') !== $sha) throw new RuntimeException('staging_conflict');
        if (($existing['previewOrigin'] ?? null) !== $previewOrigin) throw new RuntimeException('staging_conflict');
        return aoStageState($input);
    }
    $lockHash = aoLockDigest(aoGitFile($sha, 'package-lock.json', true)['content']);
    if ($lockHash !== ($previewPins['stagingLockSha256'] ?? $config['stagingLockSha256'] ?? '')) throw new RuntimeException('staging_runtime_dependency_mismatch');
    foreach (glob(aoState() . '/stage-*.json') ?: [] as $old) {
        $receipt = aoRead($old);
        if (($receipt['status'] ?? '') === 'stopped' && ($receipt['expiresAtUnix'] ?? 0) < time() - 86400) @unlink($old);
    }
    if (count(glob(aoState() . '/stage-*.json') ?: []) >= 200) throw new RuntimeException('staging_receipt_budget');
    // Idempotent capacity lease comes before any filesystem/container allocation.
    aoCapacityReserve(['id' => $id, 'owner' => $owner, 'purpose' => 'staging', 'diskBytes' => 1073741824, 'memoryBytes' => 1006632960, 'ttlSeconds' => $ttl]);
    $names = aoStageNames($id); $dir = aoStageBase() . '/' . $id;
    $allocateTimeout = $previewOrigin === null ? 3 : 12;
    $launchTimeout = $previewOrigin === null ? 6 : 15;
    $record = ['id' => $id, 'owner' => $owner, 'sha' => $sha, 'status' => 'starting', 'createdAt' => gmdate('c'), 'expiresAtUnix' => time() + $ttl, 'expiresAt' => gmdate('c', time() + $ttl),
        'resources' => ['appMemoryBytes' => 402653184, 'mongoMemoryBytes' => 536870912, 'redisMemoryBytes' => 67108864, 'cpus' => 1.5, 'workspaceTmpfsBytes' => 268435456, 'databaseTmpfsBytes' => 402653184],
        'access' => 'ssh_tunnel_to_internal_container_only', 'accessOrigin' => $origin, 'localPort' => (int) parse_url($origin, PHP_URL_PORT), 'productionCredentials' => false, 'isolation' => 'internal_network_dedicated_tmpfs_volumes_readonly_git_snapshot'];
    if ($previewOrigin !== null) $record['previewOrigin'] = $previewOrigin;
    aoWrite($file, $record);
    try {
        mkdir($dir, 0700, true); mkdir($dir . '/source', 0755, true); chmod($dir . '/source', 0755); chmod($dir, 0755);
        $archive = $dir . '/source.tar';
        $paths = ['app.js', 'server.js', 'instrumentation.js', 'package.json', 'package-lock.json', 'services', 'routers', 'middleware', 'models', 'migrations', 'locales', 'public', 'views', 'scripts', 'examples', 'android/native/debug-certificate.json', 'android/native/review-certificate.json'];
        $previewTarget = 'ops/code-editor-preview-target.json';
        if (aoGitFile($sha, $previewTarget)['exists']) $paths[] = $previewTarget;
        if ($previewOrigin !== null) $paths = array_merge($paths, ['admin-assets', 'ops/ci-required-suites.json', 'ops/ci-consolidated-suites.json', 'ops/ci-test-registry.json', 'config/task-coverage.json']);
        aoCommand(array_merge(['git', '-C', aoRepo(), 'archive', '--format=tar', '--output=' . $archive, $sha, '--'], $paths), $previewOrigin === null ? 8 : 45);
        // Git snapshot only; no .env, ignored uploads, host keys or writable production mounts.
        aoCommand(['tar', '-xf', $archive, '-C', $dir . '/source', '--no-same-owner'], $previewOrigin === null ? 5 : 20);
        unlink($archive);
        // Only two public app-link certificate manifests enter android/;
        // no APK source, signing material or build tree enters this snapshot.
        foreach (['.git', '.env', 'leader-scanner', 'node_modules', 'backups', 'addon-data'] as $part) {
            $path = $dir . '/source/' . $part;
            if (file_exists($path) || is_link($path)) aoCommand(['rm', '-rf', '--', $path], 3);
        }
        // Reject any link in the snapshot, including links to host or image files.
        $links = aoCommand(['find', $dir . '/source', '-type', 'l', '-print', '-quit'], $previewOrigin === null ? 2 : 8);
        if ($links !== '') throw new RuntimeException('staging_symlink_not_allowed');
        $seed = $dir . '/source';
        if ($previewOrigin !== null) {
            $seed = $dir . '/seed';
            if (!mkdir($seed, 0755) || !rename($dir . '/source', $seed . '/base') || !symlink('base', $seed . '/current'))
                throw new RuntimeException('preview_seed_failed');
            chmod($seed, 0755);
        }
        $record['phase'] = 'network'; aoWrite($file, $record);
        $networkArgs = ['docker', 'network', 'create', '--internal', '--label', 'quangit.operations.stage=' . $id];
        if ($previewOrigin !== null) {
            $networkArgs = array_merge($networkArgs, ['--ipv6=false', '--opt', 'com.docker.network.bridge.name=qed' . substr($id, 0, 12)]);
            aoStagePreviewFirewall($id, 'apply');
        }
        aoCommand(array_merge($networkArgs, [$names['network']]), $allocateTimeout);
        $record['phase'] = 'volumes'; aoWrite($file, $record);
        foreach (['data' => '384m', 'uploads' => '192m', 'addons' => '64m'] as $kind => $size) aoCommand(['docker', 'volume', 'create', '--label', 'quangit.operations.stage=' . $id, '--driver', 'local', '--opt', 'type=tmpfs', '--opt', 'device=tmpfs', '--opt', 'o=size=' . $size . ',uid=1000,gid=1000', $names[$kind]], $allocateTimeout);
        $base = ['docker', 'run', '-d', '--pull=never', '--label', 'quangit.operations.managed=true', '--label', 'quangit.operations.stage=' . $id, '--network', $names['network'], '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128', '--log-opt=max-size=1m', '--log-opt=max-file=1'];
        $record['phase'] = 'mongodb'; aoWrite($file, $record);
        aoCommand(array_merge($base, ['--name', $names['mongo'], '--user=1000:1000', '--memory=512m', '--cpus=0.5', '--ulimit', 'nofile=64000:64000', '--read-only', '--tmpfs', '/tmp:rw,nosuid,nodev,size=16m', '--tmpfs', '/data/configdb:rw,nosuid,nodev,size=16m,uid=1000,gid=1000', '-v', $names['data'] . ':/data/db', 'mongo:7', 'mongod', '--bind_ip_all', '--wiredTigerCacheSizeGB', '0.25']), $launchTimeout);
        $record['phase'] = 'redis'; aoWrite($file, $record);
        aoCommand(array_merge($base, ['--name', $names['redis'], '--user=1000:1000', '--memory=64m', '--cpus=0.25', '--read-only', '--tmpfs', '/data:rw,nosuid,nodev,size=16m,uid=1000,gid=1000', 'redis:8-alpine', 'redis-server', '--save', '', '--appendonly', 'no', '--maxmemory', '32mb', '--maxmemory-policy', 'allkeys-lru']), $launchTimeout);
        $env = ['NODE_ENV=production', 'HOST=0.0.0.0', 'PORT=3000', 'APP_URL=' . $origin, 'APP_NAME=QuangIT private staging', 'MONGO_URI=mongodb://' . $names['mongo'] . ':27017/staging_' . $id,
            'REDIS_URL=redis://' . $names['redis'] . ':6379', 'CACHE_DRIVER=redis', 'REDIS_PREFIX=stage_' . $id, 'SESSION_SECRET=' . bin2hex(random_bytes(32)), 'JWT_SECRET=' . bin2hex(random_bytes(32)),
            'TOTP_ENCRYPTION_KEY=' . bin2hex(random_bytes(32)), 'RELEASE_SHA=' . $sha, 'ADMIN_OPERATIONS_ENABLED=false', 'BANKING_BROWSER_MODE=disabled', 'DISABLE_ANDROID_AUTOMATION=true',
            'STAGING_SANDBOX=true', 'NODE_OPTIONS=--max-old-space-size=256'];
        if ($previewOrigin !== null) $env = array_merge($env, ['CODE_EDITOR_PREVIEW_SANDBOX=true', 'TRUST_PROXY=1']);
        file_put_contents($dir . '/runtime.env', implode("\n", $env) . "\n"); chmod($dir . '/runtime.env', 0600);
        $record['phase'] = 'application'; aoWrite($file, $record);
        if ($previewOrigin !== null) $base = array_merge($base, ['--user=1000:1000', '--init']);
        aoCommand(array_merge($base, ['--name', $names['app'], '--memory=384m', '--cpus=0.75', '--read-only', '--tmpfs', '/workspace:rw,exec,nosuid,nodev,size=256m,uid=1000,gid=1000',
            '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=32m,uid=1000,gid=1000', '-v', $names['uploads'] . ':/workspace/public', '-v', $names['addons'] . ':/workspace/addon-data',
            '-v', $seed . ':/seed:ro', '-v', __DIR__ . '/admin-staging-runtime.cjs:/runtime/start.cjs:ro', '--env-file', $dir . '/runtime.env', '--entrypoint', 'node', $image, '/runtime/start.cjs']), $launchTimeout);
        unlink($dir . '/runtime.env');
        $record['phase'] = 'port'; aoWrite($file, $record);
        $network = json_decode(aoCommand(['docker', 'inspect', '--format', '{{json .NetworkSettings.Networks}}', $names['app']], $previewOrigin === null ? 2 : 10), true);
        $address = $network[$names['network']]['IPAddress'] ?? '';
        if (!filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) throw new RuntimeException('staging_private_endpoint_unavailable');
        $record['address'] = $address; $record['port'] = 3000; $record['hostPortPublished'] = false;
        $record['access'] = 'ssh_tunnel_to_internal_container_only'; aoWrite($file, $record);
        return $record;
    } catch (Throwable $error) {
        try { aoStageRemove($record); } catch (Throwable $ignored) {}
        if ($previewOrigin !== null) $record['expiresAtUnix'] = time();
        $record['status'] = 'failed'; $record['error'] = 'staging_start_failed_' . ($record['phase'] ?? 'source'); aoWrite($file, $record);
        throw $error;
    }
}
function aoStageState(array $input): array {
    $id = aoToken($input['id'] ?? null); $owner = aoToken($input['owner'] ?? null); $file = aoState() . '/stage-' . $id . '.json'; $record = aoRead($file);
    if (!$record || ($record['owner'] ?? '') !== $owner) throw new RuntimeException('staging_owner');
    if (($record['expiresAtUnix'] ?? 0) <= time() && ($record['status'] ?? '') !== 'stopped') {
        $record = array_merge($record, aoStageRemove($record)); aoWrite($file, $record);
    }
    if ($record['status'] === 'stopped') return $record;
    $names = aoStageNames($id);
    $preview = !empty($record['previewOrigin']);
    $state = $preview ? ['state' => 'not_requested', 'data' => ['Running' => true]] :
        aoTry(fn() => json_decode(aoCommand(['docker', 'inspect', '--format', '{{json .State}}', $names['app']], 2), true));
    $curl = ['curl', '--noproxy', '*', '--fail', '--silent', '--max-time', $preview ? '4' : '1'];
    if ($preview) {
        $curl = array_merge($curl, ['--header', 'Host: ' . parse_url($record['previewOrigin'], PHP_URL_HOST), '--header', 'X-Forwarded-Proto: https']);
    }
    $health = isset($record['port']) ?
        aoTry(fn() => json_decode(aoCommand(array_merge($curl, ['http://' . $record['address'] . ':' . $record['port'] . '/api/system/ready']), $preview ? 5 : 2), true)) :
        ['state' => 'unavailable'];
    $record['status'] = $health['state'] === 'available' && !empty($health['data']['ready']) && ($health['data']['release']['releaseSha'] ?? '') === $record['sha'] ? 'ready' : (($state['data']['Running'] ?? false) ? 'starting' : 'failed');
    $record['health'] = $health; $record['containerState'] = $state; aoWrite($file, $record);
    return $record;
}
function aoStageStop(array $input): array {
    $id = aoToken($input['id'] ?? null); $owner = aoToken($input['owner'] ?? null); $file = aoState() . '/stage-' . $id . '.json'; $record = aoRead($file);
    if (!$record || ($record['owner'] ?? '') !== $owner) throw new RuntimeException('staging_owner');
    $record = array_merge($record, aoStageRemove($record)); aoWrite($file, $record); return $record;
}
function aoStageReap(): array {
    $items = []; $failures = 0;
    // Admission bounds this registry. Scan every receipt so old stopped records
    // cannot starve newly expired resources after the first hundred entries.
    foreach (glob(aoState() . '/stage-*.json') ?: [] as $file) {
        $record = aoRead($file);
        if (!preg_match('/^[a-f0-9]{32}$/D', $record['id'] ?? '')) continue;
        if (($record['status'] ?? '') === 'stopped') {
            if (($record['expiresAtUnix'] ?? 0) < time() - 86400) @unlink($file);
            continue;
        }
        if (($record['expiresAtUnix'] ?? 0) > time()) continue;
        try {
            $result = aoStageGuard($record['id'], function () use ($file) {
                $current = aoRead($file);
                if (!$current || ($current['status'] ?? '') === 'stopped' || ($current['expiresAtUnix'] ?? 0) > time()) return null;
                $result = aoStageRemove($current); aoWrite($file, array_merge($current, $result)); return $result;
            });
            if ($result) $items[] = $result;
        } catch (Throwable $ignored) { $failures++; }
    }
    return ['items' => $items, 'failures' => $failures, 'measuredAt' => gmdate('c')];
}
function aoDependencyScan(): array {
    $file = aoState() . '/dependencies.json'; $cached = aoRead($file);
    if (($cached['measuredAtUnix'] ?? 0) > time() - 3600) return $cached;
    $lock = json_decode((string) file_get_contents(aoRepo() . '/package-lock.json'), true); $items = [];
    foreach ($lock['packages'] ?? [] as $name => $data) {
        if ($name === '' || count($items) >= 3000) continue;
        $items[] = ['path' => $name, 'version' => $data['version'] ?? '', 'dev' => $data['dev'] ?? false, 'integrityPresent' => isset($data['integrity'])];
    }
    // npm audit exits 1 when vulnerabilities exist; parse structured JSON without
    // exposing npm registry URLs, tokens, detailed logs, or automatically fixing dependencies.
    $audit = ['state' => 'not_configured'];
    try {
        $pipes = []; $proc = proc_open(['/usr/bin/timeout', '12', 'npm', '--prefix', aoRepo(), 'audit', '--json', '--ignore-scripts', '--omit=dev'], [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'a']], $pipes);
        if (is_resource($proc)) {
            $raw = stream_get_contents($pipes[1], 1048576); fclose($pipes[1]); $code = proc_close($proc); $data = json_decode((string) $raw, true);
            $advisories = [];
            foreach (array_slice($data['vulnerabilities'] ?? [], 0, 50) as $name => $item) {
                $via = [];
                foreach ($item['via'] ?? [] as $entry) if (is_array($entry)) $via[] = ['id' => $entry['source'] ?? null, 'title' => substr((string) ($entry['title'] ?? ''), 0, 240), 'severity' => $entry['severity'] ?? '', 'url' => preg_match('~^https://github.com/advisories/[A-Za-z0-9-]+$~D', (string) ($entry['url'] ?? '')) ? $entry['url'] : null];
                $advisories[] = ['package' => $name, 'severity' => $item['severity'] ?? '', 'range' => $item['range'] ?? '', 'advisories' => $via];
            }
            $audit = isset($data['metadata']['vulnerabilities']) ? ['state' => 'available', 'counts' => $data['metadata']['vulnerabilities'], 'advisories' => $advisories, 'exitCode' => $code] : ['state' => 'unavailable'];
        }
    } catch (Throwable $ignored) { $audit = ['state' => 'unavailable']; }
    $result = ['measuredAt' => gmdate('c'), 'measuredAtUnix' => time(), 'source' => 'package-lock.json/npm-audit', 'lockSha256' => hash_file('sha256', aoRepo() . '/package-lock.json'), 'items' => $items, 'cve' => $audit, 'automaticUpgrade' => false];
    aoWrite($file, $result); return $result;
}
function aoSourceDispatch(string $action, array $input): array {
    switch ($action) {
        case 'branches': return aoBranches();
        case 'compare':
            $base = aoSha($input['baseSha'] ?? null); $target = aoSha($input['targetSha'] ?? null); $path = aoPath($input['path'] ?? null);
            if (!empty($input['mergeBase'])) $base = aoSha(aoGit(['merge-base', $base, $target]));
            return ['path' => $path, 'baseSha' => $base, 'targetSha' => $target, 'base' => aoGitFile($base, $path, !empty($input['unlimited'])), 'theirs' => aoGitFile($target, $path, !empty($input['unlimited']))];
        case 'staging-start': return aoStageGuard(aoToken($input['id'] ?? null), fn() => aoStageStart($input));
        case 'staging-state': return aoStageGuard(aoToken($input['id'] ?? null), fn() => aoStageState($input));
        case 'staging-stop': return aoStageGuard(aoToken($input['id'] ?? null), fn() => aoStageStop($input));
        case 'staging-list': return aoStageList($input);
        case 'dependency-scan': return aoDependencyScan();
        default: throw new RuntimeException('command_not_allowed');
    }
}
