<?php
declare(strict_types=1);

require_once __DIR__ . '/verify-release-evidence.php';

const PRODUCTION_REPOSITORY = 'issha4/myapp';
const PRODUCTION_UPDATE_STATE = '/www/backup/app-updates/production';
const PRODUCTION_UPDATE_VAULT = '/www/server/app-update/production-vault';

final class ProductionUpdateFailure extends RuntimeException
{
    public function __construct(public readonly string $step, public readonly string $reason, int $status = 0)
    {
        parent::__construct($reason, $status);
    }

    public function result(): array
    {
        return ['step' => $this->step, 'reason' => $this->reason, 'httpStatus' => $this->getCode()];
    }
}

function productionRepository(): string
{
    return releaseEvidenceRepository();
}

function productionRequireRepository(array $info, string $requested): void
{
    $reason = match (true) {
        ($info['id'] ?? 0) !== PRODUCTION_REPOSITORY_ID => 'repository_id_mismatch',
        ($info['private'] ?? false) !== true => 'repository_not_private',
        ($info['full_name'] ?? '') !== $requested => 'repository_name_mismatch',
        ($info['default_branch'] ?? '') !== 'main' => 'repository_default_branch_mismatch',
        default => null,
    };
    if ($reason !== null) throw new ProductionUpdateFailure('verify_repository', $reason);
}

function productionSha(string $value): bool
{
    return preg_match('/^[a-f0-9]{40}$/D', $value) === 1;
}

function productionRead(string $file): array
{
    return json_decode((string) @file_get_contents($file, false, null, 0, 262144), true) ?: [];
}

function productionWrite(string $file, array $data): void
{
    $directory = dirname($file);
    if ((!is_dir($directory) && !@mkdir($directory, 0700, true) && !is_dir($directory)) ||
        is_link($directory) || (fileperms($directory) & 0077)) {
        throw new ProductionUpdateFailure('save_state', 'state_unwritable');
    }
    $temp = tempnam($directory, '.update-');
    if ($temp === false) throw new ProductionUpdateFailure('save_state', 'state_unwritable');
    try {
        if (!chmod($temp, 0600) || file_put_contents($temp, json_encode($data, JSON_THROW_ON_ERROR)) === false ||
            !rename($temp, $file)) {
            throw new ProductionUpdateFailure('save_state', 'state_unwritable');
        }
    } finally {
        if (is_file($temp)) unlink($temp);
    }
}

function productionLock(string $name)
{
    $dir = PRODUCTION_UPDATE_STATE;
    if ((!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) ||
        is_link($dir) || (fileperms($dir) & 0077)) {
        throw new ProductionUpdateFailure($name, 'state_unwritable');
    }
    $file = $dir . '/' . $name . '.lock';
    $lock = fopen($file, 'c');
    if (!$lock) throw new ProductionUpdateFailure($name, 'state_unwritable');
    chmod($file, 0600);
    if (!flock($lock, LOCK_EX | LOCK_NB)) {
        fclose($lock);
        throw new ProductionUpdateFailure($name, 'operation_in_progress');
    }
    return $lock;
}

function productionGithubReason(Throwable $error): string
{
    return match (true) {
        $error->getMessage() === 'github_evidence_token_missing' => 'host_token_missing',
        $error->getCode() === 401 => 'github_token_invalid',
        $error->getCode() === 403 => 'github_permission_denied',
        $error->getCode() === 404 => 'github_resource_not_found',
        $error->getCode() === 409 => 'github_conflict',
        $error->getCode() === 422 => 'github_validation_failed',
        $error->getCode() === 429 => 'github_rate_limited',
        $error->getCode() >= 500 => 'github_server_error',
        default => 'github_unreachable',
    };
}

function productionApi(string $step, string $path, ?array $body = null, ?string $method = null): array
{
    try {
        return releaseEvidenceApi($path, $body, $method);
    } catch (RuntimeException $error) {
        throw new ProductionUpdateFailure($step, productionGithubReason($error), $error->getCode());
    }
}

function githubCenterPage(string $kind, int $page): array
{
    $paths = [
        'branches' => '/branches',
        'commits' => '/commits',
        'issues' => '/issues',
        'pulls' => '/pulls',
        'runs' => '/actions/runs',
        'releases' => '/releases'
    ];
    if (!isset($paths[$kind]) || $page < 1 || $page > 100) throw new RuntimeException('github_request_invalid');
    $repo = productionRepository();
    $info = productionApi('verify_repository', '');
    productionRequireRepository($info, $repo);
    $items = productionApi('read_repository', $paths[$kind] . '?per_page=15&page=' . $page);
    if ($kind === 'runs') $items = $items['workflow_runs'] ?? [];
    $rows = [];
    foreach ($items as $row) {
        if (!is_array($row)) continue;
        $title = (string) ($row['title'] ?? $row['name'] ?? $row['tag_name'] ?? '');
        $status = (string) ($row['conclusion'] ?? $row['state'] ?? $row['status'] ?? '');
        $link = (string) ($row['html_url'] ?? '');
        if ($kind === 'issues' && isset($row['pull_request'])) continue;
        if ($kind === 'commits') {
            $title = strtok((string) ($row['commit']['message'] ?? ''), "\n") ?: '';
            $status = substr((string) ($row['sha'] ?? ''), 0, 12);
        }
        if ($kind === 'branches') {
            $status = substr((string) ($row['commit']['sha'] ?? ''), 0, 12);
            $link = 'https://github.com/' . $repo . '/tree/' . rawurlencode($title);
        }
        if ($kind === 'pulls' && ($row['draft'] ?? false)) $status = 'draft';
        if ($title === '') continue;
        $rows[] = [
            'title' => substr($title, 0, 260), 'status' => substr($status, 0, 40),
            'url' => str_starts_with($link, 'https://github.com/' . $repo . '/') ? $link : '',
            'number' => isset($row['number']) ? (int) $row['number'] : null
        ];
    }
    return ['repository' => $repo, 'repositoryId' => $info['id'], 'branch' => $info['default_branch'],
        'rows' => $rows, 'next' => count($items) === 15 && $page < 100];
}

function githubCenterIssue(string $input): array
{
    $data = json_decode($input, true, 512, JSON_THROW_ON_ERROR);
    $title = $data['title'] ?? '';
    if (!is_string($title) || trim($title) === '' || strlen($title) > 240) throw new RuntimeException('github_request_invalid');
    $repo = productionRepository();
    productionRequireRepository(productionApi('verify_repository', ''), $repo);
    $issue = productionApi('create_issue', '/issues', ['title' => trim($title)]);
    $number = $issue['number'] ?? null;
    if (!is_int($number) || $number < 1) throw new RuntimeException('github_request_failed');
    return ['number' => $number, 'url' => 'https://github.com/' . $repo . '/issues/' . $number];
}

function productionWorkflowRuns(string $workflow, ?callable $api = null): array
{
    $api ??= 'productionApi';
    return $api('read_' . $workflow, '/actions/workflows/' . $workflow . '.yml/runs?branch=main&event=workflow_dispatch&per_page=20')['workflow_runs'] ?? [];
}

function productionActive(string $status): bool
{
    return in_array($status, ['requested', 'queued', 'in_progress', 'waiting', 'pending', 'requested_unconfirmed'], true);
}

function productionRun(array $run, string $workflow, string $repo): ?array
{
    $id = (int) ($run['id'] ?? 0);
    $attempt = (int) ($run['run_attempt'] ?? 0);
    $path = '.github/workflows/' . $workflow . '.yml';
    if ($id < 1 || $attempt < 1 || ($run['path'] ?? '') !== $path || ($run['head_branch'] ?? '') !== 'main' ||
        ($run['event'] ?? '') !== 'workflow_dispatch' ||
        (int) ($run['repository']['id'] ?? 0) !== PRODUCTION_REPOSITORY_ID) {
        return null;
    }
    $title = (string) ($run['display_title'] ?? '');
    $target = '';
    $source = 'github';
    $correlation = '';
    if ($workflow === 'deploy') {
        if (preg_match('/^Deploy ([a-f0-9]{40}) · (auto|admin|github)(?: · ([a-f0-9]{24}))?$/uD', $title, $parts)) {
            [, $target, $source] = $parts;
            $correlation = $parts[3] ?? '';
        } elseif ($title === 'Deploy Production' && productionSha((string) ($run['head_sha'] ?? ''))) {
            $target = $run['head_sha'];
            if (($run['actor']['login'] ?? '') === 'github-actions[bot]') $source = 'auto';
        } else {
            return null;
        }
    } elseif ($workflow === 'release-evidence') {
        if (!preg_match('/^Release Evidence ([1-9][0-9]{0,15})$/D', $title, $parts)) return null;
        $correlation = $parts[1];
    }
    return [
        'repository' => $repo, 'repositoryId' => PRODUCTION_REPOSITORY_ID,
        'runId' => $id, 'attempt' => $attempt, 'sha' => $target, 'source' => $source,
        'correlation' => $correlation, 'status' => (string) ($run['status'] ?? ''),
        'conclusion' => $run['conclusion'] ?? null,
        'startedAt' => $run['run_started_at'] ?? $run['created_at'] ?? null,
        'updatedAt' => $run['updated_at'] ?? null, 'url' => 'https://github.com/' . $repo . '/actions/runs/' . $id,
    ];
}

function productionSteps(array $run, string $workflow, ?callable $api = null): array
{
    $api ??= 'productionApi';
    $id = $run['runId'];
    $jobPath = '/actions/runs/' . $id . '/attempts/' . $run['attempt'] . '/jobs?per_page=30';
    try {
        $jobs = $api('read_jobs', $jobPath)['jobs'] ?? [];
        $steps = [];
        foreach (array_slice($jobs, 0, 8) as $job) {
            foreach (array_slice($job['steps'] ?? [], 0, 25) as $step) {
                $clean = static function ($value, int $length): string {
                    preg_match('/^.{0,' . $length . '}/us', (string) $value, $match);
                    return $match[0] ?? '';
                };
                $name = $clean($step['name'] ?? '', 125);
                if ($name === '' || $name === 'Set up job' || $name === 'Complete job' || str_starts_with($name, 'Post ')) continue;
                $steps[] = [
                    'name' => $clean($job['name'] ?? '', 100) . ' / ' . $name,
                    'status' => $step['status'] ?? '', 'conclusion' => $step['conclusion'] ?? null,
                    'startedAt' => $step['started_at'] ?? null, 'finishedAt' => $step['completed_at'] ?? null,
                ];
                if (count($steps) >= 30) break 2;
            }
        }
        $run['steps'] = $steps;
    } catch (ProductionUpdateFailure $error) {
        $run['jobsError'] = $error->result();
    }
    if ($workflow === 'deploy') {
        $event = productionRead(PRODUCTION_UPDATE_STATE . '/runs/' . $id . '-' . $run['attempt'] . '.json');
        if (($event['sha'] ?? null) === $run['sha'] &&
            preg_match('/^[a-z0-9_:-]{3,100}$/D', (string) ($event['phase'] ?? ''))) {
            $run['host'] = $event;
        }
        $outcome = $run['host']['phase'] ?? '';
        $run['outcome'] = match (true) {
            in_array($outcome, ['rolled_back', 'recovery_required'], true) => $outcome,
            $run['conclusion'] !== 'success' => null,
            in_array($outcome, ['deployed', 'up_to_date', 'no_app_changes'], true) => $outcome,
            default => 'success_unverified',
        };
    }
    return $run;
}

function productionPending(array $reservation, array $runs): ?array
{
    if (!isset($reservation['correlation']) || ($reservation['repository'] ?? '') !== productionRepository()) return null;
    foreach ($runs as $run) {
        if (($run['correlation'] ?? '') === $reservation['correlation'] && $run['sha'] === $reservation['sha']) return null;
    }
    $age = time() - (int) $reservation['requested'];
    return $reservation + [
        'source' => 'admin', 'status' => $age < 120 ? 'requested' : ($age < 600 ? 'requested_unconfirmed' : 'dispatch_not_found'),
        'startedAt' => gmdate('c', $reservation['requested']),
        'error' => $age < 120 ? null : ['step' => 'dispatch_deploy', 'reason' => 'dispatch_unconfirmed'],
    ];
}

function productionStatus(?array $fullCi = null): array
{
    $repo = productionRepository();
    $cacheFile = PRODUCTION_UPDATE_STATE . '/status.json';
    $cache = productionRead($cacheFile);
    if (($cache['repository'] ?? null) !== $repo || ($cache['fullCiRun'] ?? null) !== ($fullCi['runId'] ?? null)) $cache = [];
    if (($cache['fetched'] ?? 0) > time() - 12) return $cache;
    $base = ['repository' => $repo, 'fullCiRun' => $fullCi['runId'] ?? null, 'fetched' => time()];
    try {
        $runs = array_values(array_filter(array_map(
            fn ($run) => productionRun($run, 'deploy', $repo),
            productionWorkflowRuns('deploy')
        )));
        $pending = productionPending(productionRead(PRODUCTION_UPDATE_STATE . '/dispatch.json'), $runs);
        usort($runs, static fn($a, $b) =>
            ((int) productionActive($b['status']) <=> (int) productionActive($a['status'])) ?: ($b['runId'] <=> $a['runId']));
        $base['runs'] = array_slice($runs, 0, 6);
        $previous = [];
        foreach ($cache['runs'] ?? [] as $old) {
            if (isset($old['runId'], $old['attempt'])) $previous[$old['runId'] . '-' . $old['attempt']] = $old;
        }
        $jobsUnavailable = false;
        foreach ($base['runs'] as &$run) {
            $old = $previous[$run['runId'] . '-' . $run['attempt']] ?? null;
            $retained = $run['status'] === 'completed' && $old && $old['status'] === 'completed' &&
                ($old['updatedAt'] ?? null) === $run['updatedAt'] && isset($old['steps']) &&
                ($old['outcome'] ?? null) !== 'success_unverified';
            if ($retained) $run += $old;
            elseif (!$jobsUnavailable) {
                $run = productionSteps($run, 'deploy');
                $jobsUnavailable = isset($run['jobsError']);
            }
        }
        unset($run);
        if ($pending) array_unshift($base['runs'], $pending);
    } catch (ProductionUpdateFailure $error) {
        $base['runs'] = $cache['runs'] ?? [];
        $base['error'] = $error->result();
    }
    if (!empty($fullCi['runId'])) {
        try {
            foreach (productionWorkflowRuns('release-evidence') as $candidate) {
                $run = productionRun($candidate, 'release-evidence', $repo);
                if ($run && $run['correlation'] === (string) $fullCi['runId']) {
                    $base['evidence'] = productionSteps($run, 'release-evidence');
                    break;
                }
            }
        } catch (ProductionUpdateFailure $error) {
            $base['evidenceError'] = $error->result();
            $base['evidence'] = $cache['evidence'] ?? null;
        }
    }
    productionWrite($cacheFile, $base);
    return $base;
}

function productionDispatch(string $target, string $runtime): array
{
    if (!productionSha($target) || !productionSha($runtime)) {
        throw new ProductionUpdateFailure('check_deploy_sha', 'release_identity_mismatch');
    }
    if ($runtime === $target) return ['started' => false, 'reason' => 'up_to_date'];
    $lock = productionLock('dispatch_deploy');
    try {
        $repo = productionRepository();
        productionRequireRepository(productionApi('verify_repository', ''), $repo);
        $main = productionApi('check_deploy_sha', '/branches/main');
        if (($main['commit']['sha'] ?? '') !== $target) throw new ProductionUpdateFailure('check_deploy_sha', 'main_sha_changed');
        $runs = array_values(array_filter(array_map(fn ($run) => productionRun($run, 'deploy', $repo), productionWorkflowRuns('deploy'))));
        foreach ($runs as $run) {
            if ($run['sha'] === $target && productionActive($run['status'])) {
                return ['started' => false, 'reason' => 'already_running', 'job' => $run];
            }
        }
        $file = PRODUCTION_UPDATE_STATE . '/dispatch.json';
        $pending = productionPending(productionRead($file), $runs);
        if ($pending && $pending['sha'] === $target && $pending['requested'] > time() - 600) {
            return ['started' => false, 'reason' => $pending['status'], 'job' => $pending];
        }
        $reservation = [
            'repository' => $repo, 'repositoryId' => PRODUCTION_REPOSITORY_ID, 'sha' => $target,
            'requested' => time(), 'correlation' => bin2hex(random_bytes(12)),
        ];
        productionWrite($file, $reservation);
        try {
            productionApi('dispatch_deploy', '/actions/workflows/deploy.yml/dispatches', [
                'ref' => 'main', 'inputs' => ['sha' => $target, 'source' => 'admin', 'request_id' => $reservation['correlation']],
            ]);
        } catch (ProductionUpdateFailure $error) {
            if (in_array($error->getCode(), [401, 403, 404, 409, 422, 429], true)) {
                productionWrite($file, []);
            } else {
                throw new ProductionUpdateFailure('dispatch_deploy', 'dispatch_unconfirmed', $error->getCode());
            }
            throw $error;
        } finally {
            @unlink(PRODUCTION_UPDATE_STATE . '/status.json');
        }
        return ['started' => true, 'job' => productionPending($reservation, [])];
    } finally {
        fclose($lock);
    }
}
