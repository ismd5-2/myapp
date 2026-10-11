<?php
declare(strict_types=1);
// Isolated host runner acceptance. Stub Docker; never restarts production.
const STATE_DIR = '/tmp/admin-ai-host-fixture';
@mkdir(STATE_DIR, 0700, true);
$calls = [];
$fail = false;
function readJson(string $file): ?array { return is_file($file) ? json_decode(file_get_contents($file), true) : null; }
function writeJson(string $file, array $data): void { file_put_contents($file, json_encode($data), LOCK_EX); }
function git(array $args): string { return str_repeat('b', 40); }
function command(array $parts): string {
    global $calls, $fail;
    $calls[] = $parts;
    if (in_array('restart', $parts, true)) {
        if ($fail) throw new RuntimeException('timeout private data');
        return 'target';
    }
    if (in_array('{{.Id}}', $parts, true)) return str_repeat('1', 64);
    if (in_array('{{.Config.Image}}', $parts, true)) return 'quangit-kokoro-vi-api:fixture';
    return json_encode(['Running' => true, 'Status' => 'running', 'Health' => ['Status' => 'starting']]);
}
function check(bool $condition): void { if (!$condition) throw new RuntimeException('assertion_failed'); }
require __DIR__ . '/admin-assistant-actions.php';
$id = str_repeat('a', 24); $sha = str_repeat('b', 40);
$first = adminAssistantRestartTts($id, $sha, str_repeat('1', 12));
check($first['status'] === 'succeeded' && $first['health'] === 'starting');
$second = adminAssistantRestartTts($id, $sha, str_repeat('1', 12));
$restarts = array_filter($calls, static fn($call) => in_array('restart', $call, true));
check(count($restarts) === 1 && $second === $first);
$fail = true;
$failed = adminAssistantRestartTts(str_repeat('c', 24), $sha, str_repeat('1', 12));
check($failed['status'] === 'unknown');
adminAssistantRestartTts(str_repeat('c', 24), $sha, str_repeat('1', 12));
$restarts = array_filter($calls, static fn($call) => in_array('restart', $call, true));
check(count($restarts) === 2);
writeJson(STATE_DIR . '/assistant-actions/' . str_repeat('d', 24) . '.json', ['status' => 'running']);
check(adminAssistantRestartTts(str_repeat('d', 24), $sha, str_repeat('1', 12))['status'] === 'unknown');
check(adminAssistantRestartTts(str_repeat('e', 24), str_repeat('f', 40), str_repeat('1', 12))['code'] === 'release_changed');
try { adminAssistantRestartTts('../receipt', $sha, str_repeat('1', 12)); throw new RuntimeException('invalid accepted'); }
catch (RuntimeException $e) { check($e->getMessage() === 'invalid_assistant_action'); }
check(adminAssistantRestartTts(str_repeat('f', 24), $sha, str_repeat('2', 12))['code'] === 'target_changed');
foreach (glob(STATE_DIR . '/assistant-actions/*') as $file) unlink($file);
rmdir(STATE_DIR . '/assistant-actions'); rmdir(STATE_DIR);
echo "PASS: fixed host target, receipt replay, timeout unknown, interrupted receipt and release mismatch\n";
