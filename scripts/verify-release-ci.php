<?php
declare(strict_types=1);
// The approved public AWS workflow stages the exact-main verifier in a private
// bundle before changing the installed helper. Use its existing host library.
$releaseCiEvidence = __DIR__ . '/verify-release-evidence.php';
require_once (getenv('QUANGIT_CI_PUBLIC_SOURCE') === 'true' && !is_file($releaseCiEvidence)
    ? '/www/server/app-update/verify-release-evidence.php'
    : $releaseCiEvidence);
unset($releaseCiEvidence);
/** Exact-commit host CI gate. GitHub App credentials remain on the host. */
function releaseCiUsesGithubApp(): bool
{
    $vault = '/www/server/app-update/production-vault';
    foreach (['github-app.json', 'github-app.pem'] as $name) {
        $file = $vault . '/' . $name;
        if (file_exists($file) || is_link($file)) return true;
    }
    return false;
}

function releaseCiApprovedPublicRepository(array $info): bool
{
    return ($info['id'] ?? null) === PRODUCTION_REPOSITORY_ID &&
        ($info['full_name'] ?? null) === 'ismd5-2/myapp' &&
        ($info['private'] ?? null) === false &&
        ($info['visibility'] ?? null) === 'public' &&
        ($info['default_branch'] ?? null) === 'main' &&
        ($info['fork'] ?? null) === false &&
        ($info['archived'] ?? null) === false &&
        ($info['owner']['id'] ?? null) === 362780920 &&
        ($info['owner']['login'] ?? null) === 'ismd5-2' &&
        ($info['owner']['type'] ?? null) === 'User';
}

function releaseCiVerifiedPublicRun(array $run, array $jobs, string $sha, string $id, string $attempt): bool
{
    if ((string) ($run['id'] ?? '') !== $id || (string) ($run['run_attempt'] ?? '') !== $attempt ||
        ($run['repository']['id'] ?? null) !== PRODUCTION_REPOSITORY_ID ||
        ($run['repository']['full_name'] ?? null) !== 'ismd5-2/myapp' ||
        ($run['path'] ?? '') !== '.github/workflows/deploy.yml' ||
        ($run['event'] ?? '') !== 'workflow_dispatch' || ($run['head_branch'] ?? '') !== 'main' ||
        ($run['head_sha'] ?? '') !== $sha || ($run['status'] ?? '') !== 'in_progress') {
        return false;
    }
    $gates = array_values(array_filter($jobs, static fn(array $job): bool =>
        ($job['name'] ?? '') === 'Verify main CI, VPS3 and production release scope'));
    if (count($gates) !== 1) return false;
    $gate = $gates[0];
    if ((string) ($gate['run_id'] ?? '') !== $id || (string) ($gate['run_attempt'] ?? '') !== $attempt ||
        ($gate['status'] ?? '') !== 'completed' || ($gate['conclusion'] ?? '') !== 'success') {
        return false;
    }
    return count(array_filter($gate['steps'] ?? [], static fn(array $step): bool =>
        ($step['name'] ?? '') === 'Verify exact commit and tested PR evidence' &&
        ($step['conclusion'] ?? '') === 'success')) === 1;
}

function releaseCiStatus(string $sha): array
{
    if (!preg_match('/^[0-9a-f]{40}$/iD', $sha)) {
        return ['verified' => false, 'reason' => 'invalid_target'];
    }
    $sha = strtolower($sha);
    $publicSource = getenv('QUANGIT_CI_PUBLIC_SOURCE') === 'true';
    $runId = (string) getenv('QUANGIT_PRODUCTION_RUN_ID');
    $attempt = (string) getenv('QUANGIT_PRODUCTION_RUN_ATTEMPT');
    if ($publicSource && (PHP_SAPI !== 'cli' || getenv('QUANGIT_DEPLOY_WORKFLOW') !== '1' ||
        getenv('UPDATE_GITHUB_REPOSITORY') !== 'ismd5-2/myapp' ||
        getenv('QUANGIT_CI_VERIFIED_SHA') !== $sha ||
        !preg_match('/^[1-9][0-9]{0,15}$/D', $runId) || !preg_match('/^[1-9][0-9]{0,3}$/D', $attempt) ||
        explode('.', gethostname() ?: '', 2)[0] !== 'ip-172-31-31-107')) {
        return ['verified' => false, 'reason' => 'public_source_context_rejected'];
    }
    $repository = $publicSource ? 'ismd5-2/myapp' : releaseEvidenceRepository(true);
    $app = releaseCiUsesGithubApp();
    if ($app || $publicSource) {
        $provision = '/www/server/app-update/production-provision.php';
        if (!is_file($provision) || is_link($provision) || fileowner($provision) !== 0 ||
            (fileperms($provision) & 0022)) {
            return ['verified' => false, 'reason' => 'github_ci_unavailable'];
        }
        require_once $provision;
    }
    if (!$app) {
        $tokenFile = getenv('UPDATE_GITHUB_TOKEN_FILE') ?: '/www/server/app-update/github-token';
        $token = is_file($tokenFile) ? trim((string) file_get_contents($tokenFile)) : '';
        if ($token === '' || preg_match('/[^\x21-\x7e]/', $token)) {
            return ['verified' => false, 'reason' => 'github_ci_token_missing'];
        }
    }
    if (!preg_match('~^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$~D', $repository)) {
        return ['verified' => false, 'reason' => 'invalid_repository'];
    }
    $repoPath = '/repos/' . $repository;
    $runPath = $repoPath . '/actions/workflows/ci.yml/runs?head_sha=' . $sha . '&per_page=100';
    if ($app || $publicSource) {
        try {
            if ($app) $token = productionInstallationToken(['actions' => 'read']);
            $identity = productionAppRequest('verify_repository', $token, 'GET', $repoPath);
            if ($publicSource) {
                if (!releaseCiApprovedPublicRepository($identity)) {
                    return ['verified' => false, 'reason' => 'public_source_repository_rejected'];
                }
                $main = productionAppRequest('check_deploy_sha', $token, 'GET', $repoPath . '/branches/main');
                if (($main['commit']['sha'] ?? '') !== $sha) {
                    return ['verified' => false, 'reason' => 'main_sha_changed'];
                }
                $attemptPath = $repoPath . '/actions/runs/' . $runId . '/attempts/' . $attempt;
                $run = productionAppRequest('verify_deploy_run', $token, 'GET', $attemptPath);
                $jobs = productionAppRequest('verify_deploy_gate', $token, 'GET', $attemptPath . '/jobs?per_page=100');
                if (!releaseCiVerifiedPublicRun($run, $jobs['jobs'] ?? [], $sha, $runId, $attempt)) {
                    return ['verified' => false, 'reason' => 'public_source_run_unverified'];
                }
            } else {
                productionRequireRepository($identity, $repository);
            }
            $data = productionAppRequest('read_ci', $token, 'GET', $runPath);
        } catch (RuntimeException|TypeError) {
            return ['verified' => false, 'reason' => 'github_ci_unavailable'];
        }
    } else {
        $context = stream_context_create(['http' => [
            'method' => 'GET', 'timeout' => 10, 'ignore_errors' => true, 'follow_location' => 0,
            'header' => "Accept: application/vnd.github+json\r\nUser-Agent: QuangIT-Release\r\nAuthorization: Bearer " . $token . "\r\n"
        ], 'ssl' => ['verify_peer' => true, 'verify_peer_name' => true]]);
        $response = @file_get_contents('https://api.github.com' . $runPath, false, $context);
        $data = $response !== false && preg_match('~^HTTP/\S+ 2[0-9]{2}~', $http_response_header[0] ?? '')
            ? json_decode($response, true) : null;
    }
    if (!is_array($data['workflow_runs'] ?? null)) {
        return ['verified' => false, 'reason' => 'github_ci_unavailable'];
    }
    $runs = array_values(array_filter($data['workflow_runs'], static fn($run): bool =>
        is_array($run) && ($run['head_sha'] ?? '') === $sha && ($run['head_branch'] ?? '') === 'main' &&
        ($run['event'] ?? '') !== 'pull_request' && ($run['conclusion'] ?? '') !== 'cancelled'));
    usort($runs, static fn(array $a, array $b): int => ($b['id'] ?? 0) <=> ($a['id'] ?? 0));
    $run = $runs[0] ?? null;
    $verified = ($run['status'] ?? '') === 'completed' && ($run['conclusion'] ?? '') === 'success';
    return ['verified' => $verified, 'reason' => $verified ? 'passed' : 'ci_not_passed', 'sha' => $sha, 'url' => $run['html_url'] ?? null];
}
if (isset($_SERVER['SCRIPT_FILENAME']) && realpath($_SERVER['SCRIPT_FILENAME']) === __FILE__) {
    $result = releaseCiStatus($argv[1] ?? '');
    echo json_encode($result, JSON_UNESCAPED_SLASHES) . PHP_EOL;
    exit($result['verified'] ? 0 : 1);
}
