<?php
declare(strict_types=1);
require_once __DIR__ . '/verify-release-evidence.php';

/** Host-only Full CI control; never accepts a repository, workflow, ref or token from the browser. */
function systemCiFile(): string
{
    return (getenv('SYSTEM_CI_STATE_FILE') ?: '/www/backup/app-updates/full-ci.json');
}

function systemCiRead(?array $source = null): array
{
    $raw = is_file(systemCiFile()) ? file_get_contents(systemCiFile()) : '';
    $data = json_decode((string) $raw, true) ?: [];
    // Identical Git SHAs can exist in another repository; never borrow its cached runs or reservations.
    $source ??= releaseEvidenceSource();
    return $source['repositoryId'] > 0 && ($data['repository'] ?? '') === $source['repository'] &&
        ($data['repositoryId'] ?? PRODUCTION_REPOSITORY_ID) === $source['repositoryId'] &&
        ($data['sourceRevision'] ?? null) === ($source['revision'] ?? null) ? $data : [];
}

function systemCiWrite(array $data, ?array $source = null): void
{
    $current = releaseEvidenceSource();
    $source ??= $current;
    if ($source !== $current || $source['repositoryId'] < 1) throw new RuntimeException('current_source_mismatch');
    $data['repository'] = $source['repository'];
    $data['repositoryId'] = $source['repositoryId'];
    $data['sourceRevision'] = $source['revision'] ?? null;
    $file = systemCiFile();
    if (!is_dir(dirname($file))) mkdir(dirname($file), 0700, true);
    $temp = $file . '.next';
    file_put_contents($temp, json_encode($data), LOCK_EX);
    chmod($temp, 0600);
    rename($temp, $file);
}

function systemCiNormalize(array $runs, string $sha, array $request = [], ?int $now = null, ?array $source = null): array
{
    $now ??= time();
    if ($source !== null) {
        $runs = array_values(array_filter($runs, static fn (array $run): bool =>
            ($run['repository']['id'] ?? null) === $source['repositoryId']));
    }
    $matches = array_values(array_filter($runs, static fn(array $run): bool =>
        ($run['head_branch'] ?? '') === 'main' &&
        ($run['path'] ?? '') === '.github/workflows/full-ci.yml' &&
        ($run['display_title'] ?? '') === 'Full CI ' . $sha &&
        in_array($run['event'] ?? '', ['schedule', 'workflow_dispatch'], true)
    ));
    usort($matches, static fn(array $a, array $b): int => ($b['id'] ?? 0) <=> ($a['id'] ?? 0));
    $run = $matches[0] ?? null;
    $sameRunRetry = (int) ($request['retryRunId'] ?? 0) > 0;
    $pending = ($request['sha'] ?? '') === $sha &&
        (int) ($request['requestedAt'] ?? 0) > 0 &&
        (!$run || ($sameRunRetry
            ? (int) $run['id'] === $request['retryRunId'] &&
                (int) ($run['run_attempt'] ?? 1) <= $request['previousAttempt']
            : (int) $run['id'] <= (int) ($request['previousRunId'] ?? 0)));
    $repository = $source['repository'] ?? releaseEvidenceRepository();
    $base = ['available' => true, 'sha' => $sha, 'repository' => $repository, 'checkedAt' => gmdate('c', $now)];
    if ($pending) {
        return $base + [
            'status' => $now - (int) $request['requestedAt'] < 120 ? 'requested' : 'unknown',
            'conclusion' => null,
            'requestedAt' => gmdate('c', (int) $request['requestedAt']),
            'reason' => 'waiting_for_github'
        ];
    }
    if (!$run) {
        $base += ['status' => 'not_run', 'conclusion' => null];
        foreach ($runs as $candidate) {
            if (!preg_match('/^Full CI ([0-9a-f]{40})$/D', $candidate['display_title'] ?? '', $title)) continue;
            $previousSha = $title[1];
            if (($candidate['path'] ?? '') !== '.github/workflows/full-ci.yml' ||
                ($candidate['head_branch'] ?? '') !== 'main' ||
                ($candidate['event'] ?? '') !== 'workflow_dispatch' ||
                ($candidate['status'] ?? '') !== 'completed' ||
                !systemCiRetryable($candidate['conclusion'] ?? '') ||
                $previousSha === $sha ||
                (strtotime($candidate['updated_at'] ?? '') ?: 0) < $now - 7 * 86400 ||
                (int) ($candidate['id'] ?? 0) < 1 || (int) ($candidate['run_attempt'] ?? 0) < 1) continue;
            if ((int) $candidate['id'] > ($base['previousFailure']['runId'] ?? 0)) {
                $base['previousFailure'] = [
                    'runId' => (int) $candidate['id'], 'attempt' => (int) $candidate['run_attempt'], 'sha' => $previousSha
                ];
            }
        }
        return $base;
    }
    // Build the URL ourselves; GitHub response fields are never used as arbitrary links.
    return $base + [
        'runId' => (int) $run['id'],
        'attempt' => max(1, (int) ($run['run_attempt'] ?? 1)),
        'status' => (string) ($run['status'] ?? 'unknown'),
        'conclusion' => ($run['status'] ?? '') === 'completed' ? ($run['conclusion'] ?? null) : null,
        'retryable' => ($run['event'] ?? '') === 'workflow_dispatch' && ($run['status'] ?? '') === 'completed' &&
            systemCiRetryable($run['conclusion'] ?? '') && (int) ($run['run_attempt'] ?? 1) < 50 &&
            (strtotime($run['created_at'] ?? '') ?: 0) >= $now - 30 * 86400,
        'startedAt' => $run['created_at'] ?? null,
        'finishedAt' => ($run['status'] ?? '') === 'completed' ? ($run['updated_at'] ?? null) : null,
        'url' => 'https://github.com/' . $repository . '/actions/runs/' . (int) $run['id']
    ];
}

function systemCiRetryable(string $conclusion): bool
{
    return in_array($conclusion, ['failure', 'timed_out', 'cancelled', 'startup_failure', 'action_required'], true);
}

/** Only bounded job/step metadata is exposed; raw logs may contain secrets. */
function systemCiFailures(array $result, callable $api): array
{
    if (($result['status'] ?? '') !== 'completed' ||
        !systemCiRetryable($result['conclusion'] ?? '')) return $result;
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

/** Each job's latest result, including the earlier successful jobs kept by a partial rerun. */
function systemCiJobs(array $result, callable $api): array
{
    if (!isset($result['runId'])) return $result;
    $result['jobs'] = [];
    try {
        $data = $api('/actions/runs/' . $result['runId'] . '/jobs?filter=all&per_page=100');
        if (count($data['jobs'] ?? []) < ($data['total_count'] ?? 0)) {
            $data = $api('/actions/runs/' . $result['runId'] . '/jobs?filter=latest&per_page=100');
        }
        $jobs = releaseEvidenceLatestJobs($data['jobs'] ?? [], $result['runId'], $result['attempt']);
        $clean = static function($value): string {
            $text = preg_replace('/[\x00-\x1f\x7f]/', ' ', (string) $value);
            preg_match('/^.{0,240}/us', $text, $match);
            return $match[0] ?? '';
        };
        foreach (array_slice($jobs, 0, 12) as $job) {
            $steps = [];
            foreach (array_slice($job['steps'] ?? [], 0, 40) as $step) {
                $steps[] = ['number'=>(int) ($step['number'] ?? 0), 'name'=>$clean($step['name'] ?? ''),
                    'status'=>$clean($step['status'] ?? 'pending'), 'conclusion'=>$step['conclusion'] ?? null,
                    'startedAt'=>$step['started_at'] ?? null, 'finishedAt'=>$step['completed_at'] ?? null];
            }
            $result['jobs'][] = ['id'=>(int) ($job['id'] ?? 0), 'name'=>$clean($job['name'] ?? ''),
                'attempt'=>(int) $job['run_attempt'],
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
    $source = releaseEvidenceSource();
    if ($source['repositoryId'] < 1) return ['available' => false, 'sha' => $sha, 'status' => 'unavailable',
        'conclusion' => null, 'reason' => 'current_source_mismatch'];
    $cache = systemCiRead($source);
    if (($cache['sha'] ?? '') !== $sha) $cache = [];
    if (!$force && ($cache['sha'] ?? '') === $sha && time() - (int) ($cache['fetchedAt'] ?? 0) < 15)
        return $cache['result'] ?? [];
    $api ??= static fn (string $path): array => releaseEvidenceWorkflowApi($path, source: $source);
    try {
        $data = $api('/actions/workflows/full-ci.yml/runs?per_page=20');
        $result = systemCiJobs(systemCiFailures(systemCiNormalize($data['workflow_runs'] ?? [], $sha, $cache, source: $source), $api), $api);
    } catch (Throwable $e) {
        $result = [
            'available' => false, 'sha' => $sha, 'status' => 'unavailable', 'conclusion' => null,
            'reason' => match ($e->getCode()) {
                301, 302, 303, 307, 308 => 'repository_moved',
                401 => 'github_token_invalid',
                403 => 'github_permission_denied',
                404 => 'github_resource_not_found',
                429 => 'github_rate_limited',
                default => $e->getMessage() === 'github_evidence_token_missing' ? 'token_missing' : 'github_unavailable'
            },
            'httpStatus' => $e->getCode()
        ];
    }
    if ($source !== releaseEvidenceSource()) return ['available' => false, 'sha' => $sha, 'status' => 'unavailable',
        'conclusion' => null, 'reason' => 'current_source_mismatch'];
    if ($persist) {
        $file = systemCiFile();
        if (!is_dir(dirname($file))) mkdir(dirname($file), 0700, true);
        $lock = fopen($file . '.lock', 'c');
        chmod($file . '.lock', 0600);
        if ($lock && flock($lock, LOCK_EX | LOCK_NB)) {
            $latest = systemCiRead($source);
            if (($latest['sha'] ?? '') === $sha) $cache = $latest;
            if ($result['available']) $result = systemCiPreserveFailures(
                systemCiNormalize($data['workflow_runs'] ?? [], $sha, $cache, source: $source), $result);
            systemCiWrite(array_merge($cache, ['sha' => $sha, 'fetchedAt' => time(), 'result' => $result]), $source);
            flock($lock, LOCK_UN);
        } elseif ($result['available']) {
            $result = systemCiPreserveFailures(
                systemCiNormalize($data['workflow_runs'] ?? [], $sha, systemCiRead($source), source: $source), $result);
        }
        if ($lock) fclose($lock);
    }
    return $result;
}

function systemCiDispatch(string $sha, ?callable $api = null, int $retryRun = 0, int $retryAttempt = 0): array
{
    if (!preg_match('/^[0-9a-f]{40}$/', $sha)) throw new RuntimeException('invalid_target');
    $file = systemCiFile();
    if (!is_dir(dirname($file))) mkdir(dirname($file), 0700, true);
    $lock = fopen($file . '.lock', 'c');
    chmod($file . '.lock', 0600);
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) throw new RuntimeException('full_ci_busy');
    $source = releaseEvidenceSource();
    $api ??= static fn (string $path, ?array $body = null): array => releaseEvidenceWorkflowApi($path, $body, $source);
    try {
        $status = systemCiStatus($sha, true, $api, false);
        if (!$status['available']) throw new RuntimeException($status['reason'], (int) ($status['httpStatus'] ?? 0));
        if (in_array($status['status'], ['requested', 'queued', 'in_progress', 'waiting', 'pending'], true))
            return ['started' => false, 'fullCi' => $status];
        $retrySame = $retryRun > 0 && ($status['runId'] ?? 0) === $retryRun &&
            ($status['attempt'] ?? 0) === $retryAttempt && !empty($status['retryable']);
        $retryPrevious = $retryRun > 0 && ($status['previousFailure']['runId'] ?? 0) === $retryRun &&
            ($status['previousFailure']['attempt'] ?? 0) === $retryAttempt;
        if ($retryRun > 0 && !$retrySame && !$retryPrevious)
            throw new RuntimeException('full_ci_retry_stale', 409);
        // Reserve before dispatch so an ambiguous HTTP timeout cannot cause an immediate duplicate.
        $request = ['sha' => $sha, 'requestedAt' => time(), 'previousRunId' => max((int) ($status['runId'] ?? 0),
            (int) (systemCiRead($source)['previousRunId'] ?? 0))];
        if ($retrySame) $request += ['retryRunId' => $retryRun, 'previousAttempt' => $retryAttempt];
        systemCiWrite($request, $source);
        try {
            if ($retrySame) {
                $api('/actions/runs/' . $retryRun . '/rerun-failed-jobs', ['enable_debug_logging' => false]);
            } else {
                $inputs = ['sha' => $sha, 'production' => true];
                if ($retryPrevious) $inputs['resume_run'] = (string) $retryRun;
                $api('/actions/workflows/full-ci.yml/dispatches', ['ref' => 'main', 'inputs' => $inputs]);
            }
        } catch (Throwable $e) {
            $statusCode = $e->getCode();
            if (in_array($statusCode, [401, 403, 404, 422, 429], true)) {
                systemCiWrite([], $source);
                $reason = match ($statusCode) {
                    401 => 'github_token_invalid', 403 => 'github_permission_denied',
                    404 => 'github_resource_not_found', 422 => 'github_validation_failed', 429 => 'github_rate_limited',
                };
                throw new RuntimeException($reason, $statusCode);
            }
            throw new RuntimeException('full_ci_dispatch_unconfirmed', $statusCode);
        }
        $result = systemCiNormalize([], $sha, $request, source: $source);
        systemCiWrite($request + ['result' => $result, 'fetchedAt' => time()], $source);
        return ['started' => true, 'fullCi' => $result];
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}
