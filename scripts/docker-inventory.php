<?php
declare(strict_types=1);

/** Fixed read-only Docker inventory. Only whitelisted fields leave the host. */
function dockerInventoryHost(int $offset): array
{
    if ($offset < 0 || $offset > 10000 || $offset % 100 !== 0) throw new RuntimeException('invalid_inventory_offset');
    $raw = command(['timeout', '12', 'docker', 'ps', '-a', '--no-trunc', '--format', '{{json .}}']);
    $rows = array_values(array_filter(explode("\n", trim($raw)), 'strlen'));
    $total = count($rows);
    $page = array_slice($rows, $offset, 100);
    $parsed = [];
    $ids = [];
    foreach ($page as $line) {
        $value = json_decode($line, true);
        if (!is_array($value) || !preg_match('/^[a-f0-9]{64}$/', (string) ($value['ID'] ?? ''))) {
            throw new RuntimeException('invalid_docker_ps_output');
        }
        $parsed[] = $value;
        $ids[] = $value['ID'];
    }
    $states = [];
    if ($ids) {
        // Docker inspect never prints Config.Env, mounts or arbitrary labels.
        $details = command(array_merge(
            ['timeout', '12', 'docker', 'inspect', '--format', '{{json .State}}'],
            $ids
        ));
        $lines = explode("\n", trim($details));
        if (count($lines) !== count($ids)) throw new RuntimeException('invalid_docker_inspect_output');
        foreach ($lines as $line) {
            $state = json_decode($line, true);
            if (!is_array($state)) throw new RuntimeException('invalid_docker_state');
            $states[] = $state;
        }
    }
    $containers = [];
    foreach ($parsed as $index => $row) {
        $state = $states[$index] ?? [];
        $labels = [];
        foreach (explode(',', (string) ($row['Labels'] ?? '')) as $part) {
            [$key, $value] = array_pad(explode('=', trim($part), 2), 2, '');
            if (in_array($key, ['com.docker.compose.project', 'com.docker.compose.service', 'com.docker.compose.oneoff'], true)) {
                $labels[$key] = substr($value, 0, 160);
            }
        }
        $name = substr((string) ($row['Names'] ?? ''), 0, 200);
        $project = $labels['com.docker.compose.project'] ?? '';
        $service = $labels['com.docker.compose.service'] ?? '';
        $startTime = strtotime((string) ($state['StartedAt'] ?? ''));
        $running = ($state['Running'] ?? false) === true;
        $oneShot = ($labels['com.docker.compose.oneoff'] ?? '') === 'True'
            || (bool) preg_match('/(?:^|[-_])(init|permissions)(?:[-_]|$)/i', $name);
        $isTest = (bool) preg_match('/(?:^|[-_])(test|ci|qa|n8)(?:[-_]|$)/i', $project . '-' . $name);
        $group = $oneShot ? 'one-shot' : ($isTest ? 'test' : ($project === 'quangitpro' ? 'production' : 'external'));
        $health = (string) ($state['Health']['Status'] ?? 'unknown');
        if (!in_array($health, ['healthy', 'unhealthy', 'starting'], true)) $health = 'unknown';
        $containers[] = [
            'containerId' => $ids[$index],
            'name' => $name,
            'image' => substr((string) ($row['Image'] ?? ''), 0, 200),
            'state' => substr((string) ($state['Status'] ?? $row['State'] ?? 'unknown'), 0, 32),
            'health' => $health,
            'failingStreak' => max(0, (int) ($state['Health']['FailingStreak'] ?? 0)),
            'status' => substr((string) ($row['Status'] ?? ''), 0, 180),
            'uptimeSeconds' => $running && $startTime !== false ? max(0, time() - $startTime) : null,
            'ports' => substr((string) ($row['Ports'] ?? ''), 0, 500),
            'project' => $project,
            'service' => $service,
            'group' => $group,
            'exitCode' => $running ? null : (int) ($state['ExitCode'] ?? 0)
        ];
    }
    return [
        'status' => 'online',
        'host' => substr((string) gethostname(), 0, 160),
        'collectedAt' => gmdate('c'),
        'total' => $total,
        'offset' => $offset,
        'nextOffset' => $offset + count($containers) < $total ? $offset + count($containers) : null,
        'containers' => $containers
    ];
}
