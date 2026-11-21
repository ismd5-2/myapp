<?php
declare(strict_types=1);
require_once __DIR__ . '/verify-release-evidence.php';

/** Host-only Full CI control; never accepts a repository, workflow, ref or token from the browser. */
function systemCiFile(): string
{
    return (getenv('SYSTEM_CI_STATE_FILE') ?: '/www/backup/app-updates/full-ci.json');
}

function systemCiRead(): array
{
    $raw = is_file(systemCiFile()) ? file_get_contents(systemCiFile()) : '';
    $data = json_decode((string) $raw, true) ?: [];
    // Identical Git SHAs can exist in another repository; never borrow its cached runs or reservations.
    $repository = getenv('UPDATE_GITHUB_REPOSITORY') ?: 'issha4/myapp';
    $repository = in_array($repository, ['isrsa/myapp', 'ismd5/myapp', 'isbase64/myapp', 'issha-1/myapp', 'issha2/myapp', 'issha3/myapp'], true) ? 'issha4/myapp' : $repository;
    return ($data['repository'] ?? '') === $repository ? $data : [];
}

function systemCiWrite(array $data): void
{
    $repository = getenv('UPDATE_GITHUB_REPOSITORY') ?: 'issha4/myapp';
    $data['repository'] = in_array($repository, ['isrsa/myapp', 'ismd5/myapp', 'isbase64/myapp', 'issha-1/myapp', 'issha2/myapp', 'issha3/myapp'], true) ? 'issha4/myapp' : $repository;
    $file = systemCiFile();
    if (!is_dir(dirname($file))) mkdir(dirname($file), 0700, true);
    $temp = $file . '.next';
    file_put_contents($temp, json_encode($data), LOCK_EX);
    chmod($temp, 0600);
    rename($temp, $file);
}

function systemCiNormalize(array $runs, string $sha, array $request = [], ?int $now = null): array
{
    $now ??= time();
    $matches = array_values(array_filter($runs, static fn(array $run): bool =>
        ($run['head_branch'] ?? '') === 'main' &&
        ($run['path'] ?? '') === '.github/workflows/full-ci.yml' &&
        ($run['display_title'] ?? '') === 'Full CI ' . $sha &&
        in_array($run['event'] ?? '', ['schedule', 'workflow_dispatch'], true)
    ));
    usort($matches, static fn(array $a, array $b): int => ($b['id'] ?? 0) <=> ($a['id'] ?? 0));
    $run = $matches[0] ?? null;
    $pending = ($request['sha'] ?? '') === $sha &&
        (int) ($request['requestedAt'] ?? 0) > 0 &&
        (!$run || (int) ($run['id'] ?? 0) <= (int) ($request['previousRunId'] ?? 0));
    $base = ['available' => true, 'sha' => $sha, 'checkedAt' => gmdate('c', $now)];
    if ($pending) {
        return $base + [
            'status' => $now - (int) $request['requestedAt'] < 120 ? 'requested' : 'unknown',
            'conclusion' => null,
            'requestedAt' => gmdate('c', (int) $request['requestedAt']),
            'reason' => 'waiting_for_github'
        ];
    }
    if (!$run) return $base + ['status' => 'not_run', 'conclusion' => null];
    $repository = getenv('UPDATE_GITHUB_REPOSITORY') ?: 'issha4/myapp';
    $repository = in_array($repository, ['isrsa/myapp', 'ismd5/myapp', 'isbase64/myapp', 'issha-1/myapp', 'issha2/myapp', 'issha3/myapp'], true) ? 'issha4/myapp' : $repository;
    // Build the URL ourselves; GitHub response fields are never used as arbitrary links.
    return $base + [
        'runId' => (int) $run['id'],
        'attempt' => max(1, (int) ($run['run_attempt'] ?? 1)),
        'status' => (string) ($run['status'] ?? 'unknown'),
        'conclusion' => ($run['status'] ?? '') === 'completed' ? ($run['conclusion'] ?? null) : null,
        'startedAt' => $run['created_at'] ?? null,
        'finishedAt' => ($run['status'] ?? '') === 'completed' ? ($run['updated_at'] ?? null) : null,
        'url' => 'https://github.com/' . $repository . '/actions/runs/' . (int) $run['id']
    ];
}

/** Only bounded job/step metadata is exposed; raw logs may contain secrets. */
function systemCiFailures(array $result, callable $api): array
{
    if (($result['status'] ?? '') !== 'completed' ||
        !in_array($result['conclusion'] ?? '', ['failure', 'timed_out', 'cancelled', 'startup_failure', 'action_required'], true)) return $result;
    $result['failures'] = [];
    try {
        $data = $api('/actions/runs/' . $result['runId'] . '/attempts/' . $result['attempt'] . '/jobs?per_page=100');
        foreach ($data['jobs'] ?? [] as $job) {
            if ((int) ($job['run_id'] ?? 0) !== $result['runId'] ||
                (int) ($job['run_attempt'] ?? 0) !== $result['attempt'] ||
                !in_array($job['conclusion'] ?? '', ['failure', 'timed_out', 'cancelled', 'action_required'], true)) continue;
            $steps = array_values(array_filter($job['steps'] ?? [], static fn(array $step): bool =>
                in_array($step['conclusion'] ?? '', ['failure', 'timed_out', 'cancelled'], true)));
            if (!$steps) $steps = [['name' => '', 'conclusion' => $job['conclusion']]];
            foreach ($steps as $step) {
                $clean = static function($value): string {
                    $text = preg_replace('/[\x00-\x1f\x7f]/', ' ', (string) $value);
                    preg_match('/^.{0,240}/us', $text, $match);
                    return $match[0] ?? '';
                };
                $result['failures'][] = [
                    'job' => $clean($job['name'] ?? 'Job'),
                    'step' => $clean($step['name'] ?? ''),
                    'conclusion' => $step['conclusion'],
                    'url' => $result['url'] . '/job/' . max(0, (int) ($job['id'] ?? 0))
                ];
                if (count($result['failures']) >= 10) break 2;
            }
        }
        $result['failureDetailsUnavailable'] = !$result['failures'];
    } catch (Throwable $e) {
        // A details lookup must never erase the known FAIL or expose API credentials/errors.
        $result['failureDetailsUnavailable'] = true;
    }
    return $result;
}

/** Bounded metadata for every current-attempt job/step, including queued/running states. */
function systemCiJobs(array $result, callable $api): array
{
    if (!isset($result['runId'])) return $result;
    $result['jobs'] = [];
    try {
        $data = $api('/actions/runs/' . $result['runId'] . '/attempts/' . $result['attempt'] . '/jobs?per_page=100');
        $clean = static function($value): string {
            $text = preg_replace('/[\x00-\x1f\x7f]/', ' ', (string) $value);
            preg_match('/^.{0,240}/us', $text, $match);
            return $match[0] ?? '';
        };
        foreach (array_slice($data['jobs'] ?? [], 0, 3) as $job) {
            if ((int) ($job['run_id'] ?? 0) !== $result['runId'] ||
                (int) ($job['run_attempt'] ?? 0) !== $result['attempt']) continue;
            $steps = [];
            foreach (array_slice($job['steps'] ?? [], 0, 40) as $step) {
                $steps[] = ['number'=>(int) ($step['number'] ?? 0), 'name'=>$clean($step['name'] ?? ''),
                    'status'=>$clean($step['status'] ?? 'pending'), 'conclusion'=>$step['conclusion'] ?? null,
                    'startedAt'=>$step['started_at'] ?? null, 'finishedAt'=>$step['completed_at'] ?? null];
            }
            $result['jobs'][] = ['id'=>(int) ($job['id'] ?? 0), 'name'=>$clean($job['name'] ?? ''),
                'status'=>$clean($job['status'] ?? 'pending'), 'conclusion'=>$job['conclusion'] ?? null,
                'steps'=>$steps];
        }
        $result['jobDetailsUnavailable'] = false;
    } catch (Throwable $e) { $result['jobDetailsUnavailable'] = true; }
    return $result;
}

function systemCiPreserveFailures(array $result, array $previous): array
{
    if (isset($previous['jobs']) && ($result['runId'] ?? null) === ($previous['runId'] ?? null) &&
        ($result['attempt'] ?? null) === ($previous['attempt'] ?? null) &&
        ($result['status'] ?? null) === ($previous['status'] ?? null)) {
        $result['jobs'] = $previous['jobs'];
        $result['jobDetailsUnavailable'] = $previous['jobDetailsUnavailable'] ?? false;
    }
    if (isset($previous['failures']) &&
        ($result['runId'] ?? null) === ($previous['runId'] ?? null) &&
        ($result['attempt'] ?? null) === ($previous['attempt'] ?? null) &&
        ($result['conclusion'] ?? null) === ($previous['conclusion'] ?? null)) {
        $result['failures'] = $previous['failures'];
        $result['failureDetailsUnavailable'] = $previous['failureDetailsUnavailable'];
    }
    return $result;
}

function systemCiStatus(string $sha, bool $force = false, ?callable $api = null, bool $persist = true): array
{
    if (!preg_match('/^[0-9a-f]{40}$/', $sha)) throw new RuntimeException('invalid_target');
    $cache = systemCiRead();
    if (($cache['sha'] ?? '') !== $sha) $cache = [];
    if (!$force && ($cache['sha'] ?? '') === $sha && time() - (int) ($cache['fetchedAt'] ?? 0) < 15)
        return $cache['result'] ?? [];
    $api ??= 'releaseEvidenceApi';
    try {
        $data = $api('/actions/workflows/full-ci.yml/runs?per_page=20');
        $result = systemCiJobs(systemCiFailures(systemCiNormalize($data['workflow_runs'] ?? [], $sha, $cache), $api), $api);
    } catch (Throwable $e) {
        $result = [
            'available' => false, 'sha' => $sha, 'status' => 'unavailable', 'conclusion' => null,
            'reason' => match ($e->getCode()) {
                401 => 'github_token_invalid',
                403 => 'github_permission_denied',
                404 => 'github_resource_not_found',
                429 => 'github_rate_limited',
                default => $e->getMessage() === 'github_evidence_token_missing' ? 'token_missing' : 'github_unavailable'
            },
            'httpStatus' => $e->getCode()
        ];
    }
    if ($persist) {
        $file = systemCiFile();
        if (!is_dir(dirname($file))) mkdir(dirname($file), 0700, true);
        $lock = fopen($file . '.lock', 'c');
        chmod($file . '.lock', 0600);
        if ($lock && flock($lock, LOCK_EX | LOCK_NB)) {
            $latest = systemCiRead();
            if (($latest['sha'] ?? '') === $sha) $cache = $latest;
            if ($result['available']) $result = systemCiPreserveFailures(systemCiNormalize($data['workflow_runs'] ?? [], $sha, $cache), $result);
            systemCiWrite(array_merge($cache, ['sha' => $sha, 'fetchedAt' => time(), 'result' => $result]));
            flock($lock, LOCK_UN);
        } elseif ($result['available']) {
            $result = systemCiPreserveFailures(systemCiNormalize($data['workflow_runs'] ?? [], $sha, systemCiRead()), $result);
        }
        if ($lock) fclose($lock);
    }
    return $result;
}

function systemCiDispatch(string $sha, ?callable $api = null): array
{
    if (!preg_match('/^[0-9a-f]{40}$/', $sha)) throw new RuntimeException('invalid_target');
    $file = systemCiFile();
    if (!is_dir(dirname($file))) mkdir(dirname($file), 0700, true);
    $lock = fopen($file . '.lock', 'c');
    chmod($file . '.lock', 0600);
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) throw new RuntimeException('full_ci_busy');
    $api ??= 'releaseEvidenceApi';
    try {
        $status = systemCiStatus($sha, true, $api, false);
        if (!$status['available']) throw new RuntimeException($status['reason'], (int) ($status['httpStatus'] ?? 0));
        if (in_array($status['status'], ['requested', 'queued', 'in_progress', 'waiting', 'pending'], true))
            return ['started' => false, 'fullCi' => $status];
        // Reserve before dispatch so an ambiguous HTTP timeout cannot cause an immediate duplicate.
        $request = ['sha' => $sha, 'requestedAt' => time(), 'previousRunId' => max((int) ($status['runId'] ?? 0), (int) (systemCiRead()['previousRunId'] ?? 0))];
        systemCiWrite($request);
        try {
            $api('/actions/workflows/full-ci.yml/dispatches', [
                'ref' => 'main', 'inputs' => ['sha' => $sha, 'production' => true]
            ]);
        } catch (Throwable $e) {
            $statusCode = $e->getCode();
            if (in_array($statusCode, [401, 403, 404, 422, 429], true)) {
                systemCiWrite([]);
                $reason = match ($statusCode) {
                    401 => 'github_token_invalid', 403 => 'github_permission_denied',
                    404 => 'github_resource_not_found', 422 => 'github_validation_failed', 429 => 'github_rate_limited',
                };
                throw new RuntimeException($reason, $statusCode);
            }
            throw new RuntimeException('full_ci_dispatch_unconfirmed', $statusCode);
        }
        $result = systemCiNormalize([], $sha, $request);
        systemCiWrite($request + ['result' => $result, 'fetchedAt' => time()]);
        return ['started' => true, 'fullCi' => $result];
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}
