<?php
/** Safe D4 log-cap regression, runs PHP only, no Docker commands. */
declare(strict_types=1);
define('APP_DIR', '/tmp/never-production');
define('STATE_DIR', sys_get_temp_dir());
define('RUNTIME_DIR', sys_get_temp_dir());
function readJson(string $path): ?array { return null; }
function git(array $args): string { return ''; }
require __DIR__ . '/../../scripts/docker-build-agent.php';
$dir = sys_get_temp_dir() . '/d4-test-log-' . getmypid();
if (!mkdir($dir, 0700)) throw new RuntimeException('test_tmp_unavailable');
$file = $dir . '/result.log';
try {
    d4Logged(['timeout', '8', PHP_BINARY, '-r',
        'echo str_repeat("HELLO\\n", 100000); fwrite(STDERR, "D4 STDERR END\\n");'],
        ['projectDir' => $dir], $file, 8);
    $value = (string) file_get_contents($file);
    echo json_encode(['bytes' => strlen($value), 'truncated' => strpos($value, '[D4 LOG TRUNCATED') !== false,
        'stderr' => strpos($value, 'D4 STDERR END') !== false], JSON_THROW_ON_ERROR);
} finally {
    @unlink($file); @rmdir($dir);
}
