<?php
/** No Docker process runs: mutable state is an isolated file supplied by the unit runner. */
declare(strict_types=1);
const STATE_DIR = '/tmp/d3-unused';
$fixture = (string) getenv('D3_FIXTURE_DIR');
if (!$fixture || !is_dir($fixture)) throw new RuntimeException('fixture_dir_required');
define('DOCKER_DEPLOY_LOCK', $fixture . '/deploy.lock');
define('DOCKER_OPERATION_DIR', $fixture);
function readJson(string $file): ?array {
    $value = is_file($file) ? json_decode((string) file_get_contents($file), true) : null;
    return is_array($value) ? $value : null;
}
function writeJson(string $file, array $value): void {
    file_put_contents($file, json_encode($value), LOCK_EX);
}
function git(array $args): string { return str_repeat('c', 40); }
function command(array $args): string {
    $dir = (string) getenv('D3_FIXTURE_DIR');
    $id = str_repeat('a', 64);
    if (($args[3] ?? '') === 'inspect') {
        return $id . '|/d3-worker|d3-sandbox|worker|' . trim((string) file_get_contents($dir . '/state'));
    }
    if (in_array(($args[3] ?? ''), ['start', 'stop', 'restart'], true) && end($args) === $id) {
        $count = (int) file_get_contents($dir . '/counter');
        file_put_contents($dir . '/counter', (string) ($count + 1));
        file_put_contents($dir . '/state', $args[3] === 'stop' ? 'exited' : 'running');
        return $id;
    }
    throw new RuntimeException('unexpected_fixture_command');
}
require __DIR__ . '/../../scripts/docker-operation.php';
$id = str_repeat('a', 64);
$action = $argv[1] ?? 'preview';
if ($action === 'preview') $result = dockerOpPreview($id, $argv[2] ?? 'start');
elseif ($action === 'receipt') $result = dockerOpReceipt($argv[2] ?? str_repeat('b', 24));
elseif ($action === 'execute') $result = dockerOpExecute($argv[2] ?? str_repeat('b', 24), str_repeat('c', 40), $id, $argv[3] ?? 'start');
else throw new RuntimeException('invalid_fixture_action');
echo json_encode($result, JSON_THROW_ON_ERROR);
