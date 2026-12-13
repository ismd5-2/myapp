<?php
declare(strict_types=1);
// Only a protected local record may bootstrap the original, unscoped
// installation. A different selected destination must always use its own
// approval and connection receipt.
function releaseEvidenceRecord(string $file): array
{
    if (!file_exists($file) && !is_link($file)) return [];
    $directory = dirname($file);
    $raw = is_dir($directory) && !is_link($directory) && fileowner($directory) === 0 && !(fileperms($directory) & 0022) &&
        is_file($file) && !is_link($file) && fileowner($file) === 0 && !(fileperms($file) & 0077)
        ? @file_get_contents($file, false, null, 0, 262145) : false;
    $record = is_string($raw) && strlen($raw) <= 262144 ? json_decode($raw, true) : null;
    return is_array($record) ? $record : ['activeRepositoryId' => 0];
}

function releaseEvidenceBootstrap(array $record, array $app): array
{
    $invalid = ['repository' => '', 'repositoryId' => 0];
    if (isset($app['pending']) || array_key_exists('activeRepositoryId', $app)) return $invalid;
    $active = $app['active'] ?? [];
    if (!is_array($active) || (isset($app['version']) && $app['version'] !== 1)) return $invalid;
    if (array_key_exists('activeSource', $record)) {
        // A previous direct setup may already have recorded full metadata.
        // Never infer direct approval from the selected destination alone.
        $bootstrap = $record['bootstrapRepositoryId'] ?? ($active['repositoryId'] ?? null);
        if (!is_array($record['activeSource']) || $bootstrap !== ($record['activeRepositoryId'] ?? 0) ||
            $bootstrap !== ($active['repositoryId'] ?? 0)) return $invalid;
    }
    if (array_key_exists('activeRepositoryId', $record)) {
        $id = $record['activeRepositoryId'];
        $name = $record['activeRepository'] ?? null;
        if (isset($active['repositoryId']) && $active['repositoryId'] !== $id) return $invalid;
    } elseif (isset($active['repositoryId'])) {
        $id = $active['repositoryId'];
        $name = $active['repository'] ?? null;
    } else {
        $value = (string) getenv('UPDATE_GITHUB_REPOSITORY_ID');
        $id = preg_match('/^[1-9][0-9]{0,15}$/D', $value) ? (int) $value : 0;
        $name = (string) getenv('UPDATE_GITHUB_REPOSITORY');
    }
    if (!is_int($id) || $id < 1 || !is_string($name) || !releaseEvidenceRepositoryName($name)) return $invalid;
    $source = ['repository' => $name, 'repositoryId' => $id];
    if (isset($active['ownerId']) && (!is_int($active['ownerId']) || $active['ownerId'] < 1 ||
        !in_array($active['ownerType'] ?? null, ['User', 'Organization'], true) ||
        !in_array($active['visibility'] ?? null, ['private', 'public'], true))) return $invalid;
    if (isset($active['ownerId'], $active['ownerType'], $active['visibility'])) {
        $source += array_intersect_key($active, array_flip(['ownerId', 'ownerType', 'visibility']));
    }
    return $source;
}

const PRODUCTION_PROVISION_RECORD = '/www/backup/app-updates/production/provision.json';
define('PRODUCTION_BOOTSTRAP_SOURCE', releaseEvidenceBootstrap(
    releaseEvidenceRecord(PRODUCTION_PROVISION_RECORD),
    releaseEvidenceRecord('/www/server/app-update/production-vault/github-app-state.json')
));
define('PRODUCTION_REPOSITORY_ID', PRODUCTION_BOOTSTRAP_SOURCE['repositoryId']);

function productionPublicProfile(string $profile): bool
{
    return preg_match('/^(?:ISMD5|QUANGIT)_PROD_PUBLIC_[A-F0-9]{16}_$/D', $profile) === 1;
}

function releaseEvidenceRepositoryMetadata(array $info): ?array
{
    $owner = $info['owner'] ?? [];
    $repository = $info['full_name'] ?? null;
    $visibility = $info['visibility'] ?? null;
    if (!is_int($info['id'] ?? null) || $info['id'] < 1 ||
        !is_string($repository) || !releaseEvidenceRepositoryName($repository) ||
        !is_int($owner['id'] ?? null) || $owner['id'] < 1 || !is_string($owner['login'] ?? null) ||
        explode('/', $repository, 2)[0] !== $owner['login'] ||
        !in_array($owner['type'] ?? null, ['User', 'Organization'], true) ||
        !in_array($visibility, ['public', 'private'], true) || ($info['private'] ?? null) !== ($visibility === 'private')) {
        return null;
    }
    return ['repository' => $repository, 'repositoryId' => $info['id'], 'visibility' => $visibility,
        'ownerId' => $owner['id'], 'ownerType' => $owner['type']];
}

function releaseEvidenceRepositoryName(string $name): bool
{
    return preg_match('~^[A-Za-z0-9][A-Za-z0-9-]{0,38}/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$~D', $name) === 1;
}

function releaseEvidenceSelectSource(array $record, string $configured): array
{
    $fallback = releaseEvidenceRepositoryName($configured) ? $configured : PRODUCTION_BOOTSTRAP_SOURCE['repository'];
    $name = $record['activeRepository'] ?? null;
    $id = $record['activeRepositoryId'] ?? null;
    $identity = $record['activeSource'] ?? null;
    if (!array_key_exists('activeSource', $record) && PRODUCTION_REPOSITORY_ID > 0 &&
        ($id === PRODUCTION_REPOSITORY_ID || !array_key_exists('activeRepositoryId', $record))) {
        $repository = $id !== null && is_string($name) && releaseEvidenceRepositoryName($name) ? $name : $fallback;
        return ['repository' => $repository] + PRODUCTION_BOOTSTRAP_SOURCE;
    }
    $connection = $record['activeConnection'] ?? [];
    $profile = $record['activeProfile'] ?? null;
    if (!is_array($identity) || !is_string($name) || !releaseEvidenceRepositoryName($name) ||
        !is_int($id) || $id < 1 || ($identity['repository'] ?? null) !== $name ||
        ($identity['repositoryId'] ?? null) !== $id || !is_int($identity['ownerId'] ?? null) || $identity['ownerId'] < 1 ||
        !in_array($identity['ownerType'] ?? null, ['User', 'Organization'], true) ||
        !in_array($identity['visibility'] ?? null, ['public', 'private'], true) ||
        !is_string($profile) || !preg_match('/^(?:ISMD5|QUANGIT)_PROD_(?:PUBLIC_)?[A-F0-9]{16}_$/D', $profile) ||
        productionPublicProfile($profile) !== ($identity['visibility'] === 'public') ||
        ($connection['profile'] ?? null) !== $profile || ($connection['repository'] ?? null) !== $name ||
        ($connection['repositoryId'] ?? null) !== (string) $id ||
        !is_int($connection['revision'] ?? null) || $connection['revision'] < 1 ||
        !is_int($record['revision'] ?? null) || $connection['revision'] > $record['revision'] ||
        !is_int($connection['runId'] ?? null) || $connection['runId'] < 1 ||
        !is_int($connection['attempt'] ?? null) || $connection['attempt'] < 1 ||
        !is_string($connection['connectionSha'] ?? null) || !preg_match('/^[a-f0-9]{40}$/D', $connection['connectionSha'])) {
        return ['repository' => $fallback, 'repositoryId' => 0];
    }
    return array_intersect_key($identity, array_flip(['repository', 'repositoryId', 'visibility', 'ownerId', 'ownerType'])) +
        ['revision' => $connection['revision']];
}

function releaseEvidenceSelectRepository(array $record, string $configured): string
{
    return releaseEvidenceSelectSource($record, $configured)['repository'];
}

function releaseEvidenceSource(): array
{
    $record = releaseEvidenceRecord(PRODUCTION_PROVISION_RECORD);
    $configured = (string) getenv('UPDATE_GITHUB_REPOSITORY');
    if (isset(PRODUCTION_BOOTSTRAP_SOURCE['visibility'])) $configured = PRODUCTION_BOOTSTRAP_SOURCE['repository'];
    return releaseEvidenceSelectSource($record, $configured);
}

function releaseEvidenceRepository(bool $preferActive = false): string
{
    return releaseEvidenceSource()['repository'];
}

/**
 * Full CI and release evidence use the installed GitHub App when provisioned.
 * The older read-token path is retained only for non-App installations.
 */
function releaseEvidenceWorkflowApi(string $path, ?array $body = null, ?array $source = null): array
{
    require_once __DIR__ . '/verify-release-ci.php';
    $source ??= releaseEvidenceSource();
    if ($body !== null && $source !== releaseEvidenceSource())
        throw new RuntimeException('current_source_mismatch');
    if (releaseCiUsesGithubApp()) {
        require_once __DIR__ . '/production-updates.php';
        if ($body !== null) {
            if ($source['repositoryId'] !== PRODUCTION_REPOSITORY_ID) {
                require_once __DIR__ . '/production-app.php';
                productionRequireActiveSourceApproval($source);
            }
            productionRequireRepository(productionReleaseApi('verify_repository', '', source: $source),
                $source['repository'], source: $source);
        }
        return productionReleaseApi('release_evidence', $path, $body, $source);
    }
    return releaseEvidenceApi($path, $body, source: $source);
}

function releaseEvidenceReadToken(): string
{
    $file = getenv('UPDATE_GITHUB_TOKEN_FILE') ?: '/www/server/app-update/github-token';
    $token = trim((string) (getenv('ISMD5_EVIDENCE_GITHUB_TOKEN') ?: getenv('QUANGIT_EVIDENCE_GITHUB_TOKEN') ?: (is_file($file) ? file_get_contents($file) : '')));
    if ($token === '' || preg_match('/[^\x21-\x7e]/', $token)) {
        throw new RuntimeException('github_evidence_token_missing');
    }
    return $token;
}

/** Host-only GitHub verification. No provider credentials or GitHub token leave the VPS. */
function releaseEvidenceApi(string $path, ?array $body = null, ?string $method = null, ?array $source = null): array
{
    $source ??= releaseEvidenceSource();
    $repository = $source['repository'];
    if ($source['repositoryId'] < 1 || $source['repositoryId'] !== PRODUCTION_REPOSITORY_ID || !releaseEvidenceRepositoryName($repository)) {
        throw new RuntimeException('invalid_repository');
    }
    $token = releaseEvidenceReadToken();
    $context = stream_context_create(['http' => [
        'method' => $method ?? ($body === null ? 'GET' : 'POST'), 'timeout' => 8, 'ignore_errors' => true, 'follow_location' => 0,
        'header' => "Accept: application/vnd.github+json\r\nUser-Agent: ISMD5-Release\r\nAuthorization: Bearer " . $token . "\r\nContent-Type: application/json\r\n",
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

function verifyReleaseEvidence(array $run, array $jobs, string $sha, string $repository, int $now,
    int $repositoryId = PRODUCTION_REPOSITORY_ID): array
{
    if ($repositoryId < 1 || !preg_match('/^[0-9a-f]{40}$/', $sha) ||
        ($run['display_title'] ?? '') !== 'Full CI ' . $sha ||
        ($run['path'] ?? '') !== '.github/workflows/full-ci.yml' ||
        ($run['head_branch'] ?? '') !== 'main' ||
        ($run['repository']['full_name'] ?? '') !== $repository ||
        ($run['repository']['id'] ?? null) !== $repositoryId ||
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
    $source = releaseEvidenceSource();
    if ($source['repositoryId'] < 1) throw new RuntimeException('unknown_production_identity');
    $repositoryId = $source['repositoryId'];
    $api = static fn(string $path, ?array $body = null): array => releaseEvidenceWorkflowApi($path, $body, $source);
    if ($mode === 'dispatch') {
        $sha = $argv[2] ?? '';
        if ($repositoryId < 1 || !preg_match('/^[0-9a-f]{40}$/', $sha)) throw new RuntimeException('invalid_release_sha');
        $api('/actions/workflows/full-ci.yml/dispatches', ['ref' => 'main', 'inputs' => ['sha' => $sha]]);
        echo json_encode(['state' => 'awaiting_browser', 'releaseSha' => $sha]) . PHP_EOL;
        return;
    }
    $id = $argv[2] ?? '';
    if ($mode !== 'record' || !preg_match('/^[1-9][0-9]*$/', $id)) throw new RuntimeException('invalid_run_id');
    $runtime = json_decode(releaseEvidenceCommand(['docker', 'compose', 'exec', '-T', 'app', 'node', 'scripts/release-smoke.js', 'identity']), true);
    $sha = $runtime['releaseSha'] ?? '';
    if ($repositoryId < 1 || !preg_match('/^[0-9a-f]{40}$/', $sha) || ($runtime['environment'] ?? '') !== 'production') {
        throw new RuntimeException('unknown_production_identity');
    }
    // Full CI dispatches the recorder before its post-job cleanup finishes.
    // Only a completed run can supply evidence; never trust an in-progress success claim.
    $deadline = time() + 60;
    do {
        $run = $api('/actions/runs/' . $id);
        if (($run['status'] ?? '') === 'completed') break;
        if (time() >= $deadline) throw new RuntimeException('full_ci_completion_timeout');
        sleep(2);
    } while (true);
    $attempt = (int) ($run['run_attempt'] ?? 0);
    if ($attempt < 1) throw new RuntimeException('invalid_run_attempt');
    $jobs = ($run['conclusion'] ?? '') === 'success' ? releaseEvidenceRunJobs((int) $id, $api) : [];
    $evidence = verifyReleaseEvidence($run, $jobs, $sha, $source['repository'], time(), $source['repositoryId']);
    $runs = $api('/actions/workflows/full-ci.yml/runs?per_page=20');
    $found = false;
    foreach ($runs['workflow_runs'] ?? [] as $candidate) {
        if (($candidate['repository']['id'] ?? null) === $source['repositoryId'] &&
            ($candidate['display_title'] ?? '') === 'Full CI ' . $sha) {
            $found = true;
            if ((string) $candidate['id'] !== $id) throw new RuntimeException('superseded_full_ci');
            break;
        }
    }
    if (!$found) throw new RuntimeException('missing_latest_run_evidence');
    if ($source !== releaseEvidenceSource()) throw new RuntimeException('unknown_production_identity');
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
