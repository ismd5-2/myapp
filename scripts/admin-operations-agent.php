<?php
declare(strict_types=1);
// This worker accepts structured operations only. Never expose an interactive shell
// or a Docker socket to the application. Install this file outside the writable repo.
function aoConfig(): array {
    $file = defined('AO_CONFIG_FILE') ? AO_CONFIG_FILE : '/www/server/app-update/admin-operations.json';
    $value = is_file($file) ? json_decode((string) file_get_contents($file), true) : [];
    return is_array($value) ? $value : [];
}
function aoState(): string {
    $dir = defined('AO_STATE_DIR') ? AO_STATE_DIR : '/www/backup/app-updates/admin-operations';
    if (!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) throw new RuntimeException('state_unavailable');
    return $dir;
}
function aoWrite(string $file, array $value): void {
    $temp = $file . '.' . bin2hex(random_bytes(6)) . '.tmp';
    if (file_put_contents($temp, json_encode($value, JSON_UNESCAPED_SLASHES), LOCK_EX) === false) throw new RuntimeException('state_write_failed');
    chmod($temp, 0600);
    if (!rename($temp, $file)) throw new RuntimeException('state_write_failed');
}
function aoRead(string $file): array {
    $value = is_file($file) ? json_decode((string) file_get_contents($file), true) : [];
    return is_array($value) ? $value : [];
}
function aoCommand(array $parts, int $seconds = 3, int $max = 131072): string {
    $cmd = ['/usr/bin/timeout', '--signal=TERM', '--kill-after=1', (string) $seconds];
    $cmd = array_merge($cmd, $parts);
    $pipes = [];
    $process = proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'a']], $pipes);
    if (!is_resource($process)) throw new RuntimeException('collector_unavailable');
    fclose($pipes[0]);
    $out = stream_get_contents($pipes[1], $max + 1);
    fclose($pipes[1]);
    $code = proc_close($process);
    if ($code !== 0 || strlen((string) $out) > $max) throw new RuntimeException('command_failed_' . basename((string) $parts[0]) . '_' . $code);
    return trim((string) $out);
}
function aoFile(string $file): string {
    $value = @file_get_contents($file, false, null, 0, 131072);
    return $value === false ? '' : trim($value);
}
function aoTry(callable $read): array {
    try { return ['state' => 'available', 'data' => $read()]; }
    catch (Throwable $error) { return ['state' => 'unavailable', 'data' => null]; }
}
function aoMount(string $path): array {
    $lines = preg_split('/\R/', aoCommand(['df', '-P', '-B1', $path]));
    $cols = preg_split('/\s+/', trim((string) end($lines)));
    $inodeLines = preg_split('/\R/', aoCommand(['df', '-Pi', $path]));
    $inode = preg_split('/\s+/', trim((string) end($inodeLines)));
    if (count($cols) < 6 || !is_numeric($cols[1])) throw new RuntimeException('unknown_mount');
    return ['path' => $path, 'mount' => $cols[5], 'device' => $cols[0], 'totalBytes' => (float) $cols[1], 'usedBytes' => (float) $cols[2],
        'availableBytes' => (float) $cols[3], 'usedPercent' => (float) rtrim($cols[4], '%'),
        'inodeTotal' => (float) ($inode[1] ?? 0), 'inodeAvailable' => (float) ($inode[3] ?? 0), 'inodeUsedPercent' => (float) rtrim((string) ($inode[4] ?? ''), '%')];
}
function aoMemory(): array {
    $result = [];
    foreach (preg_split('/\R/', aoFile('/proc/meminfo')) as $line) {
        if (preg_match('/^(MemTotal|MemAvailable|SwapTotal|SwapFree):\s+([0-9]+) kB$/D', $line, $m)) $result[$m[1] . 'Bytes'] = (float) $m[2] * 1024;
    }
    return $result;
}
function aoContainerSha(array $env): ?string {
    foreach ($env as $entry) if (preg_match('/^RELEASE_SHA=([a-f0-9]{40})$/D', $entry, $m)) return $m[1];
    return null;
}
function aoContainers(): array {
    $ids = preg_split('/\R/', aoCommand(['docker', 'ps', '-aq', '--no-trunc']));
    $ids = array_slice(array_values(array_filter($ids, fn($id) => preg_match('/^[a-f0-9]{64}$/D', $id))), 0, 32);
    if (!$ids) return ['items' => [], 'coverage' => 'bounded_32'];
    $records = json_decode(aoCommand(array_merge(['docker', 'inspect'], $ids), 5, 2097152), true);
    return ['coverage' => 'bounded_32', 'items' => array_map(function ($record) {
        return ['id' => $record['Id'], 'name' => ltrim($record['Name'], '/'), 'image' => $record['Image'], 'state' => $record['State']['Status'],
            'oomKilled' => $record['State']['OOMKilled'] ?? null, 'restartCount' => $record['RestartCount'] ?? null,
            'releaseSha' => aoContainerSha($record['Config']['Env'] ?? []),
            'memoryLimitBytes' => $record['HostConfig']['Memory'] ?? null, 'nanoCpus' => $record['HostConfig']['NanoCpus'] ?? null,
            'mounts' => array_map(fn($mount) => ['type' => $mount['Type'], 'source' => $mount['Source'], 'destination' => $mount['Destination'], 'writable' => $mount['RW']], $record['Mounts'] ?? [])];
    }, is_array($records) ? $records : [])];
}
function aoAttribution(): array {
    $file = aoState() . '/attribution.json'; $cache = aoRead($file);
    if (($cache['measuredAtUnix'] ?? 0) > time() - 300) return $cache;
    $paths = [
        'uploads' => '/www/wwwroot/quangit.pro/public/uploads', 'addons' => '/www/wwwroot/quangit.pro/addons',
        'backup' => '/www/backup/app-updates', 'docker' => '/var/lib/docker', 'source' => '/www/wwwroot/quangit.pro',
        'worktrees' => '/opt/ismd5/worktrees', 'staging' => '/var/lib/ismd5-staging'
    ];
    $items = [];
    foreach ($paths as $owner => $path) {
        if (!is_dir($path)) { $items[] = ['owner' => $owner, 'path' => $path, 'state' => 'not_configured', 'bytes' => null]; continue; }
        $result = aoTry(fn() => aoCommand(['du', '-sx', '-B1', $path], 1));
        $items[] = ['owner' => $owner, 'path' => $path, 'state' => $result['state'], 'bytes' => $result['data'] !== null ? (float) preg_split('/\s+/', $result['data'])[0] : null,
            'estimate' => true, 'protected' => true, 'note' => 'allocated_blocks_overlapping_paths_not_additive'];
    }
    $cache = ['measuredAtUnix' => time(), 'measuredAt' => gmdate('c'), 'items' => $items, 'budgetSeconds' => 7, 'coverage' => 'fixed_paths_allocated_blocks'];
    aoWrite($file, $cache); return $cache;
}
// Volume sources come from the local Docker inventory, never from a snapshot request.
function aoDiskVolumes(array $containers): array {
    $volumes = [];
    $groups = ['/app/backups' => 'backup', '/data/db' => 'mongodb', '/data/configdb' => 'mongodb',
        '/app/addon-data' => 'files', '/app/public/uploads' => 'files',
        '/app/public/uploads/avatars' => 'files', '/app/public/uploads/site' => 'files'];
    foreach ($containers['data']['items'] ?? [] as $container) {
        foreach ($container['mounts'] ?? [] as $mount) {
            $group = $groups[$mount['destination'] ?? ''] ?? null;
            if (!$group || ($mount['type'] ?? '') !== 'volume') continue;
            if (!preg_match('~^/var/lib/docker/volumes/([a-zA-Z0-9][a-zA-Z0-9_.-]{0,254})/_data$~D', $mount['source'] ?? '', $match)) continue;
            if (isset($volumes[$match[1]]) && $volumes[$match[1]] !== $group) throw new RuntimeException('ambiguous_volume');
            $volumes[$match[1]] = $group;
        }
    }
    return $volumes;
}

function aoDiskDelta(array $disk, array $previous, int $target): ?array {
    $best = 3601;
    $delta = null;
    foreach ($previous as $point) {
        $gap = abs($point['at'] - $target);
        if ($gap >= $best) continue;
        $old = $point['disks'][$disk['id']] ?? null;
        if (!$old || $old['scope'] !== $disk['scope']) continue;
        $best = $gap;
        $delta = ['at' => $point['at'], 'used' => $disk['used'] - $old['used'], 'groups' => [],
            'other' => !$old['partial'] && !$disk['partial'] ? $disk['other'] - $old['other'] : null];
        foreach ($disk['groups'] as $group => $item) {
            $before = $old['groups'][$group] ?? null;
            if (!$item['partial'] && $before && !$before['partial'])
                $delta['groups'][$group] = $item['allocated'] - $before['allocated'];
        }
    }
    return $delta;
}

function aoDiskRecord(array $history, array $sample, string $host, int $now): array {
    $points = [];
    if (($history['host'] ?? '') === $host) {
        foreach ($history['points'] ?? [] as $point) {
            if ($point['at'] >= $now - 169 * 3600 && $point['at'] <= $now)
                $points[intdiv($point['at'], 3600)] = $point;
        }
    }
    $current = array_column($sample['disks'], null, 'id');
    foreach ($sample['disks'] as $i => $disk) {
        $sample['disks'][$i]['day'] = aoDiskDelta($disk, $points, $now - 86400);
        $sample['disks'][$i]['week'] = aoDiskDelta($disk, $points, $now - 604800);
    }
    $points[intdiv($now, 3600)] = ['at' => $now, 'disks' => $current];
    $sample['measuredAt'] = gmdate('c', $now);
    return ['host' => $host, 'points' => array_values($points), 'latest' => $sample];
}

function aoDiskUsage(array $containers, string $host, bool $heavy): array {
    $dir = aoState();
    $cacheFile = $dir . '/disk-usage.json';
    $cache = aoRead($cacheFile);
    $fresh = ($cache['host'] ?? '') === $host && isset($cache['at']) && $cache['at'] <= time();
    $latest = $fresh ? ($cache['latest'] ?? null) : null;
    if ($latest && $cache['at'] > time() - 300) return $latest;
    if (!$heavy) return $latest ?? ['state' => 'pending'];
    $lock = @fopen($dir . '/disk-usage.lock', 'c');
    if (!$lock) return ['state' => 'unavailable'];
    if (!flock($lock, LOCK_EX | LOCK_NB)) {
        fclose($lock);
        return $latest ?? ['state' => 'pending'];
    }
    try {
        $cache = aoRead($cacheFile);
        if (($cache['host'] ?? '') === $host && ($cache['at'] ?? 0) > time() - 300 && $cache['at'] <= time()) return $cache['latest'];
        $helper = __DIR__ . '/admin-disk-usage.py';
        if (!is_file($helper) || is_link($helper)) throw new RuntimeException('missing_helper');
        $volumes = aoDiskVolumes($containers);
        $raw = aoCommand(['/usr/bin/python3', '-I', $helper, json_encode((object) $volumes)], 5, 32768);
        $sample = json_decode($raw, true, 16, JSON_THROW_ON_ERROR);
        if (empty($sample['disks']) || count($sample['disks']) > 8) throw new RuntimeException('invalid_sample');
        $sample['inventory'] = ($containers['state'] ?? '') === 'available' && count($containers['data']['items'] ?? []) < 32;
        if (!$sample['inventory']) {
            foreach ($sample['disks'] as $i => $disk) {
                $sample['disks'][$i]['partial'] = true;
                foreach (['files', 'backup', 'mongodb'] as $group) {
                    if (isset($disk['groups'][$group])) $sample['disks'][$i]['groups'][$group]['partial'] = true;
                }
            }
        }
        $sample['state'] = 'available';
        $now = time();
        $record = aoDiskRecord(aoRead($dir . '/disk-hours.json'), $sample, $host, $now);
        $latest = $record['latest'];
        unset($record['latest']);
        aoWrite($dir . '/disk-hours.json', $record);
        aoWrite($cacheFile, ['at' => $now, 'host' => $host, 'latest' => $latest]);
        return $latest;
    } catch (Throwable $error) {
        return $latest ? array_merge($latest, ['state' => 'stale']) : ['state' => 'unavailable'];
    } finally {
        fclose($lock);
    }
}

function aoSnapshot(array $input): array {
    $started = microtime(true);
    $identity = hash('sha256', aoFile('/etc/machine-id') ?: gethostname());
    $cpu = preg_split('/\R/', aoFile('/proc/stat'))[0] ?? '';
    $network = [];
    foreach (array_slice(preg_split('/\R/', aoFile('/proc/net/dev')), 2, 16) as $line) {
        if (!preg_match('/^\s*([a-zA-Z0-9_.:-]+):\s*(.*)$/D', $line, $m)) continue;
        $values = preg_split('/\s+/', $m[2]); $network[] = ['interface' => $m[1], 'receivedBytes' => (float) ($values[0] ?? 0), 'sentBytes' => (float) ($values[8] ?? 0)];
    }
    $processes = [];
    foreach (array_slice(glob('/proc/[0-9]*/status') ?: [], 0, 256) as $file) {
        $status = aoFile($file);
        preg_match('/^Name:\s+(.+)$/m', $status, $name); preg_match('/^VmRSS:\s+([0-9]+)/m', $status, $rss);
        if (isset($name[1], $rss[1])) $processes[] = ['pid' => (int) basename(dirname($file)), 'name' => substr($name[1], 0, 80), 'rssBytes' => (float) $rss[1] * 1024];
    }
    usort($processes, fn($a, $b) => $b['rssBytes'] <=> $a['rssBytes']);
    $services = [];
    foreach (['nginx', 'docker', 'ssh', 'sshd'] as $name) $services[$name] = aoTry(fn() => aoCommand(['systemctl', 'is-active', $name], 1));
    $ports = [];
    foreach (['/proc/net/tcp', '/proc/net/tcp6'] as $file) foreach (array_slice(preg_split('/\R/', aoFile($file)), 1, 256) as $line) {
        $parts = preg_split('/\s+/', trim($line));
        if (($parts[3] ?? '') === '0A') { $port = explode(':', $parts[1]); $ports[] = hexdec((string) end($port)); }
    }
    $tls = ['state' => 'not_configured', 'expiresAt' => null];
    $cert = '/www/server/panel/vhost/cert/quangit.pro/fullchain.pem';
    if (is_file($cert)) $tls = aoTry(function () use ($cert) { $value = openssl_x509_parse(aoFile($cert)); return ['expiresAt' => gmdate('c', $value['validTo_time_t']), 'remainingDays' => floor(($value['validTo_time_t'] - time()) / 86400)]; });
    $containers = aoTry(fn() => aoContainers());
    $bootId = aoFile('/proc/sys/kernel/random/boot_id');
    $heavy = !empty($input['heavy']);
    $diskEnabled = (aoConfig()['diskInsights'] ?? false) === true;
    $disk = $diskEnabled ? aoTry(fn() => aoDiskUsage($containers, $identity . ":" . $bootId, $heavy)) : null;
    return ['state' => 'available', 'identity' => $identity, 'bootId' => $bootId, 'measuredAt' => gmdate('c'),
        'scope' => 'host', 'cpu' => ['counters' => preg_split('/\s+/', $cpu), 'cores' => (int) aoCommand(['getconf', '_NPROCESSORS_ONLN']), 'load' => sys_getloadavg()],
        'memory' => aoMemory(), 'mounts' => [aoTry(fn() => aoMount('/'))], 'network' => $network,
        'io' => ['state' => 'available', 'rawCounters' => substr(aoFile('/proc/diskstats'), 0, 16384)],
        'cgroup' => ['state' => 'available', 'memoryMax' => aoFile('/sys/fs/cgroup/memory.max'), 'memoryEvents' => aoFile('/sys/fs/cgroup/memory.events'), 'cpuMax' => aoFile('/sys/fs/cgroup/cpu.max')],
        'processes' => ['items' => array_slice($processes, 0, 20), 'coverage' => 'first_256_processes_no_arguments'], 'services' => $services, 'ports' => array_values(array_unique($ports)), 'tls' => $tls,
        'containers' => $containers,
        'diskUsage' => $diskEnabled ? ($disk['data'] ?? ['state' => 'unavailable']) : ['state' => 'disabled'],
        'attribution' => $diskEnabled ? ['items' => [], 'coverage' => 'diskUsage'] :
            ($heavy ? aoAttribution() : aoRead(aoState() . '/attribution.json')),
        'durationMs' => round((microtime(true) - $started) * 1000)];
}
function aoLocked(callable $action) {
    $handle = fopen(aoState() . '/capacity.lock', 'c');
    if (!$handle || !flock($handle, LOCK_EX)) throw new RuntimeException('capacity_lock');
    try { return $action(); } finally { flock($handle, LOCK_UN); fclose($handle); }
}
function aoLeases(): array {
    $all = aoRead(aoState() . '/leases.json');
    return array_filter($all, function ($lease) {
        if (($lease['expiresAtUnix'] ?? 0) > time()) return true;
        if (($lease['purpose'] ?? '') !== 'staging' || !preg_match('/^[a-f0-9]{32}$/D', $lease['id'] ?? '')) return false;
        // Expiry is not teardown. Keep promised capacity until managed
        // containers are removed by the expiry worker.
        try {
            $ids = aoCommand(['docker', 'ps', '-aq', '--filter', 'label=ismd5.operations.stage=' . $lease['id']], 2);
            return $ids !== '';
        } catch (Throwable $error) { return true; }
    });
}
function aoToken($value): string {
    if (!is_string($value) || !preg_match('/^[a-f0-9]{32}$/D', $value)) throw new RuntimeException('invalid_token');
    return $value;
}
// Only the verified local root deploy controller may reserve the longer
// window needed for bounded Fleet hooks plus build, backup and recovery.
function aoCapacityMaxTtl($purpose): int {
    return $purpose === 'deploy' && PHP_SAPI === 'cli' &&
        function_exists('posix_geteuid') && posix_geteuid() === 0 && !getenv('SSH_ORIGINAL_COMMAND') ? 14400 : 3600;
}
function aoCapacityReserve(array $input): array {
    return aoLocked(function () use ($input) {
        $id = aoToken($input['id'] ?? null); $owner = aoToken($input['owner'] ?? null);
        $leases = aoLeases();
        if (count($leases) >= 32 && !isset($leases[$id])) throw new RuntimeException('lease_budget');
        if (isset($leases[$id])) {
            if ($leases[$id]['owner'] !== $owner) throw new RuntimeException('lease_owner');
            return $leases[$id];
        }
        $disk = (float) ($input['diskBytes'] ?? 0); $memory = (float) ($input['memoryBytes'] ?? 0); $ttl = (int) ($input['ttlSeconds'] ?? 1800);
        $maxTtl = aoCapacityMaxTtl($input['purpose'] ?? '');
        if (!is_finite($disk) || !is_finite($memory) || $disk < 0 || $memory < 0 || $disk > 20 * 1073741824 || $memory > 8 * 1073741824 || $ttl < 60 || $ttl > $maxTtl) throw new RuntimeException('invalid_budget');
        $mount = aoMount('/'); $ram = aoMemory(); $config = aoConfig();
        $reserve = max(1073741824, (float) ($config['diskReserveBytes'] ?? 1073741824));
        $ramReserve = max(268435456, (float) ($config['memoryReserveBytes'] ?? 268435456));
        $promisedDisk = array_sum(array_column($leases, 'diskBytes')); $promisedRam = array_sum(array_column($leases, 'memoryBytes'));
        if ($mount['availableBytes'] - $reserve - $promisedDisk < $disk || ($ram['MemAvailableBytes'] ?? 0) - $ramReserve - $promisedRam < $memory || $mount['inodeUsedPercent'] >= 95) throw new RuntimeException('insufficient_capacity');
        $lease = ['id' => $id, 'owner' => $owner, 'purpose' => in_array($input['purpose'] ?? '', ['build', 'deploy', 'backup', 'staging', 'nginx'], true) ? $input['purpose'] : 'build',
            'diskBytes' => $disk, 'memoryBytes' => $memory, 'expiresAtUnix' => time() + $ttl, 'expiresAt' => gmdate('c', time() + $ttl), 'reservedAt' => gmdate('c'),
            'policy' => ['diskReserveBytes' => $reserve, 'memoryReserveBytes' => $ramReserve], 'basis' => 'requested_budget_plus_fixed_safety_reserve'];
        $leases[$id] = $lease; aoWrite(aoState() . '/leases.json', $leases); return $lease;
    });
}
function aoCapacityRelease(array $input): array {
    return aoLocked(function () use ($input) {
        $id = aoToken($input['id'] ?? null); $owner = aoToken($input['owner'] ?? null); $leases = aoLeases();
        if (isset($leases[$id]) && $leases[$id]['owner'] !== $owner) throw new RuntimeException('lease_owner');
        unset($leases[$id]); aoWrite(aoState() . '/leases.json', $leases);
        return ['released' => true, 'id' => $id];
    });
}
function aoCleanupCandidates(): array {
    $raw = aoCommand(['docker', 'image', 'ls', '-q', '--no-trunc', '--filter', 'dangling=true', '--filter', 'label=ismd5.operations.managed=true']);
    $ids = array_slice(array_values(array_unique(array_filter(preg_split('/\R/', $raw)))), 0, 50);
    $running = aoContainers(); $referenced = array_merge(array_column($running['items'], 'image'), [aoConfig()['stagingImage'] ?? ''], aoConfig()['protectedImages'] ?? []);
    $items = [];
    foreach ($ids as $id) {
        if (!preg_match('/^sha256:[a-f0-9]{64}$/D', $id)) continue;
        $data = json_decode(aoCommand(['docker', 'image', 'inspect', $id]), true)[0] ?? null;
        if (!$data) continue;
        $protected = in_array($id, $referenced, true) || !empty($data['RepoTags']) || !empty($data['RepoDigests']);
        $items[] = ['id' => $id, 'kind' => 'managed_untagged_image', 'estimatedBytes' => $data['Size'] ?? null,
            'protected' => $protected, 'reason' => $protected ? 'container_or_tag_or_digest_reference' : 'no_reference_observed',
            'revision' => hash('sha256', json_encode([$data['Id'], $data['RepoTags'], $data['RepoDigests'], $data['Created']]))];
    }
    return $items;
}
function aoCleanupPreview(array $input): array {
    $files = glob(aoState() . '/cleanup-*.json') ?: [];
    foreach ($files as $file) if ((filemtime($file) ?: 0) < time() - 86400) @unlink($file);
    if (count(glob(aoState() . '/cleanup-*.json') ?: []) >= 200) throw new RuntimeException('preview_budget');
    $owner = aoToken($input['owner'] ?? null); $id = bin2hex(random_bytes(16));
    $result = ['id' => $id, 'owner' => $owner, 'items' => aoCleanupCandidates(), 'createdAt' => gmdate('c'), 'expiresAtUnix' => time() + 120,
        'protectedCategories' => ['volumes', 'uploads', 'database', 'redis', 'backups', 'runtime', 'tagged_rollback_images', 'source_worktrees', 'build_cache_without_exact_identity']];
    aoWrite(aoState() . '/cleanup-' . $id . '.json', $result); return $result;
}
function aoCleanupExecute(array $input): array {
    return aoLocked(function () use ($input) {
        $id = aoToken($input['id'] ?? null); $owner = aoToken($input['owner'] ?? null); $file = aoState() . '/cleanup-' . $id . '.json'; $preview = aoRead($file);
        if (!$preview || ($preview['owner'] ?? '') !== $owner || ($preview['expiresAtUnix'] ?? 0) <= time() || !empty($preview['executedAt'])) throw new RuntimeException('preview_expired_or_used');
        if (aoLeases()) throw new RuntimeException('capacity_lease_active');
        $selected = $input['objects'] ?? [];
        if (!is_array($selected) || count($selected) > 50) throw new RuntimeException('invalid_selection');
        $current = array_column(aoCleanupCandidates(), null, 'id'); $old = array_column($preview['items'], null, 'id'); $results = [];
        foreach (array_unique($selected) as $object) {
            if (!is_string($object) || !isset($old[$object], $current[$object]) || $old[$object]['protected'] || $current[$object]['protected'] || $old[$object]['revision'] !== $current[$object]['revision']) throw new RuntimeException('object_changed_or_protected');
        }
        $preview['executedAt'] = gmdate('c'); aoWrite($file, $preview);
        $before = aoMount('/')['availableBytes'];
        foreach (array_unique($selected) as $object) {
            // Docker performs its own final reference check. No --force.
            $result = aoTry(fn() => aoCommand(['docker', 'image', 'rm', $object], 3));
            $results[] = ['id' => $object, 'state' => $result['state']];
        }
        return ['id' => $id, 'items' => $results, 'actualAvailableDeltaBytes' => aoMount('/')['availableBytes'] - $before, 'measuredAt' => gmdate('c')];
    });
}
function aoIncidentAccount(): ?array {
    foreach (preg_split('/\R/', aoFile('/etc/passwd')) as $line) {
        $parts = explode(':', $line);
        if (count($parts) >= 4 && $parts[0] === 'www-data' && ctype_digit($parts[2]) && ctype_digit($parts[3])) return ['uid' => (int) $parts[2], 'gid' => (int) $parts[3]];
    }
    return null;
}
function aoIncidentConfigWrite(string $file, string $content, int $mode): void {
    $temporary = tempnam(dirname($file), '.incident-nginx-');
    if ($temporary === false) throw new RuntimeException('nginx_config_write_failed');
    try {
        if (file_put_contents($temporary, $content, LOCK_EX) === false || !chmod($temporary, $mode) || !rename($temporary, $file)) throw new RuntimeException('nginx_config_write_failed');
    } finally { if (is_file($temporary)) @unlink($temporary); }
}
function aoIncidentNginxCheck(?callable $run = null, ?array $account = null): array {
    $run = $run ?: 'aoCommand';
    $root = defined('AO_INCIDENT_ROOT') ? AO_INCIDENT_ROOT : '';
    $main = $root . '/etc/nginx/nginx.conf';
    $managed = $root . '/etc/nginx/conf.d/ismd5-edge-temp.conf';
    $target = $root . '/var/cache/nginx/ismd5-edge-proxy';
    $content = "# Isolate public nginx buffering from Fleet nginx (different worker users).\nproxy_temp_path /var/cache/nginx/ismd5-edge-proxy 1 2;\n";
    $source = aoFile($main);
    $existing = is_file($managed) ? (string) file_get_contents($managed) : '';
    $supported = !is_link($main) && !is_link($managed) && is_dir($root . '/etc/nginx/conf.d') && !is_link($root . '/etc/nginx/conf.d') && preg_match('/^\s*user\s+www-data\s*;/m', $source) === 1 && ($existing === '' || $existing === $content);
    foreach ([$root . '/var', $root . '/var/cache', $root . '/var/cache/nginx', $target] as $path) if (is_link($path)) $supported = false;
    $owner = $account ?: aoIncidentAccount();
    if (!$owner) $supported = false;
    $test = aoTry(fn() => $run(['/usr/sbin/nginx', '-t'], 3));
    $asset = aoTry(fn() => $run(['curl', '--fail', '--silent', '--max-time', '5', '--output', '/dev/null', 'https://quangit.pro/css/style.bundle.css'], 6));
    $rights = is_dir($target) && $owner && fileowner($target) === $owner['uid'] && (fileperms($target) & 0777) === 0700;
    return ['supported' => $supported, 'healthy' => $supported && $existing === $content && $rights && $test['state'] === 'available' && $asset['state'] === 'available',
        'revision' => hash('sha256', $source . "\0" . $existing . "\0" . json_encode($owner ? [$owner['uid'], $owner['gid']] : [])),
        'path' => $target, 'config' => $managed, 'worker' => 'www-data', 'nginxTest' => $test['state'], 'assetDownload' => $asset['state'], 'scope' => 'primary_host'];
}
function aoIncidentNginxApply(array $input, ?callable $run = null, ?array $account = null): array {
    $run = $run ?: 'aoCommand';
    $root = defined('AO_INCIDENT_ROOT') ? AO_INCIDENT_ROOT : '';
    return aoLocked(function () use ($input, $run, $root, $account) {
        $deploy = fopen($root . '/tmp/quangit-deploy.lock', 'c');
        if (!$deploy || !flock($deploy, LOCK_EX | LOCK_NB)) throw new RuntimeException('deploy_active');
        try {
            if (aoLeases()) throw new RuntimeException('capacity_lease_active');
            $before = aoIncidentNginxCheck($run, $account);
            if (!$before['supported'] || !is_string($input['revision'] ?? null) || !hash_equals($before['revision'], $input['revision'])) throw new RuntimeException('nginx_plan_changed');
            $target = $root . '/var/cache/nginx/ismd5-edge-proxy';
            $file = $root . '/etc/nginx/conf.d/ismd5-edge-temp.conf';
            $old = is_file($file) ? (string) file_get_contents($file) : null;
            $oldMode = is_file($file) ? (fileperms($file) & 0777) : 0644;
            $owner = $account ?: aoIncidentAccount();
            $oldDirectory = is_dir($target) ? ['uid'=>fileowner($target),'gid'=>filegroup($target),'mode'=>fileperms($target)&0777] : null;
            $content = "# Isolate public nginx buffering from Fleet nginx (different worker users).\nproxy_temp_path /var/cache/nginx/ismd5-edge-proxy 1 2;\n";
            $backup = aoState() . '/incident-nginx-' . gmdate('YmdHis') . '-' . bin2hex(random_bytes(6)) . '.json';
            aoWrite($backup, ['path' => $file, 'previous' => $old, 'mode' => $oldMode, 'directory' => $oldDirectory, 'createdAt' => gmdate('c')]);
            try {
            if (!is_dir($target) && !mkdir($target, 0700, true)) throw new RuntimeException('nginx_temp_create_failed');
            if (!chown($target, $owner['uid']) || !chgrp($target, $owner['gid']) || !chmod($target, 0700)) throw new RuntimeException('nginx_temp_permissions_failed');
                aoIncidentConfigWrite($file, $content, 0644);
                clearstatcache(true, $target);
                $run(['/usr/sbin/nginx', '-t'], 3);
                $run(['systemctl', 'reload', 'nginx'], 5);
                $after = aoIncidentNginxCheck($run, $account);
                if (!$after['healthy']) throw new RuntimeException('nginx_postflight_failed');
                return ['verified' => true, 'after' => $after, 'backupRetained' => true];
            } catch (Throwable $error) {
                if ($old === null) @unlink($file); else { aoIncidentConfigWrite($file, $old, $oldMode); }
                if ($oldDirectory) { chown($target, $oldDirectory['uid']); chgrp($target, $oldDirectory['gid']); chmod($target, $oldDirectory['mode']); clearstatcache(true, $target); }
                $rollback = aoTry(function () use ($run) { $run(['/usr/sbin/nginx', '-t'], 3); $run(['systemctl', 'reload', 'nginx'], 5); return true; });
                throw new RuntimeException($rollback['state'] === 'available' ? 'nginx_rolled_back' : 'nginx_recovery_required');
            }
        } finally { flock($deploy, LOCK_UN); fclose($deploy); }
    });
}

function aoNginx(string $action, array $input): array {
    if (!in_array($action, ['nginx-snapshot', 'nginx-config', 'nginx-https', 'nginx-sources', 'nginx-logs', 'nginx-preview', 'nginx-execute', 'nginx-receipt', 'nginx-blocklist-bootstrap', 'nginx-blocklist-counts'], true)) throw new RuntimeException('command_not_allowed');
    $file = __DIR__ . '/nginx-manager-host.py';
    if (!is_file($file) || is_link($file)) throw new RuntimeException('nginx_helper_required');
    $deadline = $action === 'nginx-blocklist-bootstrap' ? 120 : ($action === 'nginx-preview' ? 60 : ($action === 'nginx-config' && !empty($input['validate']) ? 35 : 14));
    $value = json_decode(aoCommand(['/usr/bin/python3', $file, $action, base64_encode(json_encode((object) $input))], $deadline, 262144), true);
    if (!is_array($value)) throw new RuntimeException('nginx_host_failed');
    if (isset($value['error'])) throw new RuntimeException(preg_match('/^[a-z_]{3,80}$/D', (string) $value['error']) ? $value['error'] : 'nginx_host_failed');
    return $value;
}

function aoDispatch(string $action, array $input): array {
    if (strpos($action, "nginx-") === 0) return aoNginx($action, $input);
    switch ($action) {
        case 'snapshot': return aoSnapshot($input);
        case 'incident-nginx-check': return aoIncidentNginxCheck();
        case 'incident-nginx-apply': return aoIncidentNginxApply($input);
        case 'capacity-reserve': return aoCapacityReserve($input);
        case 'capacity-release': return aoCapacityRelease($input);
        case 'cleanup-preview': return aoCleanupPreview($input);
        case 'cleanup-execute': return aoCleanupExecute($input);
        default:
            if (in_array($action, ['branches', 'compare', 'staging-start', 'staging-state', 'staging-stop', 'staging-list', 'dependency-scan'], true)) {
                require_once __DIR__ . '/admin-operations-source.php';
                return aoSourceDispatch($action, $input);
            }
            throw new RuntimeException('command_not_allowed');
    }
}
if (realpath((string) ($_SERVER['SCRIPT_FILENAME'] ?? '')) === __FILE__) {
    try {
        if (!getenv('SSH_ORIGINAL_COMMAND') && ($argv[1] ?? '') === '--reap') {
            require_once __DIR__ . '/admin-operations-source.php';
            echo json_encode(aoStageReap()) . PHP_EOL; exit(0);
        }
        $command = trim((string) (getenv('SSH_ORIGINAL_COMMAND') ?: implode(' ', array_slice($argv ?? [], 1))));
        if (!preg_match('/^admin-operations ([a-z-]{3,30})$/D', $command, $match)) throw new RuntimeException('command_not_allowed');
        $input = json_decode((string) file_get_contents('php://stdin', false, null, 0, 196609), true);
        if (!is_array($input)) throw new RuntimeException('invalid_input');
        echo json_encode(aoDispatch($match[1], $input), JSON_UNESCAPED_SLASHES) . PHP_EOL;
    } catch (Throwable $error) {
        echo json_encode(['error' => substr($error->getMessage(), 0, 120)]) . PHP_EOL; exit(1);
    }
}
