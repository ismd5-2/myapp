<?php
declare(strict_types=1);
require_once __DIR__ . '/code-editor-publish.php';
function editorToolsId(string $id): string {
    if (!preg_match('/^[a-f0-9]{24}$/D', $id)) throw new RuntimeException('invalid_editor_id');
    return 'editor-tools-' . $id;
}
function editorToolsFiles(array $data): array {
    $files = $data['files'] ?? null;
    if (!is_array($files) || !$files || !array_is_list($files)) throw new RuntimeException('invalid_input');
    $unlimited = ($data['unlimited'] ?? false) === true;
    if (!$unlimited && count($files) > 1000) throw new RuntimeException('tools_snapshot_limit');
    $total = 0; $seen = [];
    foreach ($files as $file) {
        $rel = $file['path'] ?? '';
        if (!is_string($rel) || !editorPath($rel) || isset($seen[$rel])) throw new RuntimeException('publish_path');
        $seen[$rel] = true;
        $encoded = $file['base64'] ?? null;
        $bytes = is_string($encoded) ? base64_decode($encoded, true) : false;
        if ($bytes === false || str_contains($bytes, "\0") || !preg_match('//u', $bytes))
            throw new RuntimeException('invalid_input');
        $total += strlen($bytes);
        if (!$unlimited && (strlen($bytes) > 2097152 || $total > 12582912))
            throw new RuntimeException('tools_snapshot_limit');
    }
    return $files;
}
function editorTools(string $id, string $action, string $input): array {
    $name = editorToolsId($id);
    if (!in_array($action, ['start', 'state', 'input', 'resize', 'interrupt', 'debug', 'file', 'stop'], true))
        throw new RuntimeException('invalid_action');
    if ($action === 'stop' || $action === 'state') {
        $exists = trim(editorCommand(['docker', 'ps', '-aq', '--filter', 'name=^/' . $name . '$'], APP_DIR)) !== '';
        if (!$exists) return ['ok' => true, 'status' => 'stopped'];
    }
    if ($action === 'stop') {
        editorCommand(['docker', 'rm', '-f', $name], APP_DIR);
        return ['ok' => true, 'status' => 'stopped'];
    }
    if ($action === 'start') {
        $data = json_decode($input, true, 512, JSON_THROW_ON_ERROR);
        if (!preg_match('/^[a-f0-9]{40}$/D', $data['baseSha'] ?? '') ||
            editorGit(['rev-parse', 'HEAD']) !== $data['baseSha']) throw new RuntimeException('publish_stale');
        $files = editorToolsFiles($data);
        unset($data, $input);
        $lock = fopen(editorDir() . '/tools.lock', 'c');
        flock($lock, LOCK_EX);
        $dir = editorDir() . '/tools-' . $id;
        try {
            // Start is idempotent: never reuse an existing runtime with another snapshot.
            if (is_dir($dir)) throw new RuntimeException('publish_busy');
            $running = trim(editorCommand(['docker', 'ps', '-q', '--filter', 'label=ismd5.editor.tools=1'], APP_DIR));
            if ($running !== '' && count(explode("\n", $running)) >= 2) throw new RuntimeException('publish_busy');
            mkdir($dir, 0755);
            foreach ($files as $file) {
                $target = $dir . '/' . $file['path'];
                if (!is_dir(dirname($target))) mkdir(dirname($target), 0755, true);
                $bytes = base64_decode($file['base64'], true);
                if (file_put_contents($target, $bytes) !== strlen($bytes) || !chmod($target, 0644))
                    throw new RuntimeException('tools_start_failed');
            }
            $app = editorCommand(['docker', 'compose', 'ps', '-q', 'app'], APP_DIR);
            $image = editorCommand(['docker', 'inspect', '--format', '{{.Image}}', $app], APP_DIR);
            if (!preg_match('/^sha256:[a-f0-9]{64}$/D', $image)) throw new RuntimeException('publish_command');
            editorCommand(['docker', 'run', '-d', '--rm', '--init', '--name', $name,
                '--label', 'ismd5.editor.tools=1', '--network=none', '--read-only', '--user=1000:1000',
                '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=64',
                '--memory=384m', '--cpus=0.5', '--log-driver=none',
                '--tmpfs', '/workspace:rw,exec,nosuid,nodev,size=128m,uid=1000,gid=1000',
                '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=32m,uid=1000,gid=1000',
                '-v', $dir . ':/seed:ro', '-e', 'EDITOR_TOOLS_SEED=/seed',
                '--entrypoint', 'node', $image, '/app/scripts/code-editor-runtime.cjs', 'server'], APP_DIR, 15);
            $ready = false;
            $deadline = microtime(true) + 60;
            while (microtime(true) < $deadline) {
                try {
                    $state = editorTools($id, 'state', '{}');
                    if (($state['status'] ?? '') === 'stopped') break;
                    $ready = ($state['ok'] ?? false) === true && isset($state['sequence']);
                } catch (Throwable $e) {}
                if ($ready) break;
                usleep(100000);
            }
            if (!$ready) {
                try { editorCommand(['docker', 'rm', '-f', $name], APP_DIR); } catch (Throwable $e) {}
                throw new RuntimeException('tools_start_failed');
            }

        } finally {
            // Docker retains the mounted files until container removal; remove host paths immediately.
            if (is_dir($dir)) {
                $items = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
                foreach ($items as $item) $item->isDir() ? rmdir($item->getPathname()) : unlink($item->getPathname());
                rmdir($dir);
            }
            flock($lock, LOCK_UN); fclose($lock);
        }
        // The agent acknowledged its private copy before host staging files were removed.
        return ['ok' => true, 'status' => 'running'];
    }
    if (strlen($input) > 20000) throw new RuntimeException('publish_limit');
    $data = json_decode($input ?: '{}', true, 512, JSON_THROW_ON_ERROR);
    $data['action'] = $action;
    $command = ['docker', 'exec', '-i', $name, 'node', '/app/scripts/code-editor-runtime.cjs', 'client'];
    // Use a private stdin file rather than shell text for arbitrary terminal/expression input.
    $temp = tempnam(editorDir(), 'tool-input-'); chmod($temp, 0600);
    file_put_contents($temp, json_encode($data));
    try {
        $shell = implode(' ', array_map('escapeshellarg', $command)) . ' < ' . escapeshellarg($temp);
        $raw = editorCommand(['sh', '-c', $shell], APP_DIR, 12, null, $action === 'file' && ($data['unlimited'] ?? false) === true ? 0 : 2097152);
        $result = json_decode($raw, true);
        if (!is_array($result)) throw new RuntimeException('publish_command');
        return $result;
    } finally { unlink($temp); }
}
function editorGitHistory(string $sha): array {
    if (!preg_match('/^[a-f0-9]{40}$/D', $sha)) throw new RuntimeException('publish_path');
    $raw = editorGit(['log', '-20', '--format=%H%x09%aI%x09%s', $sha, '--']);
    return ['commits' => array_map(function ($line) {
        $parts = explode("\t", $line, 3);
        return ['sha' => $parts[0], 'date' => $parts[1] ?? '', 'subject' => $parts[2] ?? ''];
    }, array_filter(explode("\n", $raw)))];
}

function editorGitBlame(string $sha, string $path, int $start): array {
    if (!preg_match('/^[a-f0-9]{40}$/D', $sha) || !editorPath($path) || $start < 1 || $start > 999999999 ||
        !in_array($sha, editorSourceHead(), true)) throw new RuntimeException('publish_stale');
    $raw = editorGit(['--literal-pathspecs', 'blame', '--line-porcelain', '-L', $start . ',+101', $sha, '--', $path]);
    $rows = [];
    $record = null;
    foreach (explode("\n", $raw) as $line) {
        if (preg_match('/^([a-f0-9]{40}) [0-9]+ ([0-9]+)(?: [0-9]+)?$/D', $line, $m)) {
            $record = ['sha' => $m[1], 'number' => (int) $m[2]];
        } elseif ($record !== null && str_starts_with($line, 'author ')) {
            $record['author'] = substr($line, 7, 160);
        } elseif ($record !== null && preg_match('/^author-time ([0-9]+)$/D', $line, $m)) {
            $record['date'] = gmdate('c', (int) $m[1]);
        } elseif ($record !== null && str_starts_with($line, "filename ")) {
            if ($record['number'] !== $start + count($rows)) throw new RuntimeException('publish_stale');
            $rows[] = $record;
            $record = null;
        }
    }
    return ['sha' => $sha, 'path' => $path, 'lines' => array_slice($rows, 0, 100),
        'next' => count($rows) > 100 ? $start + 100 : null];
}
