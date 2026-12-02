<?php
declare(strict_types=1);

const EDITOR_CHECKS_IMAGE = 'node:22-trixie-slim@sha256:f0960f8dc047f358e3fb428f36ccba21732194fa5f0cac849f401e63e62fb9e6';
/** Fixed host publisher. Candidate source only executes inside an unprivileged, offline Docker sandbox. */
require_once __DIR__ . '/verify-release-evidence.php';
function editorDir(): string {
    $dir = STATE_DIR . '/code-editor';
    if (!is_dir($dir)) mkdir($dir, 0700, true);
    return $dir;
}
function editorWrite(string $file, array $data): void {
    editorReplace($file, json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE));
}
function editorReplace(string $file, string $text): void {
    $tmp = $file . '.' . bin2hex(random_bytes(6));
    file_put_contents($tmp, $text, LOCK_EX);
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
final class EditorCommandError extends RuntimeException {
    public function __construct(public int $exitStatus) { parent::__construct('publish_command'); }
}

const EDITOR_LOG_LIMIT = 262144;
const EDITOR_LOG_TRUNCATED = "QUANGIT_LOG_TRUNCATED\n";
const EDITOR_LOG_KINDS = ['runner', 'checks', 'tests', 'build', 'rollout', 'push'];

function editorRedactLog(string $line, bool &$inKey): string {
    $text = preg_replace('/\x1b\[[0-?]*[ -\/]*[@-~]|[\x00-\x08\x0b-\x1f\x7f]/', '', $line);
    if (preg_match('/-----BEGIN [^-]*PRIVATE KEY-----/i', $text)) $inKey = true;
    $redacted = $inKey;
    if (preg_match('/-----END [^-]*PRIVATE KEY-----/i', $text)) $inKey = false;
    if ($redacted) return '[redacted]';
    $text = preg_replace('~\b(?:github_pat_|gh[pousr]_|sk-)[A-Za-z0-9_-]{10,}|\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|(?<=://)[^/@\s]+:[^/@\s]+(?=@)~', '[redacted]', $text);
    $text = preg_replace('/\b(?:authorization|password|passphrase|token|secret|api[_-]?key|cookie)\s*[:=].*/i', '[redacted]', $text);
    return substr($text, 0, 280);
}

function editorReadLog(string $id, string $kind): array {
    if (!preg_match('/^[a-f0-9]{24}$/D', $id) || !in_array($kind, EDITOR_LOG_KINDS, true))
        throw new RuntimeException('publish_path');
    $file = editorDir() . '/' . $id . '.' . $kind . '.log';
    if (is_link($file) || !is_file($file)) return [[], false];
    $raw = file_get_contents($file, false, null, 0, EDITOR_LOG_LIMIT);
    if ($raw === false) throw new RuntimeException('publish_command');
    $truncated = strlen($raw) === EDITOR_LOG_LIMIT || str_starts_with($raw, EDITOR_LOG_TRUNCATED);
    if (str_starts_with($raw, EDITOR_LOG_TRUNCATED)) $raw = substr($raw, strlen(EDITOR_LOG_TRUNCATED));
    $raw = rtrim($raw, "\r\n");
    return [$raw === '' ? [] : preg_split('/\r\n|\r|\n/', $raw), $truncated];
}

function editorLogPage(string $id, string $kind, int $offset): array {
    if ($offset < 0 || $offset > EDITOR_LOG_LIMIT) throw new RuntimeException('publish_path');
    [$all, $truncated] = editorReadLog($id, $kind);
    $inKey = false;
    $lines = [];
    foreach ($all as $i => $line) {
        $text = editorRedactLog($line, $inKey);
        if ($i >= $offset) $lines[] = $text;
        if (count($lines) >= 40) break;
    }
    $next = $offset + count($lines);
    return ['lines' => $lines, 'next' => $next < count($all) ? $next : null, 'truncated' => $truncated];
}

function editorLiveStatus(string $id): array {
    $state = editorStatus($id);
    $state['logs'] = [];
    foreach (EDITOR_LOG_KINDS as $kind) {
        [$lines, $truncated] = editorReadLog($id, $kind);
        if (!$lines) continue;
        $inKey = false;
        $start = max(0, count($lines) - 120);
        $tail = [];
        foreach ($lines as $index => $line) {
            $text = editorRedactLog($line, $inKey);
            if ($index >= $start) $tail[] = $text;
        }
        $state['logs'][$kind] = ['lines' => $tail, 'truncated' => $truncated || $start > 0];
    }
    return $state;
}

function editorLogWriter(string $file, ?callable $switchPhase): Closure {
    $buffer = $text = '';
    $inKey = $truncated = $afterCR = false;
    $lastWrite = 0;
    $dirty = false;
    $save = static function () use (&$file, &$text, &$truncated, &$lastWrite, &$dirty): void {
        if ($dirty) editorReplace($file, ($truncated ? EDITOR_LOG_TRUNCATED : '') . $text);
        $lastWrite = microtime(true);
        $dirty = false;
    };
    return static function (string $chunk, bool $finished = false) use (
        &$file, $switchPhase, &$buffer, &$text, &$inKey, &$truncated, &$lastWrite, &$dirty, &$afterCR, $save
    ): void {
        if ($chunk !== '') {
            if ($afterCR && $chunk[0] === "\n") $chunk = substr($chunk, 1);
            $afterCR = str_ends_with($chunk, "\r");
        }
        $parts = preg_split('/\r\n|\r|\n/', $buffer . $chunk);
        $rest = array_pop($parts);
        if ($finished && $rest !== '') $parts[] = $rest;
        $buffer = $finished ? '' : substr($rest, 0, 65536);
        foreach ($parts as $line) {
            $next = $switchPhase ? $switchPhase($line) : null;
            if ($next !== null && $next !== $file) {
                $save();
                $file = $next;
                $text = '';
                $truncated = false;
            }
            $text .= editorRedactLog($line, $inKey) . "\n";
            $dirty = true;
        }
        if (strlen($text) > EDITOR_LOG_LIMIT - strlen(EDITOR_LOG_TRUNCATED)) {
            $text = substr($text, strpos($text, "\n", strlen($text) - EDITOR_LOG_LIMIT + strlen(EDITOR_LOG_TRUNCATED)) + 1);
            $truncated = true;
        }
        if ($finished && !is_file($file)) $dirty = true;
        if ($finished || ($dirty && microtime(true) - $lastWrite >= 0.25)) $save();
    };
}

function editorRolloutOutcome(string $sha): ?string {
    $file = '/var/lib/quangit-release/aws-source/state.json';
    if (!preg_match('/^[a-f0-9]{40}$/D', $sha) || is_link($file) || !is_file($file)
        || fileowner($file) !== 0 || (fileperms($file) & 0077)) return null;
    $state = json_decode((string) file_get_contents($file, false, null, 0, 524288), true);
    if (($state['editor']['sha'] ?? '') !== $sha) return null;
    return match ($state['state'] ?? '') {
        'rolled_back' => 'rolled_back',
        'recovery_required', 'transitioning' => 'recovery_required',
        default => null
    };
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
function editorCommand(array $args, string $cwd, int $seconds = 60, ?string $receiptLog = null, int $maxOutput = 2097152,
                       ?array $environment = null, ?callable $switchPhase = null): string {
    $log = $receiptLog === null ? null : editorLogWriter($receiptLog, $switchPhase);
    $process = proc_open(array_merge(['timeout', '--kill-after=5', (string) $seconds], $args),
        [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => $log ? ['redirect', 1] : ['pipe', 'w']],
        $pipes, $cwd, $environment);
    if (!is_resource($process)) throw new RuntimeException('publish_command');
    unset($pipes[0]);
    foreach ($pipes as $pipe) stream_set_blocking($pipe, false);
    $value = ''; $exit = -1;
    $read = static function () use ($pipes, $log, $maxOutput, &$value): void {
        foreach ($pipes as $pipe) {
            while (($chunk = fread($pipe, 65536)) !== false && $chunk !== '') {
                $value = $maxOutput > 0 ? substr($value . $chunk, -$maxOutput) : $value . $chunk;
                if ($log) $log($chunk);
            }
        }
        if ($log) $log('');
    };
    do {
        $read();
        $status = proc_get_status($process);
        if (!$status['running']) { $exit = $status['exitcode']; break; }
        usleep(20000);
    } while (true);
    $read();
    foreach ($pipes as $pipe) fclose($pipe);
    $closed = proc_close($process);
    if ($exit < 0) $exit = $closed;
    if ($log) $log('', true);
    if ($exit !== 0) throw new EditorCommandError($exit);
    return trim($value);
}
function editorGit(array $args, string $cwd = APP_DIR): string {
    return editorCommand(array_merge(['git', '-c', 'core.hooksPath=/dev/null'], $args), $cwd);
}
function editorCommitDetails(array $input): ?array {
    if (!array_key_exists('commitMessage', $input) && !array_key_exists('commitDescription', $input)) return null;
    $title = $input['commitMessage'] ?? null;
    $body = array_key_exists('commitDescription', $input) ? $input['commitDescription'] : '';
    if (!is_string($title) || !is_string($body) ||
        preg_match('/[\x00-\x1f\x7f\x{85}\x{2028}\x{2029}]/u', $title) !== 0 ||
        preg_match('/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u', $body) !== 0)
        throw new RuntimeException('publish_commit_details');
    $title = preg_replace('/^\s+|\s+$/u', '', $title);
    $body = preg_replace('/^\s+|\s+$/u', '', str_replace(["\r\n", "\r"], "\n", $body));
    if (!preg_match('/^.{1,120}$/usD', $title) || !preg_match('/^.{0,4000}$/usD', $body))
        throw new RuntimeException('publish_commit_details');
    return ['commitMessage' => $title, 'commitDescription' => $body];
}
function editorCommit(string $tree, string $id, ?array $details): void {
    $args = ['-c', 'user.name=QuangIT Code Editor', '-c', 'user.email=editor@localhost',
        'commit', '--cleanup=verbatim', '-m', $details['commitMessage'] ?? 'feat: publish editor changes ' . $id];
    if (($details['commitDescription'] ?? '') !== '') array_push($args, '-m', $details['commitDescription']);
    editorGit($args, $tree);
}
function editorSquashPayload(string $sha, ?array $details): array {
    $payload = ['sha' => $sha, 'merge_method' => 'squash'];
    if ($details !== null) {
        $payload['commit_title'] = $details['commitMessage'];
        $payload['commit_message'] = $details['commitDescription'];
    }
    return $payload;
}
function editorGithubToken(): string {
    static $token = '', $refreshAt = 0;
    if (time() >= $refreshAt) {
        try {
            $token = productionInstallationToken([
                'contents' => 'write',
                'pull_requests' => 'write',
                'actions' => 'read',
            ]);
        } catch (ProductionUpdateFailure $error) {
            if ($error->getCode() === 422) throw new RuntimeException('github_app_permissions', 422, $error);
            throw $error;
        }
        // GitHub installation tokens last an hour. CI plus deploy can take longer.
        $refreshAt = time() + 3000;
    }
    return $token;
}

function editorGithubContext(string $base, ?string $expectedRepository = null): array {
    require_once __DIR__ . '/production-app.php';
    $repository = productionRepository();
    if ($expectedRepository !== null && $expectedRepository !== $repository)
        throw new ProductionUpdateFailure('verify_repository', 'repository_name_mismatch', 409);
    $credentials = productionAppCredentials();
    if ($credentials === [])
        throw new ProductionUpdateFailure('connect_github_app', 'github_app_required', 422);
    $identity = productionAppInspect($credentials, required: ['contents', 'pull_requests']);
    if (!in_array($identity['permissions']['actions'] ?? '', ['read', 'write'], true))
        throw new ProductionUpdateFailure('verify_github_installation', 'github_app_permissions_missing', 403);
    if ($identity['repository'] !== $repository)
        throw new ProductionUpdateFailure('verify_repository', 'repository_name_mismatch', 409);
    $public = productionRequireRepository(editorGithubApi($repository, 'verify_repository', ''), $repository);
    editorGithubCheckMain($repository, $base);
    return [$repository, $identity, $public];
}

function editorGithubApi(string $repository, string $step, string $path, ?array $body = null, ?string $method = null): array {
    return productionAppRequest($step, editorGithubToken(), $method ?? ($body === null ? 'GET' : 'POST'),
        productionRepoPath($repository) . $path, $body);
}

function editorGithubCheckMain(string $repository, string $base): void {
    $ref = editorGithubApi($repository, 'read_editor_main', '/git/ref/heads/main');
    if (($ref['ref'] ?? null) !== 'refs/heads/main' || ($ref['object']['sha'] ?? null) !== $base)
        throw new RuntimeException('publish_stale');
}

function editorPush(string $tree, string $id, string $repository, string $token): void {
    // Only the fixed repository over HTTPS receives the installation token.
    $helper = <<<'CREDENTIAL'
!f() {
    [ "$1" = get ] || return 0
    protocol= host= path=
    while IFS= read -r line && [ -n "$line" ]; do
        case "$line" in
            protocol=*) protocol=${line#*=} ;;
            host=*) host=${line#*=} ;;
            path=*) path=${line#*=} ;;
        esac
    done
    [ "$protocol" = https ] && [ "$host" = github.com ] &&
        [ "$path" = "$QUANGIT_EDITOR_GITHUB_PATH" ] || return 0
    printf 'username=x-access-token\npassword=%s\n\n' "$QUANGIT_EDITOR_GITHUB_TOKEN"
}; f
CREDENTIAL;
    $environment = array_replace(getenv(), [
        'GIT_ASKPASS' => '/bin/false',
        'GIT_TERMINAL_PROMPT' => '0',
        'GIT_CONFIG_GLOBAL' => '/dev/null',
        'GIT_CONFIG_NOSYSTEM' => '1',
        'GIT_TRACE_CURL' => '0',
        'GIT_CURL_VERBOSE' => '0',
        'QUANGIT_EDITOR_GITHUB_PATH' => $repository . '.git',
        'QUANGIT_EDITOR_GITHUB_TOKEN' => $token,
    ]);
    editorCommand(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'credential.helper=',
        '-c', 'credential.helper=' . $helper, '-c', 'credential.useHttpPath=true', '-c', 'http.followRedirects=false',
        'push', 'https://github.com/' . $repository . '.git', 'HEAD:refs/heads/editor/' . $id], $tree, 90,
        editorDir() . '/' . $id . '.push.log', environment: $environment);
}

function editorAppPr(array $pr, string $repository, string $branch, string $sha, string $base, array $identity, bool $public = false): bool {
    return is_int($identity['botId'] ?? null) && ($pr['user']['id'] ?? null) === $identity['botId']
        && is_string($identity['botLogin'] ?? null) && str_ends_with($identity['botLogin'], '[bot]')
        && ($pr['user']['login'] ?? null) === $identity['botLogin'] && ($pr['user']['type'] ?? '') === 'Bot'
        && preg_match('~^editor/[a-f0-9]{24}$~D', $branch)
        && ($pr['head']['ref'] ?? '') === $branch && ($pr['base']['ref'] ?? '') === 'main'
        && ($pr['head']['sha'] ?? '') === $sha && ($pr['base']['sha'] ?? '') === $base
        && ($pr['head']['repo']['id'] ?? null) === 1414460988 && ($pr['base']['repo']['id'] ?? null) === 1414460988
        && ($pr['head']['repo']['private'] ?? null) === !$public
        && ($pr['base']['repo']['private'] ?? null) === !$public
        && ($pr['head']['repo']['full_name'] ?? '') === $repository && ($pr['base']['repo']['full_name'] ?? '') === $repository
        && ($pr['state'] ?? '') === 'open' && ($pr['draft'] ?? true) === false;
}

function editorOpenPr(string $repository, string $branch, string $sha, string $base, array $identity, bool $public,
                      ?callable $api = null, ?array $details = null): array {
    $api ??= 'editorGithubApi';
    $head = explode('/', $repository, 2)[0] . ':' . $branch;
    $query = http_build_query(['head' => $head, 'base' => 'main', 'state' => 'open', 'per_page' => 2], '', '&', PHP_QUERY_RFC3986);
    $existing = $api($repository, 'read_editor_pr', '/pulls?' . $query);
    if ($existing !== []) {
        if (count($existing) === 1 && is_array($existing[0] ?? null) &&
            editorAppPr($existing[0], $repository, $branch, $sha, $base, $identity, $public)) return $existing[0];
        throw new RuntimeException('publish_stale');
    }
    return $api($repository, 'create_editor_pr', '/pulls', [
        'title' => $details['commitMessage'] ?? 'feat: editor changes ' . substr($branch, strlen('editor/')),
        'head' => $branch, 'base' => 'main',
        'body' => $details['commitDescription'] ?? 'User submitted saved source changes using Push GitHub. Offline source checks passed. Wait for exact-head GitHub CI before automatic merge; production uses the existing main deployment pipeline. No Full CI requested.',
    ]);
}
function editorChecks(array $data, string $sha, ?string $verifiedEditorBranch = null): array {
    if (($data['total_count'] ?? 0) !== count($data['workflow_runs'] ?? []) || count($data['workflow_runs'] ?? []) > 100)
        throw new RuntimeException('ci_incomplete');
    $latest = [];
    foreach ($data['workflow_runs'] ?? [] as $run) {
        if (($run['head_sha'] ?? '') !== $sha || ($run['event'] ?? '') !== 'pull_request') continue;
        if ($verifiedEditorBranch !== null && ($run['head_branch'] ?? '') !== $verifiedEditorBranch) throw new RuntimeException('ci_incomplete');
        $key = $run['path'] ?? '';
        if (!isset($latest[$key]) || $run['id'] > $latest[$key]['id']) $latest[$key] = $run;
    }
    if (!isset($latest['.github/workflows/ci.yml'])) return ['ready' => false];
    foreach ($latest as $run) {
        if (($run['status'] ?? '') !== 'completed') return ['ready' => false];
        // The shared lab intentionally rejects App-authored PRs. Ignore only
        // that exact skipped run for an independently verified editor PR.
        if ($verifiedEditorBranch !== null && ($run['path'] ?? '') === '.github/workflows/quangpro-lab-ci.yml'
            && ($run['head_branch'] ?? '') === $verifiedEditorBranch && ($run['conclusion'] ?? '') === 'skipped') continue;
        if (($run['conclusion'] ?? '') !== 'success') throw new RuntimeException('ci_failed');
    }
    return ['ready' => true, 'run' => $latest['.github/workflows/ci.yml']];
}
// Preserve the editor's hosted admission contract. A successful workflow
// alone is not evidence of an actual required feature-suite step.
function editorCiJobEvidence(array $run, array $data, string $sha, string $branch, array $labels): bool {
    $id = $run['id'] ?? null; $attempt = $run['run_attempt'] ?? null;
    if (!is_int($id) || $id < 1 || !is_int($attempt) || $attempt < 1
        || ($run['path'] ?? '') !== '.github/workflows/ci.yml' || ($run['event'] ?? '') !== 'pull_request'
        || ($run['head_sha'] ?? '') !== $sha || ($run['head_branch'] ?? '') !== $branch
        || ($run['status'] ?? '') !== 'completed' || ($run['conclusion'] ?? '') !== 'success') return false;
    $jobs = $data['jobs'] ?? null;
    if (!is_array($jobs) || ($data['total_count'] ?? null) !== count($jobs) || count($jobs) > 100) return false;
    foreach ($jobs as $job) {
        if (($job['run_id'] ?? null) !== $id || ($job['run_attempt'] ?? null) !== $attempt) return false;
    }
    $passed = static function (string $name, array $steps) use ($jobs): bool {
        $matches = array_values(array_filter($jobs, static fn($j) => ($j['name'] ?? '') === $name));
        if (count($matches) !== 1 || ($matches[0]['status'] ?? '') !== 'completed'
            || ($matches[0]['conclusion'] ?? '') !== 'success') return false;
        foreach ($steps as $step) {
            $matchesStep = array_values(array_filter($matches[0]['steps'] ?? [],
                static fn($s) => ($s['name'] ?? '') === $step));
            if (count($matchesStep) !== 1 || ($matchesStep[0]['conclusion'] ?? '') !== 'success') return false;
        }
        return true;
    };
    // Full CI needs its independent exact-SHA admission flow, not the editor's
    // implicit merge path. Never silently downgrade a stronger label.
    if (in_array('full-ci-required', $labels, true)) return false;
    $steps = ['Run targeted PR checks', 'Verify checked-in Test Registry', 'Verify required exact-head feature suites'];
    if (in_array('ci-standard', $labels, true)) $steps[] = 'Standard or Full mode additional unit checks';
    $routing = in_array('CI scope and admission routing', array_column($jobs, 'name'), true)
        ? $passed('CI scope and admission routing', ['Determine conservative PR contract scope', 'Select exact-head admission backend'])
        : $passed('Native contract tests', []);
    return $passed('Fast checks', $steps) && $routing;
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
function editorStart(string $id, string $sha, string $input, string $mode = 'push'): array {
    if (!preg_match('/^[a-f0-9]{24}$/D', $id) || !preg_match('/^[a-f0-9]{40}$/D', $sha)) throw new RuntimeException('publish_path');
    $receipt = editorDir() . '/' . $id . '.json';
    $lock = fopen(editorDir() . '/submit.lock', 'c');
    if (!flock($lock, LOCK_EX)) throw new RuntimeException('publish_busy');
    try {
        if (is_file($receipt)) {
            $state = editorStatus($id);
            $retry = $mode === 'push' && (json_decode($input, true)['resume'] ?? null) === true;
            if (!$retry || !($state['retryable'] ?? false) || ($state['mode'] ?? '') !== 'push' ||
                ($state['step'] ?? '') !== 'create_pr' || ($state['baseSha'] ?? '') !== $sha ||
                !productionSha($state['sha'] ?? '') || ($state['branch'] ?? '') !== 'editor/' . $id) return $state;
            $state['status'] = 'queued';
            $state['resume'] = true;
            unset($state['retryable'], $state['failure'], $state['code']);
            editorWrite($receipt, $state);
            editorLaunchWorker($id, $sha);
            return $state;
        }
        $state = ['id' => $id, 'status' => 'queued', 'baseSha' => $sha, 'mode' => $mode,
            'createdAt' => gmdate('c'), 'liveProgress' => true];
        try {
            $decoded = json_decode($input, true, 512, JSON_THROW_ON_ERROR);
            if (isset($decoded['repository']) && (!is_string($decoded['repository']) ||
                !preg_match('~^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$~D', $decoded['repository'])))
                throw new RuntimeException('publish_path');
            if (($decoded['unlimited'] ?? false) !== true && strlen($input) > 20971520) throw new RuntimeException('publish_limit');
            $files = editorFiles($decoded);
            if ($mode === 'push' && ($details = editorCommitDetails($decoded)) !== null) {
                $decoded = array_replace($decoded, $details);
                $state['customCommit'] = true;
            }
            if (in_array($mode, ['apply', 'check'], true)) {
                if (!is_bool($decoded['runTests'] ?? null) || !preg_match('/^[a-f0-9]{40}$/D', $decoded['runtimeSha'] ?? '')
                    || !preg_match('/^[a-f0-9]{24}$/D', $decoded['owner'] ?? '')) throw new RuntimeException('publish_path');
                foreach ($files as $file) {
                    if (preg_match('~^(?:package(?:-lock)?\.json|(?:app|server)\.js|(?:services|routers)/codeEditor[^/]*)$~iD', $file['path'])) {
                        $state['step'] = 'preparing';
                        $state['tests'] = 'not_started';
                        $state['blockedPath'] = $file['path'];
                        throw new RuntimeException('publish_protected_path');
                    }
                }
                $state['tests'] = $decoded['runTests'] ? 'pending' : 'skipped';
            }
        } catch (Throwable $e) {
            $code = in_array($e->getMessage(), ['publish_limit','publish_path','publish_protected_path','publish_secret','publish_commit_details'], true)
                ? $e->getMessage() : 'publish_path';
            $state = array_merge($state, ['status' => 'failed', 'code' => $code]);
            editorWrite($receipt, $state);
            return $state;
        }
        editorWrite(editorDir() . '/' . $id . '.input', $decoded);
        editorWrite($receipt, $state);
        editorLaunchWorker($id, $sha);
        return $state;
    } finally { flock($lock, LOCK_UN); fclose($lock); }
}
function editorLaunchWorker(string $id, string $sha): void {
    $cmd = 'nohup ' . escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__) . ' --worker ' .
        escapeshellarg($id) . ' ' . escapeshellarg($sha) . ' >/dev/null 2>&1 </dev/null &';
    exec($cmd);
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
    if ($error->getMessage() === 'github_app_permissions' && $error->getPrevious() instanceof ProductionUpdateFailure) {
        return ['status' => 'failed', 'code' => 'github_app_permissions', 'failure' => $error->getPrevious()->result()];
    }
    if ($error instanceof ProductionUpdateFailure) {
        return ['status' => in_array($state['status'] ?? '', ['pushing', 'merging'], true) &&
            !in_array($error->getCode(), [401, 403, 404, 409, 422], true) ? 'unknown' : 'failed',
            'code' => 'github_preflight', 'failure' => $error->result()];
    }
    $known = ['publish_limit','publish_path','publish_secret','publish_stale','publish_commit_details','ci_failed','ci_incomplete',
        'ci_timeout','deploy_failed','deploy_timeout','merge_blocked','github_permission','github_app_permissions','publish_command'];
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
        editorWrite($receipt, array_merge($state, ['status' => 'failed', 'code' => 'publish_busy',
            'retryable' => ($state['resume'] ?? false) === true]));
        @unlink($input); fclose($lock); return;
    }
    $set = function (string $status, array $extra = []) use (&$state, $receipt): void {
        $next = array_merge($state, $extra, ['status' => $status, 'updatedAt' => gmdate('c')]);
        foreach (['status', 'step', 'phase'] as $key) {
            if (($state[$key] ?? null) === ($next[$key] ?? null)) continue;
            $events = $state['events'] ?? [];
            $events[] = ['at' => $next['updatedAt'], 'status' => $status,
                'step' => $next['step'] ?? null, 'phase' => $next['phase'] ?? null];
            $next['events'] = array_slice($events, -32);
            break;
        }
        $state = $next;
        editorWrite($receipt, $state);
    };
    try {
        $details = null;
        if (($state['resume'] ?? false) === true) {
            $set('checking', ['step' => 'create_pr']);
            [$repository, $identity, $public] = editorGithubContext($base, $state['repository']);
            $sha = $state['sha'];
            $ref = editorGithubApi($repository, 'read_editor_branch', '/git/ref/heads/' . $branch);
            if (($ref['ref'] ?? '') !== 'refs/heads/' . $branch || ($ref['object']['sha'] ?? '') !== $sha)
                throw new RuntimeException('publish_stale');
            if (($state['customCommit'] ?? false) === true) {
                $parts = explode("\n\n", editorGit(['show', '-s', '--encoding=UTF-8', '--format=%B', $sha]), 2);
                $details = editorCommitDetails(['commitMessage' => $parts[0], 'commitDescription' => $parts[1] ?? '']);
            }
        } else {
            $set('checking', ['step' => ($state['mode'] ?? 'push') === 'push' ? 'github_app' : 'preparing']);
            $submission = json_decode((string) file_get_contents($input), true, 512, JSON_THROW_ON_ERROR);
            $files = editorFiles($submission);
            $mode = $state['mode'] ?? 'push';
            if ($mode === 'push') $details = editorCommitDetails($submission);
            $apply = $mode === 'apply';
            $previousMask = umask(0022);
            try {
                if ($mode !== 'push') {
                    if (editorGit(['rev-parse', 'HEAD']) !== $base) throw new RuntimeException('publish_stale');
                    editorGit(['worktree', 'add', '--detach', $tree, $base]);
                } else {
                    [$repository, $identity, $public] = editorGithubContext($base, $submission['repository'] ?? null);
                    $set('checking', ['step' => 'preparing', 'repository' => $repository, 'branch' => $branch]);
                    editorGit(['worktree', 'add', '-b', $branch, $tree, $base]);
                }
                editorApply($tree, $files);
            } finally { umask($previousMask); }
            editorGit(['diff', '--check'], $tree);
            $paths = array_column($files, 'path');
            editorGit(array_merge(['add', '--'], $paths), $tree);
            editorCommit($tree, $id, $details);
            $sha = editorGit(['rev-parse', 'HEAD'], $tree);
            $set('checking', ['sha' => $sha]);
            if (!$apply || $submission['runTests']) {
                $set('checking', ['step' => 'runner']);
                // Candidate tests cannot access host GitHub/SSH credentials, network, Docker socket or production writes.
                $runner = 'quangit-editor-checks:' . $id;
                $runnerDir = editorDir() . '/runner-' . $id;
                mkdir($runnerDir, 0700, true);
                foreach (['package.json', 'package-lock.json'] as $name)
                    file_put_contents($runnerDir . '/' . $name, editorGit(['show', $base . ':' . $name]) . "\n");
                file_put_contents($runnerDir . '/Dockerfile', "FROM " . EDITOR_CHECKS_IMAGE . "\n"
                    . "RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git python3 jq php-cli php-curl php-mbstring php-xml openssl libzstd1 curl iproute2 openssh-client procps rsync unzip "
                    . "&& rm -rf /var/lib/apt/lists/*\n"
                    . "WORKDIR /app\nCOPY --chmod=0644 package.json package-lock.json ./\n"
                    . "RUN npm ci --include=dev --ignore-scripts --no-audit\nUSER node\n");
                editorCommand(['docker', 'build', '--progress=plain', '--memory=512m', '-t', $runner, $runnerDir], APP_DIR, 600,
                              editorDir() . '/' . $id . '.runner.log');
                $set('checking', ['step' => 'checks']);
                $script = 'set -eu; test "$(id -u)" = 1000; test ! -S /var/run/docker.sock; test ! -e /run/secrets/system_update_key; test ! -e /www/server/app-update/github-token; '
                    . 'cp -R /source/. /candidate/; rm -f /candidate/.git; cd /candidate; mkdir node_modules; '
                    . 'for dependency in /app/node_modules/* /app/node_modules/.bin; do ln -s "$dependency" node_modules/; done; '
                    . 'git init -q; git config user.name Fixture; git config user.email fixture@localhost; echo node_modules >> .git/info/exclude; git add -A; git commit -qm snapshot; '
                    . 'node scripts/ci-fast.js';
                editorCommand(['docker', 'run', '--rm', '--name', 'editor-check-' . $id,
                    '--log-driver=none', '--network=none', '--read-only', '--user=1000:1000', '--cap-drop=ALL',
                    '--security-opt=no-new-privileges', '--pids-limit=192', '--memory=1024m', '--cpus=1',
                    '--tmpfs', '/candidate:rw,exec,nosuid,nodev,size=512m,uid=1000,gid=1000',
                    '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=768m,uid=1000,gid=1000',
                    '-v', $tree . ':/source:ro', '-e', 'NODE_ENV=test', '-e', 'CACHE_DRIVER=memory',
                    '-e', 'CI=true', '-e', 'QUANGIT_TEST_CONCURRENCY=2',
                    '-e', 'QUANGIT_EDITOR_CHECK_PHASES=1',
                    '-e', 'CI_CHANGED_FILES=' . implode("\n", $paths),
                    '-e', 'JWT_SECRET=ci-only-long-random-secret-value-not-for-production',
                    '-e', 'TOTP_ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
                    '-e', 'APP_NAME=Test Application', '-e', 'APP_URL=http://localhost:3000',
                    '--entrypoint', 'sh', $runner, '-c', $script], APP_DIR, 900, editorDir() . '/' . $id . '.checks.log',
                    switchPhase: function (string $line) use ($id, $set, &$state): ?string {
                        if (($state['step'] ?? '') !== 'checks' || $line !== 'QUANGIT_EDITOR_CHECK_PHASE tests') return null;
                        $set('checking', ['step' => 'tests']);
                        return editorDir() . '/' . $id . '.tests.log';
                    });
                if ($state['step'] === 'checks') $set('checking', ['unitTestsSkipped' => true]);
                if ($mode !== 'push') $set('checking', ['tests' => 'passed']);
            }
            if ($mode === 'check') {
                $set('checked');
                return;
            }
            if ($apply) {
                $set('deploying', ['step' => 'build']);
                editorCommand(['python3', '-u', APP_DIR . '/scripts/ci/aws-source-release.py', '--target', $base,
                    '--editor-local', $id], APP_DIR, 3000, editorDir() . '/' . $id . '.build.log',
                    switchPhase: function (string $line) use ($id, $set): ?string {
                        if (!preg_match('/^AWS_SOURCE_PHASE (verified_backup_and_journal|checkout_and_compose|start_app|start_manager|provider_smoke_and_commit)$/D',
                            $line, $match)) return null;
                        $set('deploying', ['step' => 'rollout', 'phase' => $match[1]]);
                        return editorDir() . '/' . $id . '.rollout.log';
                    });
                $set('applied', ['step' => 'active', 'runtimeSha' => $sha]);
                return;
            }
            $set('pushing', ['step' => 'pushing']);
            if (productionRepository() !== $repository)
                throw new ProductionUpdateFailure('verify_repository', 'repository_name_mismatch', 409);
            editorGithubCheckMain($repository, $base);
            $token = editorGithubToken();
            editorPush($tree, $id, $repository, $token);
            unset($token);
        }
        $set('pushing', ['step' => 'create_pr']);
        $pr = editorOpenPr($repository, $branch, $sha, $base, $identity, $public, details: $details);
        if (!is_int($pr['number'] ?? null) || !editorAppPr($pr, $repository, $branch, $sha, $base, $identity, $public)) throw new RuntimeException('github_permission');
        $set('ci', ['step' => 'ci', 'prNumber' => $pr['number'], 'url' => $pr['html_url']]);
        $deadline = time() + 2700;
        $earliestMerge = time() + 60;
        do {
            $current = editorGithubApi($repository, 'read_editor_pr', '/pulls/' . $pr['number']);
            if (!editorAppPr($current, $repository, $branch, $sha, $base, $identity, $public)) throw new RuntimeException('publish_stale');
            $checks = editorChecks(editorGithubApi($repository, 'list_editor_ci', '/actions/runs?event=pull_request&head_sha=' . $sha . '&per_page=100'), $sha, $branch);
            if ($checks['ready'] && time() >= $earliestMerge) {
                $run = $checks['run'];
                if (!is_int($run['id'] ?? null) || !is_int($run['run_attempt'] ?? null) || $run['run_attempt'] < 1)
                    throw new RuntimeException('ci_incomplete');
                $jobs = editorGithubApi($repository, 'read_editor_ci_jobs',
                    '/actions/runs/' . $run['id'] . '/attempts/' . $run['run_attempt'] . '/jobs?per_page=100');
                $set('ci', ['ciUrl' => $run['html_url']]);
                // Re-read head, base, labels and eligibility immediately before a SHA-guarded merge.
                $fresh = editorGithubApi($repository, 'read_editor_pr', '/pulls/' . $pr['number']);
                if (!editorAppPr($fresh, $repository, $branch, $sha, $base, $identity, $public)
                    || array_column($current['labels'] ?? [], 'name') !== array_column($fresh['labels'] ?? [], 'name'))
                    throw new RuntimeException('publish_stale');
                $labels = array_column($fresh['labels'] ?? [], 'name');
                if (!editorCiJobEvidence($run, $jobs, $sha, $branch, $labels))
                    throw new RuntimeException('ci_incomplete');
                $set('merging', ['step' => 'merge']);
                $merged = editorGithubApi($repository, 'merge_editor_pr', '/pulls/' . $pr['number'] . '/merge',
                    editorSquashPayload($sha, $details), 'PUT');
                if (($merged['merged'] ?? false) !== true || !preg_match('/^[a-f0-9]{40}$/D', $merged['sha'] ?? ''))
                    throw new RuntimeException('merge_blocked');
                $set('deploying', ['step' => 'deploy', 'mergeSha' => $merged['sha']]);
                break;
            }
            sleep(10);
        } while (time() < $deadline);
        if (!isset($state['mergeSha'])) throw new RuntimeException('ci_timeout');
        $deadline = time() + 1800;
        do {
            $runs = editorGithubApi($repository, 'list_editor_deploy', '/actions/workflows/deploy.yml/runs?branch=main&head_sha=' . $state['mergeSha'] . '&per_page=100');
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
        $details = ['code' => $failure['code']];
        if (($state['step'] ?? '') === 'create_pr' && $e instanceof ProductionUpdateFailure &&
            in_array($e->step, ['read_editor_pr', 'create_editor_pr', 'connect_github_app'], true)) {
            $details['retryable'] = true;
            $failure['status'] = 'failed';
        }
        if (isset($failure['failure'])) $details['failure'] = $failure['failure'];
        if ($e instanceof EditorCommandError) {
            $details['exitStatus'] = $e->exitStatus;
            if (($state['step'] ?? '') === 'pushing') $details['code'] = 'github_push_failed';
        }
        if (($state['tests'] ?? '') === 'pending') $details['tests'] = 'failed';
        if (($state['mode'] ?? 'push') === 'apply') {
            $outcome = editorRolloutOutcome($state['sha'] ?? '');
            if ($outcome !== null) $details['code'] = $outcome;
            elseif (($state['step'] ?? '') === 'build') $details['code'] = 'apply_build_failed';
        }
        $set($failure['status'], $details);
    } finally {
        @unlink($input);
        try { editorCommand(['docker', 'rm', '-f', 'editor-check-' . $id], APP_DIR); } catch (Throwable $e) {}
        if (isset($runner))
            try { editorCommand(['docker', 'image', 'rm', $runner], APP_DIR); } catch (Throwable $e) {}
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
