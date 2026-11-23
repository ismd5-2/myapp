<?php
declare(strict_types=1);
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

function releaseCiStatus(string $sha): array
{
    if (!preg_match('/^[0-9a-f]{40}$/iD', $sha)) {
        return ['verified' => false, 'reason' => 'invalid_target'];
    }
    $sha = strtolower($sha);
    $app = releaseCiUsesGithubApp();
    if ($app) {
        $provision = '/www/server/app-update/production-provision.php';
        if (!is_file($provision) || is_link($provision) || fileowner($provision) !== 0 ||
            (fileperms($provision) & 0022)) {
            return ['verified' => false, 'reason' => 'github_ci_unavailable'];
        }
        require_once $provision;
        $repository = releaseEvidenceRepository(true);
    } else {
        $tokenFile = getenv('UPDATE_GITHUB_TOKEN_FILE') ?: '/www/server/app-update/github-token';
        $token = is_file($tokenFile) ? trim((string) file_get_contents($tokenFile)) : '';
        if ($token === '' || preg_match('/[^\x21-\x7e]/', $token)) {
            return ['verified' => false, 'reason' => 'github_ci_token_missing'];
        }
        $repository = getenv('UPDATE_GITHUB_REPOSITORY') ?: 'issha4/myapp';
        if (in_array($repository, ['isrsa/myapp', 'ismd5/myapp', 'isbase64/myapp',
            'issha-1/myapp', 'issha2/myapp', 'issha3/myapp'], true)) $repository = 'issha4/myapp';
    }
    if (!preg_match('~^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$~D', $repository)) {
        return ['verified' => false, 'reason' => 'invalid_repository'];
    }
    $repoPath = '/repos/' . $repository;
    $runPath = $repoPath . '/actions/workflows/ci.yml/runs?head_sha=' . $sha . '&per_page=100';
    if ($app) {
        try {
            $token = productionInstallationToken(['actions' => 'read']);
            productionRequireRepository(productionAppRequest('verify_repository', $token, 'GET', $repoPath), $repository);
            $data = productionAppRequest('read_ci', $token, 'GET', $runPath);
        } catch (RuntimeException) {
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
