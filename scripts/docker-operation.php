<?php
declare(strict_types=1);

/**
 * Docker D3 fixed commands. No generic flags/shell/target names from clients.
 * Operations require a host-owned, explicitly populated policy file. Default deny.
 */
function dockerOpValid(string $id, string $action = ''): void
{
    if (!preg_match('/^[a-f0-9]{64}$/', $id) ||
        ($action !== '' && !in_array($action, ['start', 'stop', 'restart'], true))) {
        throw new RuntimeException('invalid_docker_operation');
    }
}
function dockerOpDirectory(): string
{
    $dir = defined('DOCKER_OPERATION_DIR') ? DOCKER_OPERATION_DIR : STATE_DIR . '/docker-operations';
    if (!is_dir($dir) && !mkdir($dir, 0700, true) && !is_dir($dir)) {
        throw new RuntimeException('operation_storage_unavailable');
    }
    return $dir;
}
function dockerOpInspect(string $id): array
{
    dockerOpValid($id);
    $raw = command(['timeout', '5', 'docker', 'inspect', '--type', 'container', '--format',
        '{{.Id}}|{{.Name}}|{{index .Config.Labels "com.docker.compose.project"}}|{{index .Config.Labels "com.docker.compose.service"}}|{{.State.Status}}', $id]);
    $parts = explode('|', trim($raw), 5);
    if (count($parts) !== 5 || $parts[0] !== $id) throw new RuntimeException('target_changed');
    return [
        'containerId' => $parts[0],
        'name' => ltrim($parts[1], '/'),
        'project' => $parts[2] === '<no value>' ? '' : $parts[2],
        'service' => $parts[3] === '<no value>' ? '' : $parts[3],
        'state' => $parts[4]
    ];
}
function dockerOpPolicy(array $target, string $action): array
{
    $dir = dockerOpDirectory();
    $path = $dir . '/policy.json';
    if (!is_file($path) || is_link($path)) throw new RuntimeException('operation_policy_not_configured');
    $policy = readJson($path);
    if (!is_array($policy) || !isset($policy['targets']) || !is_array($policy['targets'])) {
        throw new RuntimeException('operation_policy_invalid');
    }
    foreach ($policy['targets'] as $entry) {
        if (!is_array($entry) || ($entry['containerId'] ?? '') !== $target['containerId'] ||
            ($entry['name'] ?? '') !== $target['name'] ||
            ($entry['project'] ?? '') !== $target['project'] ||
            ($entry['service'] ?? '') !== $target['service'] ||
            !in_array($action, (array) ($entry['actions'] ?? []), true)) continue;

        $oneShot = (bool) preg_match('/(?:^|[-_])(init|permissions)(?:[-_]|$)/i', $target['name']);
        if ($oneShot) throw new RuntimeException('one_shot_blocked');
        $critical = $target['project'] === 'quangitpro'
            || (bool) preg_match('/(?:mongo|redis|mysql|postgres|database|cache|app)(?:[-_]|$)/i', $target['service']);
        if ($critical && ($entry['allowCritical'] ?? false) !== true) {
            throw new RuntimeException('critical_target_blocked');
        }
        return [
            'impact' => $critical ? 'critical_service_interruption' : 'service_interruption',
            'critical' => $critical
        ];
    }
    throw new RuntimeException('operation_not_allowlisted');
}
function dockerOpPreview(string $id, string $action): array
{
    dockerOpValid($id, $action);
    $target = dockerOpInspect($id);
    $policy = dockerOpPolicy($target, $action);
    if (($action === 'start' && $target['state'] !== 'exited' && $target['state'] !== 'created')
        || ($action !== 'start' && $target['state'] !== 'running')) {
        throw new RuntimeException('invalid_target_state');
    }
    return $target + $policy + [
        'action' => $action, 'host' => (string) gethostname(),
        'checkedAt' => gmdate('c')
    ];
}
function dockerOpReceipt(string $requestId): array
{
    if (!preg_match('/^[a-f0-9]{24}$/', $requestId)) throw new RuntimeException('invalid_receipt_id');
    $file = dockerOpDirectory() . '/' . $requestId . '.json';
    $receipt = readJson($file);
    if (!$receipt) return ['status' => 'missing', 'requestId' => $requestId];
    if (($receipt['status'] ?? '') === 'running') {
        $receipt['status'] = 'unknown'; // A crashed host worker must not be replayed.
        $receipt['code'] = 'outcome_unknown';
    }
    return $receipt;
}
function dockerOpExecute(string $requestId, string $sha, string $id, string $action): array
{
    dockerOpValid($id, $action);
    if (!preg_match('/^[a-f0-9]{24}$/', $requestId) || !preg_match('/^[a-f0-9]{40}$/', $sha)) {
        throw new RuntimeException('invalid_docker_operation');
    }
    $dir = dockerOpDirectory();
    $lock = fopen($dir . '/operations.lock', 'c');
    $deploy = null;
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
        if (is_resource($lock)) fclose($lock);
        return ['status' => 'failed', 'code' => 'host_busy', 'requestId' => $requestId];
    }
    try {
        $file = $dir . '/' . $requestId . '.json';
        $previous = readJson($file);
        if ($previous) return dockerOpReceipt($requestId);
        // Coordinate with release/deploy lock in the existing host update flow.
        $deploy = fopen(defined('DOCKER_DEPLOY_LOCK') ? DOCKER_DEPLOY_LOCK : '/tmp/quangit-deploy.lock', 'c');
        if (!$deploy || !flock($deploy, LOCK_EX | LOCK_NB)) {
            return ['status' => 'failed', 'code' => 'deploy_busy', 'requestId' => $requestId];
        }
        if (git(['rev-parse', 'HEAD']) !== $sha) {
            return ['status' => 'failed', 'code' => 'release_changed', 'requestId' => $requestId];
        }
        // Re-check immutable ID + allowlist + live state under lock before any mutation.
        $target = dockerOpPreview($id, $action);
        $receipt = [
            'requestId' => $requestId, 'status' => 'running', 'action' => $action,
            'containerId' => $id, 'host' => $target['host'], 'name' => $target['name'],
            'project' => $target['project'], 'service' => $target['service'],
            'startedAt' => gmdate('c')
        ];
        writeJson($file, $receipt); // Durable before mutation. No retries of this requestId.
        $stored = readJson($file);
        if (!$stored || ($stored['requestId'] ?? '') !== $requestId || ($stored['status'] ?? '') !== 'running') {
            throw new RuntimeException('receipt_storage_unavailable');
        }
        try {
            $args = ['timeout', '22', 'docker', $action];
            if ($action !== 'start') array_push($args, '--time', '5');
            $args[] = $id;
            command($args);
            $after = dockerOpInspect($id);
            $expected = $action === 'stop' ? 'exited' : 'running';
            $receipt['status'] = $after['state'] === $expected ? 'succeeded' : 'unknown';
            $receipt['code'] = 'command_returned';
            $receipt['state'] = $after['state'];
        } catch (Throwable $error) {
            $receipt['status'] = 'unknown';
            $receipt['code'] = 'outcome_unknown';
        }
        $receipt['finishedAt'] = gmdate('c');
        writeJson($file, $receipt);
        return $receipt;
    } finally {
        if (is_resource($deploy)) { flock($deploy, LOCK_UN); fclose($deploy); }
        flock($lock, LOCK_UN); fclose($lock);
    }
}
