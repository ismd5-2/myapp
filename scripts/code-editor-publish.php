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
const EDITOR_LOG_TRUNCATED = "ISMD5_LOG_TRUNCATED\n";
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
    if (($state['status'] ?? '') === 'review_required') {
        try {
            $state = editorObserveReviewedPr($state);
        } catch (Throwable $error) {
            // Keep the last verified receipt when GitHub or the Git mirror is unavailable.
        }
    }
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
    if (strlen($name) > 500 || !preg_match('//u', $name) || preg_match('/[\\\\\x00-\x1f]/', $name)) return false;
    foreach (explode('/', $name) as $part) {
        if ($part === '' || $part === '.' || $part === '..' || strlen($part) > 180 ||
            in_array(strtolower($part), ['.git','node_modules','.history','.lock','.staging','.repository',
                '.baseline.json','.publication.json','.tools.json','.sync-conflicts.json','.editor-base.json',
                '.env'], true) ||
            (str_starts_with(strtolower($part), '.env.') && strtolower($part) !== '.env.example')) return false;
    }
    return !preg_match('~^(?:addon-data|uploads|backups|public/uploads|locales/runtime)(?:/|$)~iD', $name);
}
function editorSourceHead(): array {
    $head = editorGit(['rev-parse', 'HEAD']);
    try {
        $main = editorGit(['rev-parse', 'refs/remotes/origin/main']);
        editorGit(['merge-base', '--is-ancestor', $head, $main]);
    } catch (Throwable $error) {
        $main = $head;
    }
    return ['head' => $head, 'main' => $main];
}
function editorSource(string $sha, int $offset): array {
    $chunk = 4 * 1024 * 1024;
    $bases = editorSourceHead();
    if (!preg_match('/^[a-f0-9]{40}$/D', $sha) || !in_array($sha, $bases, true) ||
        $offset < 0 || $offset % $chunk !== 0) throw new RuntimeException('publish_stale');
    $directory = editorDir();
    $file = $directory . '/source-' . $sha . '.zip';
    $lock = fopen($directory . '/source-archive.lock', 'c');
    if (!flock($lock, LOCK_EX)) throw new RuntimeException('publish_busy');
    try {
        $metadata = is_file($file . '.json') && is_file($file) ? json_decode(file_get_contents($file . '.json'), true) : null;
        if (!$metadata) {
            $temporary = $file . '.' . bin2hex(random_bytes(8));
            $bare = $temporary . '.git';
            try {
                editorCommand(['git', 'init', '--bare', '-q', $bare], APP_DIR);
                file_put_contents($bare . '/objects/info/alternates',
                    editorGit(['rev-parse', '--path-format=absolute', '--git-path', 'objects']) . "\n");
                // The editor uses the Git tree, including tracked files omitted from release archives.
                file_put_contents($bare . '/info/attributes', "* -export-ignore -export-subst\n");
                editorCommand(['git', '--git-dir=' . $bare, 'archive', '--format=zip', '--output=' . $temporary, $sha],
                    APP_DIR, 120);
                chmod($temporary, 0600);
                $metadata = ['sha' => $sha, 'size' => filesize($temporary), 'digest' => hash_file('sha256', $temporary)];
                if ($metadata['size'] > 512 * 1024 * 1024) throw new RuntimeException('publish_limit');
                rename($temporary, $file);
                editorWrite($file . '.json', $metadata);
            } finally {
                @unlink($temporary);
                if (is_dir($bare)) editorCommand(['rm', '-rf', '--', $bare], APP_DIR);
            }
            foreach (glob($directory . '/source-*.zip') ?: [] as $previous) {
                if (!preg_match('/^source-([a-f0-9]{40})\.zip$/D', basename($previous), $matched) ||
                    in_array($matched[1], $bases, true)) continue;
                @unlink($previous);
                @unlink($previous . '.json');
            }
        }
        if ($offset >= $metadata['size']) throw new RuntimeException('publish_path');
        $bytes = file_get_contents($file, false, null, $offset, $chunk);
        if ($bytes === false || strlen($bytes) !== min($chunk, $metadata['size'] - $offset))
            throw new RuntimeException('publish_stale');
        return $metadata + ['offset' => $offset, 'data' => base64_encode($bytes)];
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}
function editorFiles(array $input, ?string $base = null): array {
    $files = $input['files'] ?? null;
    $unlimited = ($input['unlimited'] ?? false) === true;
    if (!is_array($files) || count($files) < 1 || (!$unlimited && count($files) > 100)) throw new RuntimeException('publish_limit');
    $seen = []; $total = 0;
    foreach ($files as $file) {
        $name = $file['path'] ?? '';
        if (!array_key_exists('beforeHash', $file) || !is_string($name) || !editorPath($name) || isset($seen[$name]) ||
            (!is_null($file['beforeHash'] ?? null) && !preg_match('/^[a-f0-9]{64}$/D', $file['beforeHash'])) ||
            (isset($file['mode']) && !in_array($file['mode'], ['100644', '100755'], true)))
            throw new RuntimeException('publish_path');
        $seen[$name] = true;
        if (!array_key_exists('base64', $file)) throw new RuntimeException('publish_path');
        if ($file['base64'] === null) {
            if (empty($file['beforeHash'])) throw new RuntimeException('publish_path');
            continue;
        }
        if (!is_string($file['base64'])) throw new RuntimeException('publish_path');
        $bytes = base64_decode($file['base64'], true);
        if ($bytes === false || base64_encode($bytes) !== $file['base64'] || (!$unlimited && strlen($bytes) > 12582912))
            throw new RuntimeException('publish_limit');
        $total += strlen($bytes);
        if (!$unlimited && $total > 12582912) throw new RuntimeException('publish_limit');
        $pattern = '~-----BEGIN [^-\r\n]*PRIVATE KEY-----|\bsk-[a-zA-Z0-9_-]{12,}|\b(?:github_pat_|gh[pousr]_)[a-zA-Z0-9_]{20,}~';
        if (preg_match_all($pattern, $bytes, $matches)) {
            $previous = [];
            if ($base !== null && $file['beforeHash'] !== null) {
                $original = editorGit(['show', $base . ':' . $name]);
                preg_match_all($pattern, $original, $prior);
                $previous = $prior[0];
            }
            if (array_diff($matches[0], $previous)) throw new RuntimeException('publish_secret');
        }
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
function editorObserveReviewedPr(array $state): array {
    require_once __DIR__ . '/production-app.php';
    $source = releaseEvidenceSource();
    $repository = $source['repository'];
    if ($repository !== ($state['repository'] ?? null) || !is_int($state['prNumber'] ?? null) ||
        ($state['repositoryId'] ?? PRODUCTION_REPOSITORY_ID) !== $source['repositoryId']) return $state;
    $pr = editorGithubApi($repository, 'read_editor_pr', '/pulls/' . $state['prNumber'], source: $source);
    if (($pr['head']['sha'] ?? '') !== ($state['sha'] ?? '') ||
        ($pr['head']['ref'] ?? '') !== ($state['branch'] ?? '') ||
        ($pr['base']['ref'] ?? '') !== 'main' || ($pr['base']['repo']['full_name'] ?? '') !== $repository ||
        ($pr['base']['repo']['id'] ?? null) !== $source['repositoryId'] ||
        ($pr['head']['repo']['id'] ?? null) !== $source['repositoryId'] ||
        ($pr['user']['id'] ?? null) !== ($state['botId'] ?? -1) || ($pr['state'] ?? '') !== 'closed') return $state;
    if (($pr['merged'] ?? false) !== true) {
        $state['status'] = 'review_closed';
    } else {
        $merge = $pr['merge_commit_sha'] ?? '';
        if (!preg_match('/^[a-f0-9]{40}$/D', $merge)) return $state;
        editorGit(['merge-base', '--is-ancestor', $merge, editorSourceHead()['main']]);
        $state['status'] = 'review_merged';
        $state['mergeSha'] = $merge;
    }
    $state['updatedAt'] = gmdate('c');
    editorWrite(editorDir() . '/' . $state['id'] . '.json', $state);
    return $state;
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
    $args = ['-c', 'user.name=ISMD5 Code Editor', '-c', 'user.email=editor@localhost',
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
function editorGithubToken(bool $workflows = false, ?array $source = null): string {
    static $tokens = [], $refreshAt = [];
    $current = releaseEvidenceSource();
    $source ??= $current;
    if ($source !== $current || $source['repositoryId'] < 1)
        throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);
    $id = $source['repositoryId'];
    if ($id !== PRODUCTION_REPOSITORY_ID) {
        require_once __DIR__ . '/production-app.php';
        productionRequireActiveSourceApproval($source);
    }
    $scope = $workflows ? 'workflows' : 'contents';
    if (time() >= ($refreshAt[$id][$scope] ?? 0)) {
        try {
            $permissions = ['contents' => 'write', 'pull_requests' => 'write', 'actions' => 'read'];
            if ($workflows) $permissions['workflows'] = 'write';
            $tokens[$id][$scope] = productionInstallationToken($permissions, $id);
        } catch (ProductionUpdateFailure $error) {
            if ($error->getCode() === 422) throw new RuntimeException('github_app_permissions', 422, $error);
            throw $error;
        }
        // GitHub installation tokens last an hour. CI plus deploy can take longer.
        $refreshAt[$id][$scope] = time() + 3000;
    }
    return $tokens[$id][$scope];
}

function editorGithubContext(?string $expectedRepository = null, ?int $expectedRepositoryId = null,
                             ?int $expectedRevision = null): array {
    require_once __DIR__ . '/production-app.php';
    $source = releaseEvidenceSource();
    $repository = $source['repository'];
    if ($expectedRepository !== null && $expectedRepository !== $repository)
        throw new ProductionUpdateFailure('verify_repository', 'repository_name_mismatch', 409);
    if ($expectedRepositoryId !== null && $source['repositoryId'] !== $expectedRepositoryId)
        throw new ProductionUpdateFailure('verify_repository', 'repository_id_mismatch', 409);
    if ($expectedRevision !== null && ($source['revision'] ?? null) !== $expectedRevision)
        throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);
    $credentials = productionAppCredentials();
    if ($credentials === [])
        throw new ProductionUpdateFailure('connect_github_app', 'github_app_required', 422);
    $identity = productionAppInspect($credentials, required: ['contents', 'pull_requests'], source: $source);
    if (!in_array($identity['permissions']['actions'] ?? '', ['read', 'write'], true))
        throw new ProductionUpdateFailure('verify_github_installation', 'github_app_permissions_missing', 403);
    if ($identity['repository'] !== $repository)
        throw new ProductionUpdateFailure('verify_repository', 'repository_name_mismatch', 409);
    $public = productionRequireRepository(editorGithubApi($repository, 'verify_repository', '', source: $source), $repository, source: $source);
    return [$repository, $identity, $public, $source];
}

function editorGithubApi(string $repository, string $step, string $path, ?array $body = null, ?string $method = null,
                         ?array $source = null): array {
    $source ??= releaseEvidenceSource();
    if ($source['repository'] !== $repository)
        throw new ProductionUpdateFailure('verify_repository', 'repository_name_mismatch', 409);
    return productionAppRequest($step, editorGithubToken(source: $source), $method ?? ($body === null ? 'GET' : 'POST'),
        productionRepoPath($repository) . $path, $body);
}

function editorGithubCheckMain(string $repository, string $base, ?array $source = null): void {
    $ref = editorGithubApi($repository, 'read_editor_main', '/git/ref/heads/main', source: $source);
    if (($ref['ref'] ?? null) !== 'refs/heads/main' || ($ref['object']['sha'] ?? null) !== $base)
        throw new RuntimeException('publish_main_changed');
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
        [ "$path" = "$ISMD5_EDITOR_GITHUB_PATH" ] || return 0
    printf 'username=x-access-token\npassword=%s\n\n' "$ISMD5_EDITOR_GITHUB_TOKEN"
}; f
CREDENTIAL;
    $environment = array_replace(getenv(), [
        'GIT_ASKPASS' => '/bin/false',
        'GIT_TERMINAL_PROMPT' => '0',
        'GIT_CONFIG_GLOBAL' => '/dev/null',
        'GIT_CONFIG_NOSYSTEM' => '1',
        'GIT_TRACE_CURL' => '0',
        'GIT_CURL_VERBOSE' => '0',
        'ISMD5_EDITOR_GITHUB_PATH' => $repository . '.git',
        'ISMD5_EDITOR_GITHUB_TOKEN' => $token,
    ]);
    editorCommand(['git', '-c', 'core.hooksPath=/dev/null', '-c', 'credential.helper=',
        '-c', 'credential.helper=' . $helper, '-c', 'credential.useHttpPath=true', '-c', 'http.followRedirects=false',
        'push', 'https://github.com/' . $repository . '.git', 'HEAD:refs/heads/editor/' . $id], $tree, 90,
        editorDir() . '/' . $id . '.push.log', environment: $environment);
}

function editorAppPr(array $pr, string $repository, string $branch, string $sha, string $base, array $identity, bool $public = false): bool {
    $id = $identity['repositoryId'] ?? 0;
    return is_int($id) && $id > 0 && is_int($identity['botId'] ?? null) && ($pr['user']['id'] ?? null) === $identity['botId']
        && is_string($identity['botLogin'] ?? null) && str_ends_with($identity['botLogin'], '[bot]')
        && ($pr['user']['login'] ?? null) === $identity['botLogin'] && ($pr['user']['type'] ?? '') === 'Bot'
        && preg_match('~^editor/[a-f0-9]{24}$~D', $branch)
        && ($pr['head']['ref'] ?? '') === $branch && ($pr['base']['ref'] ?? '') === 'main'
        && ($pr['head']['sha'] ?? '') === $sha && ($pr['base']['sha'] ?? '') === $base
        && ($pr['head']['repo']['id'] ?? null) === $id && ($pr['base']['repo']['id'] ?? null) === $id
        && ($pr['head']['repo']['private'] ?? null) === !$public
        && ($pr['base']['repo']['private'] ?? null) === !$public
        && ($pr['head']['repo']['full_name'] ?? '') === $repository && ($pr['base']['repo']['full_name'] ?? '') === $repository
        && ($pr['state'] ?? '') === 'open' && ($pr['draft'] ?? true) === false;
}

function editorOpenPr(string $repository, string $branch, string $sha, string $base, array $identity, bool $public,
                      ?callable $api = null, ?array $details = null, bool $review = false): array {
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
        'body' => $details['commitDescription'] ?? ($review
            ? 'Offline source checks passed. Verify the changed release controls using the repository review and merge rules.'
            : 'User submitted saved source changes using Push GitHub. Offline source checks passed. Wait for exact-head GitHub CI before automatic merge; production uses the existing main deployment pipeline. No Full CI requested.'),
    ]);
}
function editorChecks(array $data, string $sha, ?string $verifiedEditorBranch = null, ?int $repositoryId = null): array {
    if (($data['total_count'] ?? 0) !== count($data['workflow_runs'] ?? []) || count($data['workflow_runs'] ?? []) > 100)
        throw new RuntimeException('ci_incomplete');
    $latest = [];
    foreach ($data['workflow_runs'] ?? [] as $run) {
        if (($run['head_sha'] ?? '') !== $sha || ($run['event'] ?? '') !== 'pull_request') continue;
        if ($repositoryId !== null && ($run['repository']['id'] ?? null) !== $repositoryId) throw new RuntimeException('ci_incomplete');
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
function editorDeployment(array $data, string $sha, ?int $repositoryId = null): ?array {
    if (($data['total_count'] ?? 0) !== count($data['workflow_runs'] ?? []))
        throw new RuntimeException('deploy_failed');
    $latest = null;
    foreach ($data['workflow_runs'] ?? [] as $run) {
        if (($run['head_sha'] ?? '') !== $sha || ($run['head_branch'] ?? '') !== 'main') continue;
        if ($repositoryId !== null && ($run['repository']['id'] ?? null) !== $repositoryId) throw new RuntimeException('deploy_failed');
        // A cancelled CI can emit a skipped deployment before its replacement completes.
        if (in_array($run['conclusion'] ?? '', ['skipped', 'cancelled'], true)) continue;
        if (!$latest || $run['id'] > $latest['id']) $latest = $run;
    }
    if (!$latest || ($latest['status'] ?? '') !== 'completed') return null;
    if (($latest['conclusion'] ?? '') !== 'success') throw new RuntimeException('deploy_failed');
    return $latest;
}
function editorNoAppChangeReceipt(array $receipt, array $run, string $sha, string $repository, int $repositoryId = PRODUCTION_REPOSITORY_ID): bool {
    return ($receipt['version'] ?? null) === 1
        && ($receipt['repositoryId'] ?? null) === $repositoryId
        && ($receipt['environment'] ?? '') === 'production'
        && ($receipt['repository'] ?? '') === $repository
        && ($receipt['phase'] ?? '') === 'no_app_changes'
        && ($receipt['deploymentPerformed'] ?? null) === false
        && ($receipt['sha'] ?? '') === $sha && ($receipt['targetSha'] ?? '') === $sha
        && ($receipt['runId'] ?? null) === $run['id']
        && ($receipt['attempt'] ?? null) === $run['run_attempt']
        && ($receipt['runtime']['state'] ?? '') === 'VERIFIED'
        && ($receipt['runtime']['deployedSha'] ?? '') === ($receipt['baselineSha'] ?? null)
        && preg_match('/^[a-f0-9]{40}$/D', $receipt['baselineSha'] ?? '');
}
function editorNoAppChange(array $run, string $sha, string $repository, int $repositoryId): bool {
    $id = $run['id'] ?? null; $attempt = $run['run_attempt'] ?? null;
    if (!is_int($id) || $id < 1 || !is_int($attempt) || $attempt < 1) return false;
    $file = STATE_DIR . '/production/runs/' . $id . '-' . $attempt . '.json';
    if (is_link($file) || !is_file($file) || fileowner($file) !== 0 || (fileperms($file) & 0077)) return false;
    $receipt = json_decode((string) file_get_contents($file, false, null, 0, 65536), true);
    return is_array($receipt) && editorNoAppChangeReceipt($receipt, $run, $sha, $repository, $repositoryId);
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
            if (array_key_exists('source', $decoded)) {
                require_once __DIR__ . '/production-updates.php';
                $verified = productionSourceIdentity(releaseEvidenceSource());
                foreach (['repositoryId', 'repository', 'generation'] as $field) {
                    if (($decoded['source'][$field] ?? null) !== $verified[$field]) throw new RuntimeException('publish_stale');
                }
            }
            $files = editorFiles($decoded, $sha);
            if ($mode !== 'check' && editorChangesReleaseGate(array_column($files, 'path')) &&
                ($decoded['unlimited'] ?? false) !== true) throw new RuntimeException('publish_release_admin');
            if ($mode === 'push' && ($details = editorCommitDetails($decoded)) !== null) {
                $decoded = array_replace($decoded, $details);
                $state['customCommit'] = true;
            }
            if ($mode === 'push') {
                $source = releaseEvidenceSource();
                $state['repository'] = $source['repository'];
                $state['repositoryId'] = $source['repositoryId'];
                $state['sourceRevision'] = $source['revision'] ?? null;
            }
            if (in_array($mode, ['apply', 'check'], true)) {
                if (!is_bool($decoded['runTests'] ?? null) || !preg_match('/^[a-f0-9]{40}$/D', $decoded['runtimeSha'] ?? '')
                    || !preg_match('/^[a-f0-9]{24}$/D', $decoded['owner'] ?? '')) throw new RuntimeException('publish_path');
                $decoded['runTests'] = true;
                $state['tests'] = 'pending';
            }
        } catch (Throwable $e) {
            $code = in_array($e->getMessage(), ['publish_limit','publish_path','publish_secret','publish_commit_details','publish_release_admin'], true)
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
function editorApply(string $tree, array $files, bool $atomic = false): void {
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
        else {
            $mode = $file['mode'] ?? (is_executable($target) ? '100755' : '100644');
            $destination = $atomic ? tempnam($parent, '.preview-') : $target;
            if ($destination === false) throw new RuntimeException('publish_stage_write');
            try {
                if (file_put_contents($destination, base64_decode($file['base64'], true)) === false ||
                    !chmod($destination, $mode === '100755' ? 0755 : 0644) ||
                    ($atomic && !rename($destination, $target))) throw new RuntimeException('publish_stage_write');
            } finally {
                if ($atomic && is_file($destination)) unlink($destination);
            }
        }
    }
}
function editorStage(string $tree, array $files): void {
    foreach ($files as $file) {
        $name = $file['path'];
        if ($file['base64'] === null) {
            editorGit(['--literal-pathspecs', 'update-index', '--force-remove', '--', $name], $tree);
        } else {
            $blob = editorGit(['hash-object', '-w', '--no-filters', '--', $name], $tree);
            $mode = is_executable($tree . '/' . $name) ? '100755' : '100644';
            editorGit(['update-index', '--add', '--cacheinfo', $mode, $blob, $name], $tree);
        }
    }
}
function editorPendingPaths(array $paths): array {
    // The hosted source release installs these files outside the application image.
    // Keep the helper names aligned with HELPERS in scripts/ci/aws-source-release.py.
    $hostFiles = ['deploy.sh', 'scripts/verify-release-ci.php', 'scripts/system-ci.php',
        'scripts/production-updates.php', 'scripts/production-provision.php', 'scripts/production-app.php',
        'scripts/production-profiles.php', 'scripts/ismd5-profile-cleanup.service', 'scripts/ismd5-profile-cleanup.timer',
        'scripts/load-balancer-agent.php', 'scripts/lb-a.php', 'scripts/verify-release-evidence.php',
        'scripts/admin-staging-runtime.cjs', 'scripts/admin-operations-agent.php', 'scripts/admin-operations-source.php',
        'scripts/code-editor-tools.php', 'scripts/code-editor-publish.php',
        'scripts/code-editor-preview.php', 'scripts/code-editor-preview-setup.php', 'scripts/code-editor-preview-gateway.cjs', 'scripts/admin-assistant-patch.php',
        'scripts/admin-assistant-actions.php', 'scripts/admin-assistant-status.php', 'scripts/release-scope.php',
        'scripts/update-notes.php', 'scripts/update-agent.php', 'scripts/vps-host-common.php',
        'scripts/vps-primary-state.php', 'scripts/vps-primary-agent.php', 'scripts/vps-node-agent.php',
        'scripts/nginx-manager-host.py', 'scripts/admin-disk-usage.py'];
    return array_values(array_filter($paths, static fn($path) =>
        in_array($path, $hostFiles, true) ||
        preg_match('~^(?:\.github/|android/|ops/|deploy/|error-pages/|test/|scripts/ci/|docker-compose[^/]*\.ya?ml$)~iD', $path)));
}
function editorNeedsWorkflowWrite(array $paths): bool {
    foreach ($paths as $path) if (str_starts_with($path, '.github/workflows/')) return true;
    return false;
}
function editorChangesReleaseGate(array $paths): bool {
    foreach ($paths as $path) {
        if (preg_match('~^(?:\.github/|scripts/|test/|ops/|deploy/|Dockerfile$|deploy\.sh$|\.dockerignore$|docker-compose[^/]*\.ya?ml$)~iD', $path))
            return true;
    }
    return false;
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
    $known = ['publish_limit','publish_path','publish_secret','publish_stale','publish_main_changed','publish_commit_details','ci_failed','ci_incomplete',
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
            [$repository, $identity, $public, $source] = editorGithubContext($state['repository'],
                $state['repositoryId'] ?? PRODUCTION_REPOSITORY_ID, $state['sourceRevision'] ?? null);
            editorGithubCheckMain($repository, $base, $source);
            $sha = $state['sha'];
            $ref = editorGithubApi($repository, 'read_editor_branch', '/git/ref/heads/' . $branch, source: $source);
            if (($ref['ref'] ?? '') !== 'refs/heads/' . $branch || ($ref['object']['sha'] ?? '') !== $sha)
                throw new RuntimeException('publish_stale');
            if (($state['customCommit'] ?? false) === true) {
                $parts = explode("\n\n", editorGit(['show', '-s', '--encoding=UTF-8', '--format=%B', $sha]), 2);
                $details = editorCommitDetails(['commitMessage' => $parts[0], 'commitDescription' => $parts[1] ?? '']);
            }
        } else {
            $set('checking', ['step' => ($state['mode'] ?? 'push') === 'push' ? 'github_app' : 'preparing']);
            $submission = json_decode((string) file_get_contents($input), true, 512, JSON_THROW_ON_ERROR);
            $files = editorFiles($submission, $base);
            $mode = $state['mode'] ?? 'push';
            if ($mode === 'push') $details = editorCommitDetails($submission);
            $apply = $mode === 'apply';
            $paths = array_column($files, 'path');
            $pendingFiles = $apply ? editorPendingPaths($paths) : [];
            $rollout = $apply && count($pendingFiles) < count($paths);
            // Receipts queued by an older host must also pass checks before applying.
            if ($apply && ($submission['runTests'] ?? null) !== true) {
                $submission['runTests'] = true;
                editorWrite($input, $submission);
                $set('checking', ['tests' => 'pending']);
            }
            $previousMask = umask(0022);
            try {
                if ($mode !== 'push') {
                    $sources = editorSourceHead();
                    if (!in_array($base, $sources, true) || ($rollout && $sources['head'] !== $base))
                        throw new RuntimeException('publish_stale');
                    editorGit(['worktree', 'add', '--detach', $tree, $base]);
                } else {
                    [$repository, $identity, $public, $source] = editorGithubContext(
                        $submission['repository'] ?? $state['repository'] ?? null, $state['repositoryId'] ?? PRODUCTION_REPOSITORY_ID,
                        $state['sourceRevision'] ?? null);
                    $set('checking', ['step' => 'source_base']);
                    editorGithubCheckMain($repository, $base, $source);
                    $set('checking', ['step' => 'preparing', 'repository' => $repository,
                        'repositoryId' => $source['repositoryId'], 'sourceRevision' => $source['revision'] ?? null, 'branch' => $branch]);
                    editorGit(['worktree', 'add', '-b', $branch, $tree, $base]);
                }
                editorApply($tree, $files);
                editorStage($tree, $files);
            } finally { umask($previousMask); }
            editorGit(['diff', '--cached', '--check'], $tree);
            editorCommit($tree, $id, $details);
            $sha = editorGit(['rev-parse', 'HEAD'], $tree);
            $set('checking', ['sha' => $sha, 'pendingFiles' => $pendingFiles,
                'reviewGateFiles' => $mode === 'push' && (editorChangesReleaseGate($paths) || ($submission['requireReview'] ?? false) === true)]);
            $set('checking', ['step' => 'runner']);
            // Candidate tests cannot access host GitHub/SSH credentials, network, Docker socket or production writes.
            $runner = 'ismd5-editor-checks:' . $id;
            $runnerDir = editorDir() . '/runner-' . $id;
            mkdir($runnerDir, 0700, true);
            $dependencyRef = $sha;
            foreach (['package.json', 'package-lock.json'] as $name)
                file_put_contents($runnerDir . '/' . $name, editorGit(['show', $dependencyRef . ':' . $name], $tree) . "\n");
            file_put_contents($runnerDir . '/Dockerfile', "FROM " . EDITOR_CHECKS_IMAGE . "\n"
                . "RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git python3 jq php-cli php-curl php-mbstring php-xml python3-yaml openssl libzstd1 curl iproute2 openssh-client procps rsync unzip "
                . "&& rm -rf /var/lib/apt/lists/*\n"
                . "RUN install -d -o node -g node /app\nWORKDIR /app\n"
                . "COPY --chown=node:node --chmod=0644 package.json package-lock.json ./\n"
                . "USER node\nRUN npm ci --include=dev --ignore-scripts --no-audit\n");
            editorCommand(['docker', 'build', '--progress=plain', '--memory=512m', '-t', $runner, $runnerDir], APP_DIR, 600,
                          editorDir() . '/' . $id . '.runner.log');
            $trusted = $runnerDir . '/trusted';
            // The Docker user needs read access within this mount. The parent stays private on the host.
            mkdir($trusted, 0755);
            chmod($trusted, 0755);
            editorGit(['archive', '--format=tar', '--output=' . $runnerDir . '/trusted.tar', $base,
                'scripts', 'test', 'ops', '.github']);
            editorCommand(['tar', '-xpf', $runnerDir . '/trusted.tar', '-C', $trusted], APP_DIR, 90);
            $set('checking', ['step' => 'checks']);
            $syntax = <<<'PYTHON'
import ast, os, pathlib, subprocess, yaml
for name in os.environ["CI_CHANGED_FILES"].splitlines():
    file = pathlib.Path(name)
    if not file.is_file():
        continue
    suffix = file.suffix.lower()
    if suffix in (".yaml", ".yml") and (name.startswith(".github/") or file.name.startswith("docker-compose")):
        if not isinstance(yaml.safe_load(file.read_text()), dict):
            raise ValueError("Expected YAML mapping: " + name)
    elif suffix == ".py":
        ast.parse(file.read_bytes(), filename=name)
    elif suffix == ".php":
        subprocess.run(["php", "-n", "-l", str(file.resolve())], check=True)
    elif suffix in (".js", ".cjs", ".mjs") and name.startswith(("scripts/", "test/")):
        subprocess.run(["node", "--check", str(file.resolve())], check=True)
PYTHON;
            $script = 'set -eu; test "$(id -u)" = 1000; test ! -S /var/run/docker.sock; test ! -e /run/secrets/system_update_key; test ! -e /www/server/app-update/github-token; '
                . 'cp -R /source/. /candidate/; rm -f /candidate/.git; cd /candidate; '
                . 'python3 -c "$EDITOR_CHECK_SYNTAX"; '
                . 'for tools in scripts test ops .github; do rm -rf -- "$tools"; cp -R "/trusted/$tools" "$tools"; done; '
                . 'mkdir node_modules; '
                . 'for dependency in /app/node_modules/* /app/node_modules/.bin; do ln -s "$dependency" node_modules/; done; '
                . 'git init -q; git config user.name Fixture; git config user.email fixture@localhost; echo node_modules >> .git/info/exclude; git add -A; git commit -qm snapshot; '
                . 'node scripts/ci-fast.js';
            editorCommand(['docker', 'run', '--rm', '--name', 'editor-check-' . $id,
                '--log-driver=none', '--network=none', '--read-only', '--user=1000:1000', '--cap-drop=ALL',
                '--security-opt=no-new-privileges', '--pids-limit=192', '--memory=1024m', '--cpus=1',
                '--tmpfs', '/candidate:rw,exec,nosuid,nodev,size=512m,uid=1000,gid=1000',
                '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=768m,uid=1000,gid=1000',
                '-v', $tree . ':/source:ro', '-v', $trusted . ':/trusted:ro', '-e', 'EDITOR_CHECK_SYNTAX=' . $syntax,
                '-e', 'NODE_ENV=test', '-e', 'CACHE_DRIVER=memory',
                '-e', 'CI=true', '-e', 'ISMD5_TEST_CONCURRENCY=2',
                '-e', 'ISMD5_EDITOR_CHECK_PHASES=1',
                '-e', 'ISMD5_EDITOR_REQUIRE_TESTS=1',
                '-e', 'CI_CHANGED_FILES=' . implode("\n", $paths),
                '-e', 'JWT_SECRET=ci-only-long-random-secret-value-not-for-production',
                '-e', 'TOTP_ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
                '-e', 'APP_NAME=Test Application', '-e', 'APP_URL=http://localhost:3000',
                '--entrypoint', 'sh', $runner, '-c', $script], APP_DIR, 900, editorDir() . '/' . $id . '.checks.log',
                switchPhase: function (string $line) use ($id, $set, &$state): ?string {
                    if (($state['step'] ?? '') !== 'checks' || $line !== 'ISMD5_EDITOR_CHECK_PHASE tests') return null;
                    $set('checking', ['step' => 'tests']);
                    return editorDir() . '/' . $id . '.tests.log';
                });
            if ($state['step'] !== 'tests') throw new RuntimeException('ci_incomplete');
            if ($mode !== 'push') $set('checking', ['tests' => 'passed']);
            if ($mode === 'check' || ($apply && !$rollout)) {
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
            editorGithubCheckMain($repository, $base, $source);
            $token = editorGithubToken(editorNeedsWorkflowWrite($paths), $source);
            editorPush($tree, $id, $repository, $token);
            unset($token);
        }
        $set('pushing', ['step' => 'create_pr']);
        $github = static fn (string $repo, string $step, string $path, ?array $body = null, ?string $method = null): array =>
            editorGithubApi($repo, $step, $path, $body, $method, $source);
        $pr = editorOpenPr($repository, $branch, $sha, $base, $identity, $public, $github, details: $details,
            review: ($state['reviewGateFiles'] ?? false) === true);
        if (!is_int($pr['number'] ?? null) || !editorAppPr($pr, $repository, $branch, $sha, $base, $identity, $public)) throw new RuntimeException('github_permission');
        if (($state['reviewGateFiles'] ?? false) === true) {
            // A changed workflow or gate cannot authorize its own automatic merge.
            $set('review_required', ['step' => 'create_pr', 'prNumber' => $pr['number'], 'url' => $pr['html_url'],
                'botId' => $identity['botId']]);
            return;
        }
        $set('ci', ['step' => 'ci', 'prNumber' => $pr['number'], 'url' => $pr['html_url']]);
        $deadline = time() + 2700;
        $earliestMerge = time() + 60;
        do {
            $current = $github($repository, 'read_editor_pr', '/pulls/' . $pr['number']);
            if (!editorAppPr($current, $repository, $branch, $sha, $base, $identity, $public)) throw new RuntimeException('publish_stale');
            $checks = editorChecks($github($repository, 'list_editor_ci', '/actions/runs?event=pull_request&head_sha=' . $sha . '&per_page=100'),
                $sha, $branch, $source['repositoryId']);
            if ($checks['ready'] && time() >= $earliestMerge) {
                $run = $checks['run'];
                if (!is_int($run['id'] ?? null) || !is_int($run['run_attempt'] ?? null) || $run['run_attempt'] < 1)
                    throw new RuntimeException('ci_incomplete');
                $jobs = $github($repository, 'read_editor_ci_jobs',
                    '/actions/runs/' . $run['id'] . '/attempts/' . $run['run_attempt'] . '/jobs?per_page=100');
                $set('ci', ['ciUrl' => $run['html_url']]);
                // Re-read head, base, labels and eligibility immediately before a SHA-guarded merge.
                $fresh = $github($repository, 'read_editor_pr', '/pulls/' . $pr['number']);
                if (!editorAppPr($fresh, $repository, $branch, $sha, $base, $identity, $public)
                    || array_column($current['labels'] ?? [], 'name') !== array_column($fresh['labels'] ?? [], 'name'))
                    throw new RuntimeException('publish_stale');
                $labels = array_column($fresh['labels'] ?? [], 'name');
                if (!editorCiJobEvidence($run, $jobs, $sha, $branch, $labels))
                    throw new RuntimeException('ci_incomplete');
                $set('merging', ['step' => 'merge']);
                $merged = $github($repository, 'merge_editor_pr', '/pulls/' . $pr['number'] . '/merge',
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
            $runs = $github($repository, 'list_editor_deploy', '/actions/workflows/deploy.yml/runs?branch=main&head_sha=' . $state['mergeSha'] . '&per_page=100');
            if (($run = editorDeployment($runs, $state['mergeSha'], $source['repositoryId'])) !== null) {
                if (editorNoAppChange($run, $state['mergeSha'], $repository, $source['repositoryId'])) {
                    $set('published'); break;
                }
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
        if (!in_array($state['status'] ?? '', ['deployed', 'published'], true)) throw new RuntimeException('deploy_timeout');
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
            try { editorCommand(['rm', '-rf', '--', $runnerDir], APP_DIR, 90); } catch (Throwable $e) {}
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
