<?php
declare(strict_types=1);
/** Fixed host publisher. Candidate source only executes inside an unprivileged, offline Docker sandbox. */
require_once __DIR__ . '/verify-release-evidence.php';
function editorDir(): string {
    $dir = STATE_DIR . '/code-editor';
    if (!is_dir($dir)) mkdir($dir, 0700, true);
    return $dir;
}
function editorWrite(string $file, array $data): void {
    $tmp = $file . '.' . bin2hex(random_bytes(6));
    file_put_contents($tmp, json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX);
    chmod($tmp, 0600);
    rename($tmp, $file);
}
function editorStatus(string $id): array {
    if (!preg_match('/^[a-f0-9]{24}$/D', $id)) throw new RuntimeException('invalid_editor_id');
    $file = editorDir() . '/' . $id . '.json';
    $state = is_file($file) ? json_decode((string) file_get_contents($file), true) : null;
    if (!$state) return ['id' => $id, 'status' => 'unknown', 'code' => 'receipt_missing'];
    return $state;
}
function editorPath(string $name): bool {
    if (strlen($name) > 500 || preg_match('/[\\\\\x00-\x1f]/', $name)) return false;
    foreach (explode('/', $name) as $part)
        if ($part === '' || $part[0] === '.' || in_array($part, ['node_modules', 'uploads', 'runtime'], true) || strlen($part) > 180) return false;
    // Match the draft source-copy scope. Deployment machinery is managed outside this editor.
    return (bool) preg_match('~^(?:(?:routers|services|middleware|models|views|locales|public/js|public/css)/.+\.(?:js|mjs|cjs|ts|json|ejs|php|css|scss|html|md|txt|svg)|[^/]+\.(?:js|mjs|cjs|ts|json|ejs|php|css|html|md|txt))$~D', $name);
}
function editorFiles(array $input): array {
    $files = $input['files'] ?? null;
    $unlimited = ($input['unlimited'] ?? false) === true;
    if (!is_array($files) || count($files) < 1 || (!$unlimited && count($files) > 100)) throw new RuntimeException('publish_limit');
    $seen = []; $total = 0;
    foreach ($files as $file) {
        $name = $file['path'] ?? '';
        if (!array_key_exists('beforeHash', $file) || !is_string($name) || !editorPath($name) || isset($seen[$name]) ||
            (!is_null($file['beforeHash'] ?? null) && !preg_match('/^[a-f0-9]{64}$/D', $file['beforeHash'])))
            throw new RuntimeException('publish_path');
        $seen[$name] = true;
        if (!array_key_exists('base64', $file)) throw new RuntimeException('publish_path');
        if ($file['base64'] === null) {
            if (empty($file['beforeHash'])) throw new RuntimeException('publish_path');
            continue;
        }
        if (!is_string($file['base64'])) throw new RuntimeException('publish_path');
        $bytes = base64_decode($file['base64'], true);
        if ($bytes === false || base64_encode($bytes) !== $file['base64'] || (!$unlimited && strlen($bytes) > 2097152))
            throw new RuntimeException('publish_limit');
        $total += strlen($bytes);
        if (!$unlimited && $total > 12582912) throw new RuntimeException('publish_limit');
        if (preg_match('/-----BEGIN [^-]*PRIVATE KEY-----|\bsk-[a-zA-Z0-9_-]{12,}|\b(?:github_pat_|gh[pousr]_)[a-zA-Z0-9_]{20,}/', $bytes))
            throw new RuntimeException('publish_secret');
    }
    return $files;
}
function editorCommand(array $args, string $cwd, int $seconds = 60, ?string $receiptLog = null, int $maxOutput = 2097152): string {
    $process = proc_open(array_merge(['timeout', '--kill-after=5', (string) $seconds], $args),
        [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, $cwd);
    if (!is_resource($process)) throw new RuntimeException('publish_command');
    stream_set_blocking($pipes[1], false); stream_set_blocking($pipes[2], false);
    $value = ''; $exit = -1;
    do {
        foreach ([1, 2] as $i) {
            $chunk = stream_get_contents($pipes[$i]);
            if ($chunk !== false && $chunk !== '') $value = $maxOutput > 0 ? substr($value . $chunk, -$maxOutput) : $value . $chunk;
        }
        $status = proc_get_status($process);
        if (!$status['running']) { $exit = $status['exitcode']; break; }
        usleep(20000);
    } while (true);
    foreach ([1, 2] as $i) { $chunk = stream_get_contents($pipes[$i]); $value = $maxOutput > 0 ? substr($value . $chunk, -$maxOutput) : $value . $chunk; fclose($pipes[$i]); }
    $closed = proc_close($process);
    if ($exit < 0) $exit = $closed;
    if ($receiptLog !== null) { file_put_contents($receiptLog, substr($value, -262144)); chmod($receiptLog, 0600); }
    // Bounded candidate output stays host-private and never reaches API responses.
    if ($exit !== 0) throw new RuntimeException('publish_command');
    return trim($value);
}
function editorGit(array $args, string $cwd = APP_DIR): string {
    return editorCommand(array_merge(['git', '-c', 'core.hooksPath=/dev/null'], $args), $cwd);
}
function editorChecks(array $data, string $sha): array {
    if (($data['total_count'] ?? 0) !== count($data['workflow_runs'] ?? []) || count($data['workflow_runs'] ?? []) > 100)
        throw new RuntimeException('ci_incomplete');
    $latest = [];
    foreach ($data['workflow_runs'] ?? [] as $run) {
        if (($run['head_sha'] ?? '') !== $sha || ($run['event'] ?? '') !== 'pull_request') continue;
        $key = $run['path'] ?? '';
        if (!isset($latest[$key]) || $run['id'] > $latest[$key]['id']) $latest[$key] = $run;
    }
    if (!isset($latest['.github/workflows/ci.yml'])) return ['ready' => false];
    foreach ($latest as $run) {
        if (($run['status'] ?? '') !== 'completed') return ['ready' => false];
        if (($run['conclusion'] ?? '') !== 'success') throw new RuntimeException('ci_failed');
    }
    return ['ready' => true, 'run' => $latest['.github/workflows/ci.yml']];
}
function editorDeployment(array $data, string $sha): bool {
    if (($data['total_count'] ?? 0) !== count($data['workflow_runs'] ?? []))
        throw new RuntimeException('deploy_failed');
    $latest = null;
    foreach ($data['workflow_runs'] ?? [] as $run) {
        if (($run['head_sha'] ?? '') !== $sha || ($run['head_branch'] ?? '') !== 'main') continue;
        // A cancelled CI can emit a skipped deployment before its replacement completes.
        if (in_array($run['conclusion'] ?? '', ['skipped', 'cancelled'], true)) continue;
        if (!$latest || $run['id'] > $latest['id']) $latest = $run;
    }
    if (!$latest || ($latest['status'] ?? '') !== 'completed') return false;
    if (($latest['conclusion'] ?? '') !== 'success') throw new RuntimeException('deploy_failed');
    return true;
}
function editorReady(array $ready, array $health, string $sha): bool {
    return ($ready['ready'] ?? false) === true && ($health['status'] ?? '') === 'ok'
        && ($ready['release']['releaseSha'] ?? '') === $sha && ($health['release']['releaseSha'] ?? '') === $sha;
}
function editorStart(string $id, string $sha, string $input): array {
    if (!preg_match('/^[a-f0-9]{24}$/D', $id) || !preg_match('/^[a-f0-9]{40}$/D', $sha)) throw new RuntimeException('publish_path');
    $receipt = editorDir() . '/' . $id . '.json';
    if (is_file($receipt)) return editorStatus($id);
    $lock = fopen(editorDir() . '/submit.lock', 'c');
    if (!flock($lock, LOCK_EX)) throw new RuntimeException('publish_busy');
    try {
        if (is_file($receipt)) return editorStatus($id);
        $state = ['id' => $id, 'status' => 'queued', 'baseSha' => $sha, 'createdAt' => gmdate('c')];
        try {
            $decoded = json_decode($input, true, 512, JSON_THROW_ON_ERROR);
            if (($decoded['unlimited'] ?? false) !== true && strlen($input) > 20971520) throw new RuntimeException('publish_limit');
            editorFiles($decoded);
        } catch (Throwable $e) {
            $code = in_array($e->getMessage(), ['publish_limit','publish_path','publish_secret'], true) ? $e->getMessage() : 'publish_path';
            $state = array_merge($state, ['status' => 'failed', 'code' => $code]);
            editorWrite($receipt, $state);
            return $state;
        }
        editorWrite(editorDir() . '/' . $id . '.input', $decoded);
        editorWrite($receipt, $state);
        $cmd = 'nohup ' . escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__) . ' --worker ' .
            escapeshellarg($id) . ' ' . escapeshellarg($sha) . ' >/dev/null 2>&1 </dev/null &';
        exec($cmd);
        return $state;
    } finally { flock($lock, LOCK_UN); fclose($lock); }
}
function editorApply(string $tree, array $files): void {
    if (realpath($tree) !== $tree) throw new RuntimeException('publish_path');
    foreach ($files as $file) {
        if (!editorPath($file['path'])) throw new RuntimeException('publish_path');
        $parts = explode('/', $file['path']);
        array_pop($parts);
        $parent = $tree;
        foreach ($parts as $part) {
            $parent .= '/' . $part;
            if (is_link($parent) || (file_exists($parent) && !is_dir($parent)))
                throw new RuntimeException('publish_path');
            if (!is_dir($parent)) mkdir($parent, 0755);
            if (realpath($parent) !== $parent) throw new RuntimeException('publish_path');
        }
        $target = $tree . '/' . $file['path'];
        if (is_link($target) || (file_exists($target) && !is_file($target))) throw new RuntimeException('publish_path');
        $before = is_file($target) ? hash_file('sha256', $target) : null;
        if ($before !== $file['beforeHash']) throw new RuntimeException('publish_stale');
        if ($file['base64'] === null) unlink($target);
        else file_put_contents($target, base64_decode($file['base64'], true));
    }
}
function editorFailure(array $state, Throwable $error): array {
    $known = ['publish_limit','publish_path','publish_secret','publish_stale','ci_failed','ci_incomplete',
        'ci_timeout','deploy_failed','deploy_timeout','merge_blocked','github_permission','publish_command'];
    $definitive = in_array($error->getCode(), [401, 403], true) || in_array($error->getMessage(), $known, true);
    $unknown = in_array($state['status'] ?? '', ['pushing', 'merging'], true) && !$definitive;
    return ['status' => $unknown ? 'unknown' : 'failed',
        'code' => in_array($error->getMessage(), $known, true) ? $error->getMessage() : 'github_permission'];
}
function editorWorker(string $id, string $base): void {
    if (!preg_match('/^[a-f0-9]{40}$/D', $base)) throw new RuntimeException('publish_path');
    $state = editorStatus($id); $receipt = editorDir() . '/' . $id . '.json';
    $input = editorDir() . '/' . $id . '.input';
    $tree = editorDir() . '/tree-' . $id;
    $branch = 'editor/' . $id;
    $lock = fopen(editorDir() . '/worker.lock', 'c');
    if (!flock($lock, LOCK_EX | LOCK_NB)) {
        editorWrite($receipt, array_merge($state, ['status' => 'failed', 'code' => 'publish_busy']));
        @unlink($input); fclose($lock); return;
    }
    $set = function (string $status, array $extra = []) use (&$state, $receipt): void {
        $state = array_merge($state, $extra, ['status' => $status, 'updatedAt' => gmdate('c')]);
        editorWrite($receipt, $state);
    };
    try {
        $set('checking');
        $files = editorFiles(json_decode((string) file_get_contents($input), true, 512, JSON_THROW_ON_ERROR));
        editorGit(['fetch', 'origin', 'main']);
        if (editorGit(['rev-parse', 'origin/main']) !== $base) throw new RuntimeException('publish_stale');
        editorGit(['worktree', 'add', '-b', $branch, $tree, $base]);
        editorApply($tree, $files);
        editorGit(['diff', '--check'], $tree);
        $paths = array_column($files, 'path');
        editorGit(array_merge(['add', '--'], $paths), $tree);
        editorGit(['-c', 'user.name=QuangIT Code Editor', '-c', 'user.email=editor@localhost',
            'commit', '-m', 'feat: publish editor changes ' . $id], $tree);
        $sha = editorGit(['rev-parse', 'HEAD'], $tree);
        $set('checking', ['sha' => $sha]);
        // Candidate tests cannot access host GitHub/SSH credentials, network, Docker socket or production writes.
        $app = editorCommand(['docker', 'compose', 'ps', '-q', 'app'], APP_DIR);
        $image = editorCommand(['docker', 'inspect', '--format', '{{.Image}}', $app], APP_DIR);
        if (!preg_match('/^sha256:[a-f0-9]{64}$/D', $image)) throw new RuntimeException('publish_command');
        $baseTag = 'quangit-editor-base:' . $id;
        $runner = 'quangit-editor-checks:' . $id;
        $runnerDir = editorDir() . '/runner-' . $id;
        mkdir($runnerDir, 0700, true);
        editorCommand(['docker', 'tag', $image, $baseTag], APP_DIR);
        foreach (['package.json', 'package-lock.json'] as $name)
            file_put_contents($runnerDir . '/' . $name, editorGit(['show', $base . ':' . $name]) . "\n");
        file_put_contents($runnerDir . '/Dockerfile', "FROM " . $baseTag . "\nUSER root\nRUN apk add --no-cache bash git python3 jq php84 php84-cli && ln -sf /usr/bin/php84 /usr/local/bin/php\nCOPY package.json package-lock.json /app/\nRUN cd /app && npm ci --include=dev --ignore-scripts --no-audit\nUSER node\n");
        editorCommand(['docker', 'build', '--memory=512m', '-t', $runner, $runnerDir], APP_DIR, 600);
        $script = 'set -eu; test "$(id -u)" = 1000; test ! -S /var/run/docker.sock; test ! -e /run/secrets/system_update_key; test ! -e /www/server/app-update/github-token; '
            . 'cp -R /source/. /candidate/; rm -f /candidate/.git; ln -s /app/node_modules /candidate/node_modules; cd /candidate; '
            . 'git init -q; git config user.name Fixture; git config user.email fixture@localhost; echo node_modules >> .git/info/exclude; git add -A; git commit -qm snapshot; '
            . 'node scripts/check-project.js; node scripts/release-hygiene.js; node --test --test-concurrency=1 test/unit/*.test.js';
        editorCommand(['docker', 'run', '--rm', '--name', 'editor-check-' . $id,
            '--log-driver=none', '--network=none', '--read-only', '--user=1000:1000', '--cap-drop=ALL',
            '--security-opt=no-new-privileges', '--pids-limit=128', '--memory=1024m', '--cpus=1',
            '--tmpfs', '/candidate:rw,exec,nosuid,nodev,size=512m,uid=1000,gid=1000',
            '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=128m,uid=1000,gid=1000',
            '-v', $tree . ':/source:ro', '-e', 'NODE_ENV=test', '-e', 'CACHE_DRIVER=memory',
            '-e', 'JWT_SECRET=ci-only-long-random-secret-value-not-for-production',
            '-e', 'TOTP_ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
            '-e', 'APP_NAME=Test Application', '-e', 'APP_URL=http://localhost:3000',
            '--entrypoint', 'sh', $runner, '-c', $script], APP_DIR, 900, editorDir() . '/' . $id . '.checks.log');
        editorGit(['fetch', 'origin', 'main']);
        if (editorGit(['rev-parse', 'origin/main']) !== $base) throw new RuntimeException('publish_stale');
        $set('pushing');
        editorGit(['push', 'origin', 'HEAD:refs/heads/' . $branch], $tree);
        $pr = releaseEvidenceApi('/pulls', ['title' => 'feat: editor changes ' . $id, 'head' => $branch, 'base' => 'main',
            'body' => "User submitted saved source changes using Push GitHub. Offline source checks passed. Wait for exact-head GitHub CI before automatic merge; production uses the existing main deployment pipeline. No Full CI requested."]);
        if (!is_int($pr['number'] ?? null)) throw new RuntimeException('github_permission');
        $set('ci', ['prNumber' => $pr['number'], 'url' => $pr['html_url']]);
        $deadline = time() + 2700;
        $earliestMerge = time() + 60;
        do {
            $checks = editorChecks(releaseEvidenceApi('/actions/runs?head_sha=' . $sha . '&per_page=100'), $sha);
            if ($checks['ready'] && time() >= $earliestMerge) {
                $jobs = releaseEvidenceApi('/actions/runs/' . $checks['run']['id'] . '/jobs?per_page=100');
                $names = [];
                foreach ($jobs['jobs'] ?? [] as $job)
                    if (($job['status'] ?? '') === 'completed' && ($job['conclusion'] ?? '') === 'success') $names[] = $job['name'];
                if (!in_array('Fast checks', $names, true) || !in_array('Native contract tests', $names, true))
                    throw new RuntimeException('ci_incomplete');
                $set('ci', ['ciUrl' => $checks['run']['html_url']]);
                // Re-read head and main immediately before a SHA-guarded merge.
                $fresh = releaseEvidenceApi('/pulls/' . $pr['number']);
                if (($fresh['head']['sha'] ?? '') !== $sha || ($fresh['base']['sha'] ?? '') !== $base)
                    throw new RuntimeException('publish_stale');
                $set('merging');
                $merged = releaseEvidenceApi('/pulls/' . $pr['number'] . '/merge',
                    ['sha' => $sha, 'merge_method' => 'squash'], 'PUT');
                if (($merged['merged'] ?? false) !== true || !preg_match('/^[a-f0-9]{40}$/D', $merged['sha'] ?? ''))
                    throw new RuntimeException('merge_blocked');
                $set('deploying', ['mergeSha' => $merged['sha']]);
                break;
            }
            sleep(10);
        } while (time() < $deadline);
        if (!isset($state['mergeSha'])) throw new RuntimeException('ci_timeout');
        $deadline = time() + 1800;
        do {
            $runs = releaseEvidenceApi('/actions/workflows/deploy.yml/runs?head_sha=' . $state['mergeSha'] . '&per_page=100');
            if (editorDeployment($runs, $state['mergeSha'])) {
                $context = stream_context_create(['http' => ['timeout' => 10, 'ignore_errors' => true],
                    'ssl' => ['verify_peer' => true, 'verify_peer_name' => true]]);
                $ready = json_decode((string) @file_get_contents('https://quangit.pro/api/system/ready', false, $context), true);
                $health = json_decode((string) @file_get_contents('https://quangit.pro/api/system/health', false, $context), true);
                if (editorReady(is_array($ready) ? $ready : [], is_array($health) ? $health : [], $state['mergeSha'])) {
                    $set('deployed'); break;
                }
            }
            sleep(10);
        } while (time() < $deadline);
        if (($state['status'] ?? '') !== 'deployed') throw new RuntimeException('deploy_timeout');
    } catch (Throwable $e) {
        $failure = editorFailure($state, $e);
        $set($failure['status'], ['code' => $failure['code']]);
    } finally {
        @unlink($input);
        try { editorCommand(['docker', 'rm', '-f', 'editor-check-' . $id], APP_DIR); } catch (Throwable $e) {}
        foreach (['quangit-editor-checks:' . $id, 'quangit-editor-base:' . $id] as $tag)
            try { editorCommand(['docker', 'image', 'rm', $tag], APP_DIR); } catch (Throwable $e) {}
        if (isset($runnerDir) && is_dir($runnerDir)) {
            foreach (['Dockerfile','package.json','package-lock.json'] as $name) @unlink($runnerDir . '/' . $name);
            @rmdir($runnerDir);
        }
        try { if (is_dir($tree)) editorGit(['worktree', 'remove', '--force', $tree]); } catch (Throwable $e) {}
        flock($lock, LOCK_UN); fclose($lock);
    }
}
if (($argv[1] ?? '') === '--worker' && realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    define('APP_DIR', '/www/wwwroot/quangit.pro');
    define('STATE_DIR', '/www/backup/app-updates');
    editorWorker($argv[2] ?? '', $argv[3] ?? '');
}
