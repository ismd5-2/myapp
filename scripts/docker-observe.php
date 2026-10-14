<?php
declare(strict_types=1);

/** Strictly read-only Docker D2 host agent. Targets must be full immutable container IDs. */
function dockerObserveValidate(string $id): void
{
    if (!preg_match('/^[a-f0-9]{64}$/', $id)) throw new RuntimeException('invalid_container_id');
}
function dockerObserveIdentity(string $id): array
{
    dockerObserveValidate($id);
    $raw = command(['timeout', '6', 'docker', 'inspect', '--type', 'container',
        '--format', '{{.Id}}|{{.Image}}|{{.RestartCount}}|{{.HostConfig.LogConfig.Type}}|{{json .State}}', $id]);
    $parts = explode('|', $raw, 5);
    if (count($parts) !== 5 || $parts[0] !== $id) throw new RuntimeException('container_recreated_or_missing');
    $state = json_decode($parts[4], true);
    if (!is_array($state)) throw new RuntimeException('invalid_state');
    return ['containerId' => $id, 'imageId' => preg_match('/^sha256:[a-f0-9]{64}$/', $parts[1]) ? $parts[1] : null,
        'restartCount' => max(0, (int) $parts[2]), 'logDriver' => substr($parts[3], 0, 50),
        'state' => substr((string) ($state['Status'] ?? 'unknown'), 0, 32),
        'health' => substr((string) ($state['Health']['Status'] ?? 'unknown'), 0, 24)];
}
function dockerObserveDetail(string $id): array
{
    $base = dockerObserveIdentity($id);
    $cpu = null; $memory = null; $limit = null;
    if ($base['state'] === 'running') {
        try {
            $raw = command(['timeout', '8', 'docker', 'stats', '--no-stream', '--format', '{{json .}}', $id]);
            $stats = json_decode($raw, true);
            if (is_array($stats) && isset($stats['ID']) && strpos($id, (string) $stats['ID']) === 0) {
                $percent = trim((string) ($stats['CPUPerc'] ?? ''));
                if (preg_match('/^([0-9]+(?:\.[0-9]+)?)%$/', $percent, $m)) $cpu = (float) $m[1];
                $usage = explode(' / ', (string) ($stats['MemUsage'] ?? ''));
                $memory = dockerObserveBytes(trim($usage[0] ?? ''));
                $limit = dockerObserveBytes(trim($usage[1] ?? ''));
            }
        } catch (Throwable $error) {
            // Exited and unsupported Docker stats result in unknown readings, never fabricated zeros.
        }
    }
    return $base + ['collectedAt' => gmdate('c'), 'cpuPercent' => $cpu,
        'memoryBytes' => $memory, 'memoryLimitBytes' => $limit, 'metricsSource' => 'docker stats --no-stream'];
}
function dockerObserveBytes(string $value): ?int
{
    if (!preg_match('/^([0-9]+(?:\.[0-9]+)?)\s*(B|KiB|MiB|GiB|TiB|kB|MB|GB|TB)$/', $value, $m)) return null;
    $unit = $m[2];
    $base = in_array($unit, ['KiB', 'MiB', 'GiB', 'TiB'], true) ? 1024 : 1000;
    $power = ['B' => 0, 'KiB' => 1, 'MiB' => 2, 'GiB' => 3, 'TiB' => 4,
        'kB' => 1, 'MB' => 2, 'GB' => 3, 'TB' => 4][$unit];
    $bytes = (float) $m[1] * ($base ** $power);
    return is_finite($bytes) && $bytes <= PHP_INT_MAX ? (int) round($bytes) : null;
}
function dockerObserveLogs(string $id, int $tail, int $since): array
{
    $base = dockerObserveIdentity($id);
    if (!in_array($tail, [50, 100, 200, 500], true) || $since < 0 || $since > time() + 60) {
        throw new RuntimeException('invalid_log_range');
    }
    if ($base['logDriver'] === 'none') return ['status' => 'unsupported', 'containerId' => $id,
        'reason' => 'logging_driver_unsupported', 'lines' => [], 'truncated' => false];
    $args = ['timeout', '9', 'docker', 'logs', '--timestamps', '--tail', (string) $tail];
    if ($since > 0) array_push($args, '--since', (string) $since);
    $args[] = $id;
    // Prevent runaway stdout/stderr from exhausting memory; kill timed process at byte cap.
    $cmd = implode(' ', array_map('escapeshellarg', $args));
    $process = proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    if (!is_resource($process)) throw new RuntimeException('docker_log_unavailable');
    fclose($pipes[0]);
    stream_set_blocking($pipes[1], false);
    stream_set_blocking($pipes[2], false);
    $out = ''; $truncated = false; $deadline = microtime(true) + 10;
    while (microtime(true) < $deadline) {
        $read = [];
        foreach ([1, 2] as $idx) if (!feof($pipes[$idx])) $read[] = $pipes[$idx];
        if (!$read) break;
        $write = null; $except = null;
        if (stream_select($read, $write, $except, 0, 250000) === false) break;
        foreach ($read as $pipe) {
            $chunk = fread($pipe, 8192);
            if ($chunk === false || $chunk === '') continue;
            $out .= $chunk;
            if (strlen($out) > 96000) { $out = substr($out, 0, 96000); $truncated = true; break 2; }
        }
    }
    if ($truncated || microtime(true) >= $deadline) proc_terminate($process);
    fclose($pipes[1]); fclose($pipes[2]);
    $code = proc_close($process);
    if (!$truncated && $code !== 0) throw new RuntimeException('docker_logs_unavailable');
    // A capped --tail can miss lines when the host is busy; report a possible gap explicitly.
    $lines = explode("\n", trim($out, "\n"));
    $lines = array_values(array_filter($lines, 'strlen'));
    if (count($lines) >= $tail) $truncated = true;
    return ['status' => 'online', 'containerId' => $id, 'collectedAt' => gmdate('c'),
        'lines' => array_slice($lines, 0, 500), 'truncated' => $truncated, 'logDriver' => $base['logDriver']];
}
