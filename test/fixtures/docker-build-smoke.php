<?php
declare(strict_types=1);
/** D4 host worker smoke limited to disposable /tmp/quangit-d4-acceptance-* source. */
$root = (string) getenv('D4_SANDBOX_ROOT');
if (!preg_match('#^/tmp/quangit-d4-acceptance-[a-z0-9-]+$#', $root) || !is_dir($root . '/source'))
    throw new RuntimeException('isolated_context_required');
define('APP_DIR', '/www/wwwroot/quangit.pro');
define('STATE_DIR', $root . '/state');
define('RUNTIME_DIR', $root . '/runtime');
define('D4_STATE_DIR', $root . '/state/docker-build');
define('D4_TEST_ROOT', $root);
define('D4_DEPLOY_LOCK', $root . '/test-deploy.lock');
function readJson(string $file): ?array {
    $v = is_file($file) ? json_decode((string) file_get_contents($file), true) : null;
    return is_array($v) ? $v : null;
}
function writeJson(string $file, array $value): void {
    file_put_contents($file, json_encode($value, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR));
    chmod($file, 0600);
}
function git(array $args): string {
    return (string) getenv('D4_RELEASE');
}
require __DIR__ . '/../../scripts/docker-build-agent.php';
$mode = (string) ($argv[1] ?? '');
$id = (string) ($argv[2] ?? str_repeat('a', 24));
if ($mode === 'preview') $result = d4Preview('d4-sandbox', 'worker', $argv[2] ?? 'build');
elseif ($mode === 'approval') $result = d4Approval('d4-sandbox', 'worker', $argv[2] ?? 'build', git(['rev-parse', 'HEAD']), $argv[3] ?? 'grant');
elseif ($mode === 'policy') $result = d4Policy('d4-sandbox', 'worker', $argv[2] ?? 'build');
elseif ($mode === 'seed') {
    $preview = d4Preview('d4-sandbox', 'worker', $argv[3] ?? 'build');
    $result = $preview + ['jobId' => $id, 'status' => 'queued',
        'code' => 'accepted', 'releaseSha' => git(['rev-parse','HEAD']),
        'updatedEpoch' => time(), 'startedAt' => gmdate('c')];
    d4Write($id, $result);
} elseif ($mode === 'start') {
    $preview = d4Preview('d4-sandbox', 'worker', $argv[3] ?? 'build');
    $result = d4Start($id, git(['rev-parse', 'HEAD']), 'd4-sandbox', 'worker', $preview['mode'],
        $preview['sourceSha'], $preview['beforeImage'], $preview['beforeContainer']);
}
elseif ($mode === 'worker') { d4Worker($id); $result = d4Status($id); }
elseif ($mode === 'status') $result = d4Status($id);
else throw new RuntimeException('invalid_smoke_action');
echo json_encode($result, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR) . "\n";
