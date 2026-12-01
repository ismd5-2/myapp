<?php
declare(strict_types=1);
const PRODUCTION_REPOSITORY_ID = 1414460988;
const PRODUCTION_REPOSITORY_BOOTSTRAP = 'issmd5/myapp';

/**
 * An activated, verified production repository overrides stale host variables.
 * The active repository (pinned by the immutable repository ID) is authoritative
 * across owner transfers. Any well-formed configured repository is accepted so a
 * transfer does not require code changes; the bootstrap name is used only before
 * the first activation is recorded.
 */
function releaseEvidenceSelectRepository(array $record, string $configured): string
{
    $active = $record['activeRepository'] ?? null;
    if (($record['activeRepositoryId'] ?? 0) === PRODUCTION_REPOSITORY_ID &&
        is_string($active) &&
        preg_match('~^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$~D', $active)) {
        return $active;
    }
    if (preg_match('~^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$~D', $configured)) {
        return $configured;
    }
    // Bootstrap only; activeRepository remains authoritative for later transfers.
    return PRODUCTION_REPOSITORY_BOOTSTRAP;
}

function releaseEvidenceRepository(bool $preferActive = false): string
{
    $file = '/www/backup/app-updates/production/provision.json';
    $record = [];
    if (is_file($file) && !is_link($file) && fileowner($file) === 0 && !(fileperms($file) & 0077)) {
        $record = json_decode((string) @file_get_contents($file, false, null, 0, 262144), true) ?: [];
    }
    return releaseEvidenceSelectRepository($record, (string) (getenv('UPDATE_GITHUB_REPOSITORY') ?: ''));
}

/**
 * Full CI and release evidence use the installed GitHub App when provisioned.
 * The older read-token path is retained only for non-App installations.
 */
function releaseEvidenceWorkflowApi(string $path, ?array $body = null): array
{
    require_once __DIR__ . '/verify-release-ci.php';
    if (releaseCiUsesGithubApp()) {
        require_once __DIR__ . '/production-updates.php';
        return productionReleaseApi('release_evidence', $path, $body);
    }
    return releaseEvidenceApi($path, $body);
}

function releaseEvidenceReadToken(): string
{
    $file = getenv('UPDATE_GITHUB_TOKEN_FILE') ?: '/www/server/app-update/github-token';
    $token = trim((string) (getenv('QUANGIT_EVIDENCE_GITHUB_TOKEN') ?: (is_file($file) ? file_get_contents($file) : '')));
    if ($token === '' || preg_match('/[^\x21-\x7e]/', $token)) {
        throw new RuntimeException('github_evidence_token_missing');
    }
    return $token;
}

/** Host-only GitHub verification. No provider credentials or GitHub token leave the VPS. */
function releaseEvidenceApi(string $path, ?array $body = null, ?string $method = null): array
{
    $repository = releaseEvidenceRepository();
    if (!preg_match('~^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$~', $repository)) {
        throw new RuntimeException('invalid_repository');
    }
    $token = releaseEvidenceReadToken();
    $context = stream_context_create(['http' => [
        'method' => $method ?? ($body === null ? 'GET' : 'POST'), 'timeout' => 8, 'ignore_errors' => true, 'follow_location' => 0,
        'header' => "Accept: application/vnd.github+json\r\nUser-Agent: QuangIT-Release\r\nAuthorization: Bearer " . $token . "\r\nContent-Type: application/json\r\n",
        'content' => $body === null ? '' : json_encode($body)
    ], 'ssl' => ['verify_peer' => true, 'verify_peer_name' => true]]);
    $response = @file_get_contents('https://api.github.com/repos/' . $repository . $path, false, $context, 0, 524289);
    if ($response === false || strlen($response) > 524288 ||
        !preg_match('~^HTTP/\S+ 2[0-9]{2}~', $http_response_header[0] ?? '')) {
        preg_match('~^HTTP/\S+ ([0-9]{3})~', $http_response_header[0] ?? '', $statusMatch);
        throw new RuntimeException('github_evidence_unavailable', (int) ($statusMatch[1] ?? 0));
    }
    return $response === '' ? [] : (json_decode($response, true) ?: []);
}

function releaseEvidenceLatestJobs(array $rows, int $runId, int $attempt): array
{
    $jobs = [];
    foreach ($rows as $job) {
        $name = $job['name'] ?? '';
        $number = (int) ($job['run_attempt'] ?? 0);
        if ($name === '' || (int) ($job['run_id'] ?? 0) !== $runId || $number < 1 || $number > $attempt) continue;
        if ($number > ($jobs[$name]['run_attempt'] ?? 0)) $jobs[$name] = $job;
    }
    return $jobs;
}

function releaseEvidenceRunJobs(int $runId, callable $api): array
{
    $jobs = [];
    for ($page = 1; $page <= 8; $page++) {
        $data = $api('/actions/runs/' . $runId . '/jobs?filter=all&per_page=50&page=' . $page);
        if (!isset($data['total_count']) || !is_array($data['jobs'] ?? null)) break;
        array_push($jobs, ...$data['jobs']);
        if ($data['total_count'] === count($jobs)) return ['total_count' => count($jobs), 'jobs' => $jobs];
        if (count($data['jobs']) !== 50) break;
    }
    throw new RuntimeException('incomplete_job_evidence');
}

function verifyReleaseEvidence(array $run, array $jobs, string $sha, string $repository, int $now): array
{
    if (!preg_match('/^[0-9a-f]{40}$/', $sha) ||
        ($run['display_title'] ?? '') !== 'Full CI ' . $sha ||
        ($run['path'] ?? '') !== '.github/workflows/full-ci.yml' ||
        ($run['head_branch'] ?? '') !== 'main' ||
        ($run['repository']['full_name'] ?? '') !== $repository ||
        !in_array($run['event'] ?? '', ['workflow_run', 'workflow_dispatch', 'schedule'], true) ||
        ($run['status'] ?? '') !== 'completed') {
        throw new RuntimeException('unrelated_or_incomplete_full_ci');
    }
    $finished = strtotime($run['updated_at'] ?? '') ?: 0;
    if ($finished > $now + 60 || $now - $finished > 7 * 86400) {
        throw new RuntimeException('stale_full_ci');
    }
    if (($run['conclusion'] ?? '') !== 'success') {
        return ['status' => 'fail', 'runId' => (string) $run['id'], 'attempt' => (int) $run['run_attempt']];
    }
    if (($jobs['total_count'] ?? 0) !== count($jobs['jobs'] ?? [])) {
        throw new RuntimeException('incomplete_job_evidence');
    }
    $latest = releaseEvidenceLatestJobs($jobs['jobs'] ?? [], (int) $run['id'], (int) $run['run_attempt']);
    $passed = static function (array $job, array $steps): bool {
        if (($job['status'] ?? '') !== 'completed' || ($job['conclusion'] ?? '') !== 'success') return false;
        $success = array_column($job['steps'] ?? [], 'conclusion', 'name');
        foreach ($steps as $name) {
            if (($success[$name] ?? '') !== 'success') return false;
        }
        return true;
    };
    if (!isset($latest['Plan Full CI']) && isset($latest['Full regression checks'])) {
        $pass = $passed($latest['Full regression checks'], [
            'Validate release checkout', 'Run full checks', 'Run production public browser smoke'
        ]);
    } else {
        $pass = $passed($latest['Full regression checks'] ?? [], ['Run full checks']) &&
            $passed($latest['Full CI / production-smoke'] ?? [], [
                'Validate release checkout', 'Run production public browser smoke'
            ]);
        foreach (['release', 'integration', 'browser'] as $suite) {
            $job = $latest['Full CI / ' . $suite] ?? [];
            $pass = $pass && ($passed($job, ['Validate release checkout', 'Execute checks']) ||
                $passed($job, ['Validate release checkout', 'Reuse verified result']));
        }
    }
    return ['status' => $pass ? 'pass' : 'fail', 'runId' => (string) $run['id'], 'attempt' => (int) $run['run_attempt']];
}

function releaseEvidenceCommand(array $parts): string
{
    if (array_slice($parts, 0, 2) === ['docker', 'compose'] &&
        explode('.', gethostname() ?: '')[0] === 'ip-172-31-31-107') {
        array_splice($parts, 2, 0, ['-p', 'quangitpro', '-f', '/srv/quangit-production-candidate/compose.json',
            '--profile', 'cutover', '--profile', 'worker']);
    }
    $process = proc_open($parts, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, '/www/wwwroot/quangit.pro');
    if (!is_resource($process)) throw new RuntimeException('evidence_command_failed');
    fclose($pipes[0]);
    $output = stream_get_contents($pipes[1]);
    $error = stream_get_contents($pipes[2]);
    fclose($pipes[1]); fclose($pipes[2]);
    $status = proc_close($process);
    if ($status !== 0) throw new RuntimeException('release_evidence_gate_failed');
    return trim($output);
}

function releaseEvidenceMain(array $argv): void
{
    $mode = $argv[1] ?? '';
    if ($mode === 'dispatch') {
        $sha = $argv[2] ?? '';
        if (!preg_match('/^[0-9a-f]{40}$/', $sha)) throw new RuntimeException('invalid_release_sha');
        releaseEvidenceWorkflowApi('/actions/workflows/full-ci.yml/dispatches', ['ref' => 'main', 'inputs' => ['sha' => $sha]]);
        echo json_encode(['state' => 'awaiting_browser', 'releaseSha' => $sha]) . PHP_EOL;
        return;
    }
    $id = $argv[2] ?? '';
    if ($mode !== 'record' || !preg_match('/^[1-9][0-9]*$/', $id)) throw new RuntimeException('invalid_run_id');
    $runtime = json_decode(releaseEvidenceCommand(['docker', 'compose', 'exec', '-T', 'app', 'node', 'scripts/release-smoke.js', 'identity']), true);
    $sha = $runtime['releaseSha'] ?? '';
    if (!preg_match('/^[0-9a-f]{40}$/', $sha) || ($runtime['environment'] ?? '') !== 'production') {
        throw new RuntimeException('unknown_production_identity');
    }
    // Full CI dispatches the recorder before its post-job cleanup finishes.
    // Only a completed run can supply evidence; never trust an in-progress success claim.
    $deadline = time() + 60;
    do {
        $run = releaseEvidenceWorkflowApi('/actions/runs/' . $id);
        if (($run['status'] ?? '') === 'completed') break;
        if (time() >= $deadline) throw new RuntimeException('full_ci_completion_timeout');
        sleep(2);
    } while (true);
    $attempt = (int) ($run['run_attempt'] ?? 0);
    if ($attempt < 1) throw new RuntimeException('invalid_run_attempt');
    $jobs = ($run['conclusion'] ?? '') === 'success' ? releaseEvidenceRunJobs((int) $id, 'releaseEvidenceWorkflowApi') : [];
    $repository = releaseEvidenceRepository();
    $evidence = verifyReleaseEvidence($run, $jobs, $sha, $repository, time());
    $runs = releaseEvidenceWorkflowApi('/actions/workflows/full-ci.yml/runs?per_page=20');
    $found = false;
    foreach ($runs['workflow_runs'] ?? [] as $candidate) {
        if (($candidate['display_title'] ?? '') === 'Full CI ' . $sha) {
            $found = true;
            if ((string) $candidate['id'] !== $id) throw new RuntimeException('superseded_full_ci');
            break;
        }
    }
    if (!$found) throw new RuntimeException('missing_latest_run_evidence');
    echo releaseEvidenceCommand(['docker', 'compose', 'exec', '-T', 'app', 'node', 'scripts/release-smoke.js',
        'record-verified-run', '--sha', $sha, '--run-id', $id, '--attempt', (string) $attempt,
        '--status', $evidence['status'], '--completed-at', $run['updated_at']]) . PHP_EOL;
}

if (isset($_SERVER['SCRIPT_FILENAME']) && realpath($_SERVER['SCRIPT_FILENAME']) === __FILE__) {
    try {
        releaseEvidenceMain($argv);
    } catch (Throwable $error) {
        fwrite(STDERR, 'Release evidence: ' . $error->getMessage() . PHP_EOL);
        exit(1);
    }
}
