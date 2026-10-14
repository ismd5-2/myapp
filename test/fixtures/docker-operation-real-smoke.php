<?php
declare(strict_types=1);
/** Manual real-Docker D3 acceptance: only an isolated, explicitly named test container. */
$dir = (string) getenv('D3_TEST_DIR');
$testId = (string) getenv('D3_TEST_ID');
$sha = (string) getenv('D3_TEST_SHA');
if (!preg_match('/^[a-f0-9]{64}$/', $testId) || !preg_match('/^[a-f0-9]{40}$/', $sha)
    || !is_dir($dir) || strpos($dir, '/tmp/quangit-d3-acceptance-') !== 0) {
    throw new RuntimeException('isolated_test_context_required');
}
define('STATE_DIR', $dir);
define('DOCKER_OPERATION_DIR', $dir . '/operations');
define('DOCKER_DEPLOY_LOCK', $dir . '/test-deploy.lock');
function command(array $args): string {
    $id = (string) getenv('D3_TEST_ID');
    $allowed = count($args) >= 6 && ($args[3] ?? '') === 'inspect' && end($args) === $id;
    $allowed = $allowed || (count($args) >= 5 && in_array(($args[3] ?? ''), ['start', 'stop', 'restart'], true)
        && end($args) === $id);
    if (!$allowed || ($args[2] ?? '') !== 'docker') throw new RuntimeException('fixture_denied_command');
    $cmd = implode(' ', array_map('escapeshellarg', $args)) . ' 2>&1';
    $lines = []; $exitCode = 0;
    exec($cmd, $lines, $exitCode);
    if ($exitCode !== 0) throw new RuntimeException('docker_test_command_failed');
    return trim(implode("\n", $lines));
}
function git(array $args): string { return (string) getenv('D3_TEST_SHA'); }
function readJson(string $file): ?array {
    $decoded = is_file($file) ? json_decode((string) file_get_contents($file), true) : null;
    return is_array($decoded) ? $decoded : null;
}
function writeJson(string $file, array $value): void {
    $ok = file_put_contents($file, json_encode($value, JSON_THROW_ON_ERROR), LOCK_EX);
    if ($ok === false) throw new RuntimeException('test_storage_failed');
    chmod($file, 0600);
}
require __DIR__ . '/../../scripts/docker-operation.php';
$command = $argv[1] ?? '';
if ($command === 'preview') $result = dockerOpPreview($testId, $argv[2] ?? 'start');
elseif ($command === 'execute') $result = dockerOpExecute($argv[2], $sha, $testId, $argv[3] ?? 'start');
elseif ($command === 'receipt') $result = dockerOpReceipt($argv[2]);
else throw new RuntimeException('test_command_denied');
echo json_encode($result, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR) . "\n";
