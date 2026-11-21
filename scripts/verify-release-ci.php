<?php
declare(strict_types=1);
/** Exact-commit release gate for host CLI/updater. Token values never enter command arguments or output. */
function releaseCiStatus(string $sha): array
{
    if (!preg_match('/^[0-9a-f]{40}$/i', $sha)) {
        return ['verified' => false, 'reason' => 'invalid_target'];
    }
    $tokenFile = getenv('UPDATE_GITHUB_TOKEN_FILE') ?: '/www/server/app-update/github-token';
    $token = is_file($tokenFile) ? trim((string) file_get_contents($tokenFile)) : '';
    if ($token === '' || preg_match('/[\r\n]/', $token)) {
        return ['verified' => false, 'reason' => 'github_ci_token_missing'];
    }
    $repository = getenv('UPDATE_GITHUB_REPOSITORY') ?: 'issha4/myapp';
    $repository = in_array($repository, ['isrsa/myapp', 'ismd5/myapp', 'isbase64/myapp', 'issha-1/myapp', 'issha2/myapp', 'issha3/myapp'], true) ? 'issha4/myapp' : $repository;
    if (!preg_match('~^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$~', $repository)) {
        return ['verified' => false, 'reason' => 'invalid_repository'];
    }
    $url = 'https://api.github.com/repos/' . $repository . '/actions/workflows/ci.yml/runs?head_sha=' . $sha . '&per_page=100';
    $context = stream_context_create(['http' => [
        'method' => 'GET', 'timeout' => 10, 'ignore_errors' => true,
        'header' => "Accept: application/vnd.github+json\r\nUser-Agent: QuangIT-Release\r\nAuthorization: Bearer " . $token . "\r\n"
    ], 'ssl' => ['verify_peer' => true, 'verify_peer_name' => true]]);
    $response = @file_get_contents($url, false, $context);
    $data = $response === false ? null : json_decode($response, true);
    if (!is_array($data) || !isset($data['workflow_runs'])) {
        return ['verified' => false, 'reason' => 'github_ci_unavailable'];
    }
    $runs = array_values(array_filter($data['workflow_runs'], static fn(array $run): bool => ($run['head_sha'] ?? '') === $sha));
    usort($runs, static fn(array $a, array $b): int => ($b['id'] ?? 0) <=> ($a['id'] ?? 0));
    $run = $runs[0] ?? null;
    $verified = $run && ($run['status'] ?? '') === 'completed' && ($run['conclusion'] ?? '') === 'success';
    return ['verified' => (bool) $verified, 'reason' => $verified ? 'passed' : 'ci_not_passed', 'sha' => $sha, 'url' => $run['html_url'] ?? null];
}
if (isset($_SERVER['SCRIPT_FILENAME']) && realpath($_SERVER['SCRIPT_FILENAME']) === __FILE__) {
    $result = releaseCiStatus($argv[1] ?? '');
    echo json_encode($result, JSON_UNESCAPED_SLASHES) . PHP_EOL;
    exit($result['verified'] ? 0 : 1);
}
