<?php
declare(strict_types=1);
/** Fixed branch-only repair worker. Generated code runs in a disposable unprivileged Docker sandbox. */
function patchPathAllowed(string $path): bool {
    return (bool) preg_match('~^(?:public/js|admin-assets/js|services|models|routers|test/unit)/[a-zA-Z0-9-]+(?:\.test)?\.js$~D', $path) &&
        !preg_match('~auth|secret|credential|permission|session|adminAssistant|admin-assistant|systemUpdates|systemCi|ciProgress|system-updates|releaseIdentity|config|index|rateLimit|apiManagement|csrf|security|password|totp|passkey|login|api[-]?key|apiScopes|(?:^|\/)(?:user|app)\.js$|(?:^|\/)(?:ci-|system-ci|admin-updates|release-|deploy|core-platform|health|systemHealth)~i', $path);
}
function patchDir(): string { return STATE_DIR . '/assistant-patches'; }
function patchId(string $id): void { if (!preg_match('/^[a-f0-9]{24}$/D', $id)) throw new RuntimeException('invalid_patch_id'); }
function patchWrite(string $file, array $data): void {
    $next = $file . '.next';
    if (file_put_contents($next, json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX) === false)
        throw new RuntimeException('patch_storage_failed');
    chmod($next, 0600);
    if (!rename($next, $file)) throw new RuntimeException('patch_storage_failed');
}
function patchRead(string $file): array { return is_file($file) ? (json_decode((string) file_get_contents($file), true) ?: []) : []; }
function patchStatus(string $id): array {
    patchId($id); $value = patchRead(patchDir() . '/' . $id . '.json');
    if (!$value) return ['status' => 'unknown', 'code' => 'receipt_missing'];
    if (in_array($value['status'] ?? '', ['queued', 'testing', 'publishing'], true) &&
        time() - (int) ($value['startedAt'] ?? 0) > 1800) return array_merge($value, ['status' => 'unknown', 'code' => 'worker_interrupted']);
    return $value;
}
function patchCommand(array $parts, string $cwd, ?string $log = null): string {
    if (($parts[0] ?? '') !== 'timeout') array_unshift($parts, 'timeout', '60');
    $cmd = implode(' ', array_map('escapeshellarg', $parts));
    if ($log !== null) $cmd = 'ulimit -f 32768; ' . $cmd . ' >> ' . escapeshellarg($log) . ' 2>&1';
    $process = proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, $cwd);
    if (!is_resource($process)) throw new RuntimeException('patch_command_failed');
    fclose($pipes[0]); $out = stream_get_contents($pipes[1]); $err = stream_get_contents($pipes[2]);
    fclose($pipes[1]); fclose($pipes[2]); $code = proc_close($process);
    if ($code !== 0) throw new RuntimeException($log ? 'patch_checks_failed' : 'patch_command_failed');
    return trim((string) $out);
}
function patchValidate(array $body, callable $read): array {
    if (array_keys($body) !== ['files'] || !is_array($body['files']) || count($body['files']) < 1 || count($body['files']) > 5)
        throw new RuntimeException('invalid_patch');
    $seen = []; $total = 0;
    foreach ($body['files'] as $file) {
        if (!is_array($file)) throw new RuntimeException('invalid_patch');
        $keys = array_keys($file); sort($keys);
        if ($keys !== ['beforeHash', 'content', 'path'] || !is_string($file['path']) || !patchPathAllowed($file['path']) ||
            isset($seen[$file['path']]) || !is_string($file['content']) || trim($file['content']) === '' ||
            strlen($file['content']) > 48000 || ($total += strlen($file['content'])) > 96000 ||
            !preg_match('/^[a-f0-9]{64}$/D', (string) $file['beforeHash'])) throw new RuntimeException('invalid_patch');
        $before = $read($file['path']);
        if (hash('sha256', $before) !== $file['beforeHash'] || $before === $file['content'])
            throw new RuntimeException('patch_source_changed');
        if (preg_match('~-----BEGIN [^-]*PRIVATE KEY-----|\bsk-[a-zA-Z0-9_-]{12,}|\b(?:github_pat_|gh[pousr]_)[a-zA-Z0-9_]{20,}~', $file['content']))
            throw new RuntimeException('patch_sensitive');
        $seen[$file['path']] = true;
    }
    return $body;
}
function patchStart(string $id, string $sha, string $input): array {
    patchId($id);
    if (!preg_match('/^[a-f0-9]{40}$/D', $sha) || strlen($input) > 196608) throw new RuntimeException('invalid_patch');
    @mkdir(patchDir(), 0700, true);
    $lock = fopen(patchDir() . '/start.lock', 'c'); chmod(patchDir() . '/start.lock', 0600);
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) throw new RuntimeException('patch_busy');
    try {
        if (is_file(patchDir() . '/' . $id . '.json')) return patchStatus($id);
        foreach (glob(patchDir() . '/*.json') ?: [] as $receipt)
            if (in_array(patchStatus(basename($receipt, '.json'))['status'] ?? '', ['queued', 'testing', 'publishing'], true))
                throw new RuntimeException('patch_busy');
        if (disk_free_space(patchDir()) < 3 * 1024 * 1024 * 1024) throw new RuntimeException('patch_storage_low');
        if (git(['rev-parse', 'HEAD']) !== $sha) throw new RuntimeException('patch_release_changed');
        $runtime = command(['docker', 'compose', 'exec', '-T', 'app', 'node', '-e',
            'process.stdout.write(require("./services/releaseIdentity").current().releaseSha)']);
        if ($runtime !== $sha) throw new RuntimeException('patch_release_changed');
        $body = json_decode($input, true);
        if (!is_array($body)) throw new RuntimeException('invalid_patch');
        $body = patchValidate($body, static function (string $name) use ($sha): string {
            $entry = git(['ls-tree', $sha, '--', $name]);
            if (strpos($entry, '100644 blob ') !== 0 && strpos($entry, '100755 blob ') !== 0)
                throw new RuntimeException('invalid_patch_source');
            // git show preserves exact trailing newlines; command() trims, so read the blob directly.
            $blob = preg_split('/\s+/', $entry)[2] ?? '';
            if (!preg_match('/^[a-f0-9]{40}$/D', $blob)) throw new RuntimeException('invalid_patch_source');
            $proc = proc_open('git cat-file blob ' . escapeshellarg($blob), [0 => ['pipe','r'],1 => ['pipe','w'],2 => ['pipe','w']], $p, APP_DIR);
            if (!is_resource($proc)) throw new RuntimeException('invalid_patch_source');
            fclose($p[0]); $value = stream_get_contents($p[1], 48001); fclose($p[1]); fclose($p[2]);
            if (proc_close($proc) !== 0 || strlen($value) > 48000) throw new RuntimeException('invalid_patch_source');
            return $value;
        });
        $body['baseSha'] = $sha;
        patchWrite(patchDir() . '/' . $id . '.input', $body);
        $state = ['status' => 'queued', 'baseSha' => $sha, 'startedAt' => time(), 'id' => $id];
        patchWrite(patchDir() . '/' . $id . '.json', $state);
        $cmd = 'nohup ' . escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__) . ' --worker ' . escapeshellarg($id)
            . ' > ' . escapeshellarg(patchDir() . '/' . $id . '.log') . ' 2>&1 < /dev/null &';
        exec($cmd, $unused, $code);
        if ($code !== 0) { $state['status'] = 'failed'; $state['code'] = 'worker_start_failed'; patchWrite(patchDir() . '/' . $id . '.json', $state); }
        return $state;
    } finally { flock($lock, LOCK_UN); fclose($lock); }
}
function patchWorker(string $id): void {
    patchId($id); umask(022);
    $receipt = patchDir() . '/' . $id . '.json'; $input = patchDir() . '/' . $id . '.input';
    $state = patchRead($receipt); $body = patchRead($input);
    $lock = fopen(patchDir() . '/worker.lock', 'c'); chmod(patchDir() . '/worker.lock', 0600);
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) throw new RuntimeException('patch_busy');
    $deployLock = fopen(defined('PATCH_DEPLOY_LOCK') ? PATCH_DEPLOY_LOCK : '/tmp/quangit-deploy.lock', 'c');
    $dir = patchDir() . '/' . $id; $tree = $dir . '/worktree'; $container = 'quangit-ai-patch-' . $id;
    $image = 'quangit-ai-patch-runner:' . $id; $baseTag = 'quangit-ai-patch-base:' . $id;
    $log = patchDir() . '/' . $id . '.checks.log'; $branch = 'ai/repair-' . $id;
    try {
        if (!$deployLock || !flock($deployLock, LOCK_EX | LOCK_NB)) throw new RuntimeException('patch_deploy_busy');
        if (($state['status'] ?? '') !== 'queued' || !preg_match('/^[a-f0-9]{40}$/D', $body['baseSha'] ?? ''))
            throw new RuntimeException('patch_receipt_invalid');
        @mkdir($dir, 0700, true); @mkdir($dir . '/runner', 0700, true);
        $base = $body['baseSha']; $state['status'] = 'testing'; patchWrite($receipt, $state);
        $git = ['git', '-c', 'core.hooksPath=/dev/null'];
        patchCommand(array_merge($git, ['worktree', 'add', '-b', $branch, $tree, $base]), APP_DIR);
        chmod($tree, 0755);
        foreach ($body['files'] as $file) {
            if (!patchPathAllowed($file['path']) || is_link($tree . '/' . $file['path']) ||
                hash_file('sha256', $tree . '/' . $file['path']) !== $file['beforeHash']) throw new RuntimeException('patch_source_changed');
            if (file_put_contents($tree . '/' . $file['path'], $file['content']) === false) throw new RuntimeException('patch_storage_failed');
            chmod($tree . '/' . $file['path'], 0644);
        }
        patchCommand(array_merge($git, ['diff', '--check']), $tree);
        $names = array_column($body['files'], 'path');
        patchCommand(array_merge($git, ['add', '--'], $names), $tree);
        patchCommand(array_merge($git, ['-c', 'user.name=QuangIT AI', '-c', 'user.email=ai@localhost',
            'commit', '-m', 'fix: AI repair ' . $id]), $tree);
        $head = patchCommand(array_merge($git, ['rev-parse', 'HEAD']), $tree);
        $state['headSha'] = $head; $state['branch'] = $branch; patchWrite($receipt, $state);
        // Build only from the trusted baseline manifests and installed production image.
        $app = patchCommand(['docker', 'compose', 'ps', '-q', 'app'], APP_DIR);
        $baseImage = patchCommand(['docker', 'inspect', '--format', '{{.Image}}', $app], APP_DIR);
        if (!preg_match('/^sha256:[a-f0-9]{64}$/D', $baseImage)) throw new RuntimeException('patch_runner_unavailable');
        patchCommand(['docker','tag',$baseImage,$baseTag], APP_DIR);
        foreach (['package.json', 'package-lock.json'] as $name) file_put_contents($dir . '/runner/' . $name, patchCommand(array_merge($git, ['show', $base . ':' . $name]), APP_DIR) . "\n");
        file_put_contents($dir . '/runner/Dockerfile', "FROM " . $baseTag . "\nUSER root\nRUN apk add --no-cache bash git php84 php84-cli && ln -sf /usr/bin/php84 /usr/local/bin/php\nCOPY package.json package-lock.json /app/\nRUN cd /app && npm ci --include=dev --ignore-scripts --no-audit\nUSER node\n");
        patchCommand(['timeout', '600', 'docker', 'build', '--memory=512m', '-t', $image, $dir . '/runner'], APP_DIR, $log);
        $syntax = implode(' && ', array_map(static function (string $name): string { return 'node --check ' . escapeshellarg($name); }, $names));
        $format = 'node /app/node_modules/prettier/bin/prettier.cjs --check ' . implode(' ', array_map('escapeshellarg', $names));
        $boundary = 'set -eu; test "$(id -u)" = 1000; test ! -S /var/run/docker.sock; test ! -e /run/secrets/system_update_key; test ! -e /www/server/app-update/github-token; if touch /app/.quangit-ai-write-probe 2>/dev/null; then exit 1; fi; node -e ' . escapeshellarg('if(Object.keys(require("os").networkInterfaces()).some(x=>x!=="lo"))process.exit(1)') . '; echo PATCH_SANDBOX_BOUNDARIES_PASS; ';
        $script = $boundary . 'cp -R /source/. /workspace/; rm -f /workspace/.git; ln -s /app/node_modules /workspace/node_modules; cd /workspace; git init -q; git config user.name Fixture; git config user.email fixture@localhost; git add -A; git commit -qm snapshot; ' . $syntax . '; ' . $format . '; node scripts/check-project.js; node scripts/release-hygiene.js; node --test --test-concurrency=1 test/unit/*.test.js';
        patchCommand(['timeout', '600', 'docker', 'run', '--rm', '--name', $container, '--network=none', '--read-only',
            '--user=1000:1000', '--log-driver=none', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128',
            '--memory=768m', '--cpus=1', '--tmpfs=/workspace:rw,size=256m,uid=1000,gid=1000,mode=0700',
            '--tmpfs=/tmp:rw,size=64m,uid=1000,gid=1000', '--mount=type=bind,src=' . $tree . ',dst=/source,readonly',
            '-e', 'NODE_ENV=test', '-e', 'HOME=/tmp', '-e', 'JWT_SECRET=ci-only-long-random-secret-value-not-for-production',
            '-e', 'TOTP_ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
            '-e', 'APP_NAME=Test Application', '-e', 'APP_URL=http://localhost:3000',
            '--entrypoint=/bin/sh', $image, '-c', $script], APP_DIR, $log);
        flock($deployLock, LOCK_UN); fclose($deployLock); $deployLock = null;
        $state['checks'] = 'passed'; $state['status'] = 'publishing'; patchWrite($receipt, $state);
        // Do not publish a candidate prepared against a different current main.
        patchCommand(array_merge($git, ['fetch', 'origin', 'main']), APP_DIR);
        if (patchCommand(array_merge($git, ['rev-parse', 'origin/main']), APP_DIR) !== $base) throw new RuntimeException('patch_base_stale');
        patchCommand(array_merge($git, ['push', 'origin', 'HEAD:refs/heads/' . $branch]), $tree);
        $repository = getenv('UPDATE_GITHUB_REPOSITORY') ?: 'issha2/myapp';
        $repository = in_array($repository, ['isrsa/myapp', 'ismd5/myapp', 'isbase64/myapp', 'issha-1/myapp'], true) ? 'issha2/myapp' : $repository;
        $state['status'] = 'publishing'; $state['url'] = 'https://github.com/' . $repository . '/compare/main...' . $branch;
        patchWrite($receipt, $state);
        try {
            $pr = releaseEvidenceApi('/pulls', ['title' => 'fix: AI repair ' . $id, 'head' => $branch, 'base' => 'main',
                'body' => "Administrator-confirmed AI repair. Base: " . $base . ". Head: " . $head . ".\nDisposable Docker static/hygiene/unit checks passed; GitHub Fast CI must certify the exact head before merge. No Full CI was requested."]);
            if (!preg_match('~^https://github\.com/' . preg_quote($repository, '~') . '/pull/[1-9][0-9]*$~D', $pr['html_url'] ?? ''))
                throw new RuntimeException('patch_pr_unconfirmed');
            $state['status'] = 'published'; $state['url'] = $pr['html_url']; $state['prNumber'] = $pr['number'];
        } catch (Throwable $e) { $state['status'] = 'branch_pushed'; $state['code'] = 'github_pr_permission_or_response'; }
        patchWrite($receipt, $state);
        patchCommand(array_merge($git, ['worktree', 'remove', $tree]), APP_DIR);
    } catch (Throwable $e) {
        $state['status'] = 'failed'; $state['code'] = in_array($e->getMessage(), ['patch_source_changed','patch_base_stale','patch_checks_failed','patch_runner_unavailable','patch_deploy_busy'], true) ? $e->getMessage() : 'patch_worker_failed';
        patchWrite($receipt, $state);
    } finally {
        try { patchCommand(['docker','rm','-f',$container], APP_DIR); } catch (Throwable $e) {}
        try { patchCommand(['docker','image','rm',$image], APP_DIR); } catch (Throwable $e) {}
        try { patchCommand(['docker','image','rm',$baseTag], APP_DIR); } catch (Throwable $e) {}
        if (is_resource($deployLock)) { flock($deployLock, LOCK_UN); fclose($deployLock); }
        @unlink($input); flock($lock, LOCK_UN); fclose($lock);
    }
}
if (isset($argv[1]) && $argv[1] === '--worker' && realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    define('APP_DIR', '/www/wwwroot/quangit.pro'); define('STATE_DIR', '/www/backup/app-updates');
    require_once __DIR__ . '/verify-release-evidence.php';
    patchWorker($argv[2] ?? '');
}
