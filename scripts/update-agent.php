<?php
declare(strict_types=1);

const APP_DIR = '/www/wwwroot/quangit.pro';
require_once __DIR__ . '/verify-release-ci.php';
const RUNTIME_DIR = '/www/server/app-update';
const STATE_DIR = '/www/backup/app-updates';
const STATE_FILE = STATE_DIR . '/current.json';
const HISTORY_FILE = STATE_DIR . '/history.jsonl';
require_once __DIR__ . '/system-ci.php';
require_once __DIR__ . '/release-scope.php';
require_once __DIR__ . '/update-notes.php';
putenv('UPDATE_GITHUB_REPOSITORY=' . releaseEvidenceRepository(true));

if (!is_dir(STATE_DIR)) {
    mkdir(STATE_DIR, 0700, true);
}

function outputJson(array $value, int $exitCode = 0): void
{
    echo json_encode($value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) . PHP_EOL;
    exit($exitCode);
}

function writeJson(string $file, array $value): void
{
    $data = json_encode($value, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR) . PHP_EOL;
    $temporary = tempnam(dirname($file), '.job-');
    if ($temporary === false) throw new RuntimeException('state_unwritable');
    try {
        if (file_put_contents($temporary, $data) !== strlen($data) || !rename($temporary, $file)) {
            throw new RuntimeException('state_unwritable');
        }
    } finally {
        if (is_file($temporary)) unlink($temporary);
    }
}

function readJson(string $file): ?array
{
    if (!is_file($file)) {
        return null;
    }
    $value = json_decode((string) file_get_contents($file), true);
    return is_array($value) ? $value : null;
}

function command(array $parts, ?string &$stderr = null): string
{
    $escaped = array_map('escapeshellarg', $parts);
    $cmd = 'cd ' . escapeshellarg(APP_DIR) . ' && ' . implode(' ', $escaped) . ' 2>&1';
    $lines = [];
    $code = 0;
    exec($cmd, $lines, $code);
    $result = trim(implode(PHP_EOL, $lines));
    if ($code !== 0) {
        $stderr = $result;
        throw new RuntimeException($result !== '' ? $result : 'command_failed');
    }
    return $result;
}

function updateRuntimeSha(bool $includeSource = false): string
{
    $compose = ['docker', 'compose'];
    if (explode('.', gethostname() ?: '')[0] === 'ip-172-31-31-107') {
        array_push($compose, '-p', 'quangitpro', '-f', '/srv/quangit-production-candidate/compose.json',
            '--profile', 'cutover', '--profile', 'worker');
    }
    $probe = $includeSource
        ? 'process.stdout.write(JSON.stringify(require("./services/releaseIdentity").current()))'
        : 'process.stdout.write(require("./services/releaseIdentity").current().releaseSha)';
    return command(array_merge($compose, ['exec', '-T', 'app', 'node', '-e', $probe]));
}

function git(array $args): string
{
    array_unshift($args, 'git');
    return command($args);
}

function versionAt(string $ref): string
{
    try {
        $package = json_decode(git(['show', $ref . ':package.json']), true);
        return is_array($package) ? (string) ($package['version'] ?? '') : '';
    } catch (Throwable $error) {
        return '';
    }
}

function commitInfo(string $ref): array
{
    $raw = git(['show', '-s', '--format=%H%x1f%h%x1f%s%x1f%cI', $ref]);
    $parts = explode(chr(31), $raw);
    return [
        'sha' => $parts[0] ?? '',
        'short' => $parts[1] ?? '',
        'subject' => $parts[2] ?? '',
        'date' => $parts[3] ?? ''
    ];
}

function logRange(string $range, int $limit = 20, bool $firstParent = false): array
{
    try {
        $raw = git(['log', ...($firstParent ? ['--first-parent'] : []), '--format=%H%x1f%h%x1f%s%x1f%cI', '-n', (string) $limit, $range]);
    } catch (Throwable $error) {
        return [];
    }
    if ($raw === '') {
        return [];
    }
    $items = [];
    foreach (preg_split('/\R/', $raw) ?: [] as $line) {
        $parts = explode(chr(31), $line);
        $items[] = [
            'sha' => $parts[0] ?? '',
            'short' => $parts[1] ?? '',
            'subject' => $parts[2] ?? '',
            'date' => $parts[3] ?? ''
        ];
    }
    return $items;
}

function history(int $limit = 20): array
{
    if (!is_file(HISTORY_FILE)) {
        return [];
    }
    $lines = preg_split('/\R/', trim((string) file_get_contents(HISTORY_FILE))) ?: [];
    $lines = array_values(array_filter($lines, static fn ($line) => $line !== ''));
    $lines = array_reverse(array_slice($lines, -$limit));
    $items = [];
    foreach ($lines as $line) {
        $item = json_decode($line, true);
        if (is_array($item)) {
            $items[] = $item;
        }
    }
    return $items;
}

function tailFile(string $file, int $maxLines = 60): string
{
    if (!is_file($file)) {
        return '';
    }
    $content = (string) file_get_contents($file);
    $lines = preg_split('/\R/', $content) ?: [];
    $tail = implode(PHP_EOL, array_slice($lines, -$maxLines));
    return substr($tail, -32000);
}

function refreshState(): ?array
{
    $state = readJson(STATE_FILE);
    if (!$state) {
        return null;
    }
    $state['log'] = tailFile((string) ($state['logFile'] ?? ''));
    if (in_array($state['status'] ?? '', ['queued', 'running'], true)) {
        $progress = (int) ($state['progress'] ?? 5);
        if (preg_match_all('/\[(\d)\/8\]/', $state['log'], $matches) && !empty($matches[1])) {
            $step = (int) end($matches[1]);
            $progress = max($progress, min(92, $step * 11));
        }
        $state['progress'] = $progress;
    }
    return $state;
}

function fetchMain(): void
{
    git(['fetch', 'origin', 'main', '--quiet']);
}

function isAncestor(string $ancestor, string $descendant): bool
{
    $cmd = 'cd ' . escapeshellarg(APP_DIR)
        . ' && git merge-base --is-ancestor '
        . escapeshellarg($ancestor) . ' ' . escapeshellarg($descendant)
        . ' >/dev/null 2>&1';
    exec($cmd, $lines, $code);
    return $code === 0;
}

function observeSourceTransitionRuntime(): array
{
    try {
        [$status, $dirty] = releaseScopeGit(APP_DIR, ['status', '--porcelain', '--untracked-files=no']);
        if ($status === 0 && $dirty === '') return releaseScopeRuntime(git(['rev-parse', 'HEAD']), __DIR__);
    } catch (Throwable) {
        // A runtime that cannot be observed must not be used as a transition base.
    }
    return ['state' => 'UNKNOWN'];
}

function updateReleaseState(bool $force = false): array
{
    require_once __DIR__ . '/production-updates.php';
    $file = PRODUCTION_UPDATE_STATE . '/release-scope.json';
    $unknown = ['state' => 'UNKNOWN', 'reason' => 'release_analysis_unavailable', 'analysis' => null,
        'runtime' => null, 'remoteSha' => null, 'remoteObservedAt' => null, 'evaluatedSha' => null];
    try {
        $lock = productionLock('release_scope');
    } catch (ProductionUpdateFailure) {
        return array_replace($unknown, ['reason' => 'release_analysis_in_progress']);
    }
    try {
        $source = releaseEvidenceSource();
        $repo = $source['repository'];
        $repositoryId = $source['repositoryId'];
        if ($repositoryId < 1) return array_replace($unknown, ['state' => 'BLOCKED', 'reason' => 'current_source_mismatch']);
        $profile = productionRead(PRODUCTION_UPDATE_STATE . '/provision.json');
        $generation = hash('sha256', implode(':', [$repo, $repositoryId, $profile['activeProfile'] ?? '',
            $profile['revision'] ?? 0, releaseScopePolicy()]));
        $now = time();
        $previous = productionRead($file);
        if (($previous['generation'] ?? '') !== $generation) $previous = [];
        if (!$force && ($previous['nextReadAt'] ?? 0) > $now) return $previous;

        $result = $unknown + ['version' => 1, 'repository' => $repo, 'repositoryId' => $repositoryId,
            'environment' => 'production', 'generation' => $generation];
        $result['checkedAt'] = gmdate('c');
        $origin = git(['remote', 'get-url', 'origin']);
        if (explode('.', gethostname() ?: '')[0] === 'ip-172-31-31-107' &&
            $origin !== 'git@github-quangit-aws:' . $repo . '.git') {
            $result['state'] = 'BLOCKED';
            $result['reason'] = 'production_git_origin_mismatch';
        } elseif (releaseScopeGit(APP_DIR, ['fetch', '--quiet', 'origin', '+refs/heads/main:refs/remotes/origin/main'],
            4096, 9)[0] !== 0) {
            $result['reason'] = 'git_origin_unreachable';
        } else {
            $target = git(['rev-parse', 'refs/remotes/origin/main']);
            $baseline = git(['rev-parse', 'HEAD']);
            $result['remoteSha'] = $target;
            $result['remoteObservedAt'] = gmdate('c');
            [$cleanStatus, $dirty] = releaseScopeGit(APP_DIR, ['status', '--porcelain', '--untracked-files=no']);
            $result['runtime'] = $runtime = releaseScopeRuntime($baseline, __DIR__);
            if ($cleanStatus !== 0 || $dirty !== '') {
                $runtime = $result['runtime'] = array_replace($runtime,
                    ['state' => 'DRIFT', 'reason' => 'dirty_production_source', 'verifiedAt' => null]);
            }
            if ($runtime['state'] !== 'VERIFIED') {
                $result['state'] = $runtime['state'];
                $result['reason'] = $runtime['reason'];
            } else {
                $analysis = releaseScopeAnalyze(APP_DIR, $runtime['deployedSha'], $target, $repositoryId, approvedRepositoryId: $repositoryId);
                $result['state'] = $analysis['state'];
                $result['reason'] = $analysis['reason'];
                $result['analysis'] = $analysis;
                if ($analysis['complete']) $result['evaluatedSha'] = $target;
                if ($analysis['state'] === 'UPDATE_AVAILABLE') {
                    try {
                        vpDeployGate();
                    } catch (Throwable $error) {
                        $code = $error->getMessage();
                        $result['state'] = 'BLOCKED';
                        $result['reason'] = in_array($code, ['fleet_operation_in_progress', 'fleet_policy_unavailable',
                            'fleet_auto_update_paused', 'fleet_rollout_incomplete'], true) ? $code : 'fleet_gate_unavailable';
                    }
                }
            }
        }
        // A rotation or concurrent fetch invalidates the observation before it is published.
        $latestProfile = productionRead(PRODUCTION_UPDATE_STATE . '/provision.json');
        if ($source !== releaseEvidenceSource() || $profile !== $latestProfile ||
            ($result['remoteSha'] !== null && $result['remoteSha'] !== git(['rev-parse', 'refs/remotes/origin/main'])) ||
            (isset($baseline) && $baseline !== git(['rev-parse', 'HEAD']))) {
            return array_replace($unknown, ['reason' => 'release_observation_changed']);
        }
        $transition = hash('sha256', implode(':', [$generation, $result['remoteSha'] ?? '',
            $result['runtime']['deployedSha'] ?? '', $result['analysis']['analysisHash'] ?? '',
            $result['state'], $result['reason'] ?? '']));
        $changed = ($previous['transitionId'] ?? '') !== $transition;
        $result['transitionId'] = $transition;
        $result['stateVersion'] = ($previous['stateVersion'] ?? 0) + (int) $changed;
        $result['transitionAt'] = $changed ? gmdate('c') : $previous['transitionAt'];
        $failures = $result['state'] === 'UNKNOWN' ? min(5, 1 + ($previous['failures'] ?? 0)) : 0;
        $result['failures'] = $failures;
        $result['nextReadAt'] = $now + ($failures ? min(240, 20 * (2 ** $failures)) : 30) + random_int(0, 5);
        $utf8 = json_decode(json_encode($result, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE), true);
        productionWrite($file, $utf8);
        return $result;
    } catch (Throwable) {
        return $unknown;
    } finally {
        fclose($lock);
    }
}

function updateReleaseFiles(string $hash, int $offset, ?array $table = null): array
{
    $release = updateReleaseState();
    $current = $release['analysis'] ?? [];
    if (empty($current['complete']) || ($current['analysisHash'] ?? '') !== $hash ||
        ($table === null && $offset >= ($current['fileCount'] ?? 0))) {
        throw new ProductionUpdateFailure('read_release_scope', 'release_observation_changed', 409);
    }
    $source = releaseEvidenceSource();
    if (($release['repository'] ?? null) !== $source['repository'])
        throw new ProductionUpdateFailure('read_release_scope', 'release_observation_changed', 409);
    $page = releaseScopeAnalyze(APP_DIR, $current['baselineSha'], $current['targetSha'], $current['repositoryId'], $offset, $table,
        $source['repositoryId']);
    if (empty($page['complete']) || ($page['analysisHash'] ?? '') !== $hash) {
        throw new ProductionUpdateFailure('read_release_scope', 'release_observation_changed', 409);
    }
    $result = ['analysisHash' => $hash, 'offset' => $offset, 'files' => $page['files']];
    return $table === null ? $result : $result + ['total' => $page['matched']];
}

function updateCandidate(bool $force = false): array
{
    $release = updateReleaseState($force);
    $current = commitInfo('HEAD');
    $latest = commitInfo($release['remoteSha'] ?? 'origin/main');
    return [
        'checkedAt' => $release['checkedAt'] ?? gmdate('c'),
        'current' => $current + ['version' => versionAt($current['sha'])],
        'latest' => $latest + ['version' => versionAt($latest['sha'])],
        'updateAvailable' => $release['state'] === 'UPDATE_AVAILABLE',
        'canFastForward' => in_array($release['state'], ['UP_TO_DATE', 'NO_APP_CHANGES', 'UPDATE_AVAILABLE'], true),
        'release' => $release,
        'changeSummary' => updateChangeSummary((string) ($release['runtime']['deployedSha'] ?? ''), $latest['sha'], 'git'),
    ];
}

function releaseDispatchDelegated(array $ci, string $target): bool
{
    if (empty($ci['verified']) || ($ci['sha'] ?? '') !== $target ||
        !preg_match('~/actions/runs/([1-9][0-9]{0,15})$~D', $ci['url'] ?? '', $match)) return false;
    try {
        $path = '/actions/runs/' . $match[1];
        $run = productionReleaseApi('read_ci_runs', $path);
        if (($run['head_sha'] ?? '') !== $target || ($run['head_branch'] ?? '') !== 'main' ||
            ($run['path'] ?? '') !== '.github/workflows/ci.yml' || ($run['conclusion'] ?? '') !== 'success') return false;
        $jobs = productionReleaseApi('read_ci_jobs', $path . '/attempts/' . (int) $run['run_attempt'] . '/jobs?per_page=100');
        foreach ($jobs['jobs'] ?? [] as $job) {
            if ($job['name'] !== 'Queue release after all main checks' || $job['conclusion'] !== 'success') continue;
            foreach ($job['steps'] ?? [] as $step) {
                if ($step['name'] === 'Delegate exact release to Admin' && $step['conclusion'] === 'success') return true;
            }
        }
    } catch (Throwable) {
        return false;
    }
    return false;
}

function snapshot(bool $force = false): array
{
    $candidate = updateCandidate($force);
    ['current' => $current, 'latest' => $latest, 'canFastForward' => $canFastForward] = $candidate;
    $behind = $candidate['release']['analysis']['ahead'] ?? null;
    $versions = array_map(static function (array $item): array {
        $item['version'] = versionAt($item['sha']);
        try {
            $parent = git(['rev-parse', $item['sha'] . '^1']);
        } catch (Throwable) {
            $parent = '';
        }
        $item['changeSummary'] = updateChangeSummary($parent, $item['sha'], 'git');
        return $item;
    }, logRange('origin/main', 12, true));

    $ci = releaseCiStatus($latest['sha'], forDispatch: true);
    return [
        'configured' => true,
        'dispatchDelegated' => $candidate['updateAvailable'] && releaseDispatchDelegated($ci, $latest['sha']),
        'ci' => $ci,
        'fullCi' => systemCiStatus($current['sha']),
        ...$candidate,
        'behind' => $behind,
        'impact' => updateImpact($current['sha'], $latest['sha']),
        'changes' => $current['sha'] !== $latest['sha'] && $canFastForward
            ? logRange($current['sha'] . '..' . $latest['sha'], 30)
            : [],
        'versions' => $versions,
        'state' => refreshState(),
        'history' => history(20)
    ];
}

function ensureTarget(string $target): string
{
    if (!preg_match('/^[0-9a-f]{40}$/i', $target)) {
        throw new RuntimeException('invalid_target');
    }
    fetchMain();
    git(['cat-file', '-e', $target . '^{commit}']);
    if (!isAncestor($target, 'origin/main')) {
        throw new RuntimeException('target_not_in_main_history');
    }
    $allowed = array_column(logRange('origin/main', 100), 'sha');
    if (!in_array(strtolower($target), array_map('strtolower', $allowed), true)) {
        throw new RuntimeException('target_not_in_recent_main_history');
    }
    return strtolower($target);
}

function startJob(string $action, string $target): array
{
    $context = [];
    if ($action === 'rollback' && awsUpdateHost()) {
        $context = rollbackContext($target);
    } elseif (!releaseCiStatus($target)['verified']) {
        throw new RuntimeException('target_ci_not_passed');
    }
    $lock = fopen(STATE_DIR . '/job.lock', 'ce');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) throw new RuntimeException('update_busy');
    try {
        return queueUpdateJob($action, $target, $context);
    } finally {
        fclose($lock);
    }
}

function awsUpdateHost(): bool
{
    return explode('.', gethostname() ?: '')[0] === 'ip-172-31-31-107';
}

// Read only immutable Git objects. Return aggregate counts and the same
// migration checksums that the AWS cutover will verify under the host lock.
function updateImpact(string $baseline, string $target, bool $manifest = false): ?array
{
    if (!releaseScopeSha($baseline) || !releaseScopeSha($target)) return null;
    [$code, $files] = releaseScopeGit(APP_DIR,
        ['diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', $baseline, $target, '--']);
    if ($code !== 0) return null;
    $counts = ['source' => 0, 'migration' => 0, 'configuration' => 0, 'image' => 0];
    foreach (explode("\0", $files) as $name) {
        if ($name === '') continue;
        $category = match (true) {
            str_starts_with($name, 'migrations/') => 'migration',
            preg_match('~^(Dockerfile|\.dockerignore|docker-compose|deploy/)~', $name) === 1 => 'image',
            preg_match('~^(config/|\.env\.example|package(-lock)?\.json$)~', $name) === 1 => 'configuration',
            default => 'source',
        };
        $counts[$category]++;
    }
    $result = ['baselineSha' => $baseline, 'targetSha' => $target, 'counts' => $counts];
    if (!$manifest) return $result;
    [$code, $tree] = releaseScopeGit(APP_DIR, ['ls-tree', '-r', '-z', $target, '--', 'migrations']);
    if ($code !== 0) return null;
    $rows = [];
    foreach (explode("\0", $tree) as $entry) {
        if (!preg_match('~^\d{6} blob ([a-f0-9]{40})\tmigrations/(?:[^/]+/)*(\d{8}[_-][a-zA-Z0-9_-]+)\.js$~D', $entry, $match)) continue;
        if (count($rows) >= 512) return null;
        [$code, $blob] = releaseScopeGit(APP_DIR, ['cat-file', 'blob', $match[1]]);
        if ($code !== 0) return null;
        $rows[] = $match[2] . ' ' . hash('sha256', $blob);
    }
    return $result + ['migrations' => implode("\n", $rows)];
}

function rollbackContext(string $target): array
{
    require_once __DIR__ . '/production-updates.php';
    $source = releaseEvidenceSource();
    $baseline = updateRuntimeSha();
    if (!preg_match('/^[a-f0-9]{40}$/D', $baseline) || git(['rev-parse', 'HEAD']) !== $baseline) {
        throw new ProductionUpdateFailure('verify_runtime', 'rollback_runtime_unknown', 409);
    }
    if ($baseline !== $target && !isAncestor($target, $baseline)) {
        throw new ProductionUpdateFailure('verify_recovery_run', 'rollback_target_not_ancestor', 409);
    }
    releaseRollbackStatus($target, $source);
    if ($baseline !== $target) {
        try {
            releaseRollbackStatus($baseline, $source);
        } catch (ProductionUpdateFailure $error) {
            throw new ProductionUpdateFailure('verify_rollback_baseline', $error->reason, $error->getCode());
        }
    }
    return ['baselineSha' => $baseline, 'source' => $source];
}

function queueUpdateJob(string $action, string $target, array $context): array
{
    $existing = refreshState();
    if ($existing && in_array($existing['status'] ?? '', ['queued', 'running'], true)) {
        throw new RuntimeException('update_busy');
    }
    $id = base_convert((string) time(), 10, 36) . '-' . bin2hex(random_bytes(4));
    $logFile = STATE_DIR . '/' . $id . '.log';
    $state = [
        'id' => $id,
        'action' => $action,
        'target' => $target,
        'status' => 'queued',
        'progress' => 1,
        'message' => 'queued',
        'startedAt' => gmdate('c'),
        'logFile' => $logFile
    ];
    writeJson(STATE_FILE, $state + ['rollbackContext' => $context]);
    $cmd = 'nohup ' . escapeshellarg(PHP_BINARY)
        . ' ' . escapeshellarg(RUNTIME_DIR . '/update-agent.php')
        . ' --worker ' . escapeshellarg($id)
        . ' ' . escapeshellarg($action)
        . ' ' . escapeshellarg($target)
        . ' >/dev/null 2>&1 &';
    exec($cmd);
    return $state;
}

function writeState(string $id, string $action, string $target, string $fromCommit, string $backupId, array $extra): void
{
    writeJson(STATE_FILE, [
        'id' => $id,
        'action' => $action,
        'target' => $target,
        'fromCommit' => $fromCommit,
        'backupId' => $backupId,
        'logFile' => STATE_DIR . '/' . $id . '.log',
        'startedAt' => $extra['startedAt'] ?? gmdate('c'),
        'updatedAt' => gmdate('c')
    ] + $extra);
}

function appendHistory(array $item): void
{
    file_put_contents(
        HISTORY_FILE,
        json_encode($item, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . PHP_EOL,
        FILE_APPEND | LOCK_EX
    );
    chmod(HISTORY_FILE, 0600);
}

function makeBackup(): string
{
    $code = <<<'NODE'
const mongoose=require("mongoose");(async()=>{await mongoose.connect(process.env.MONGO_URI);const info=await require("./services/backup").create({pruneAfter:false,reason:"pre-version-rollback"});console.log(JSON.stringify({id:info.id}));await mongoose.disconnect()})().catch(e=>{console.error(e);process.exit(1)})
NODE;
    $cmd = 'cd ' . escapeshellarg(APP_DIR)
        . ' && docker compose exec -T app node -e ' . escapeshellarg($code) . ' 2>&1';
    $lines = [];
    exec($cmd, $lines, $exitCode);
    if ($exitCode !== 0) {
        throw new RuntimeException('pre_rollback_backup_failed: ' . substr(implode(PHP_EOL, $lines), -500));
    }
    $last = json_decode((string) end($lines), true);
    $id = is_array($last) ? (string) ($last['id'] ?? '') : '';
    if ($id === '') {
        throw new RuntimeException('pre_rollback_backup_missing_id');
    }
    return $id;
}

function runDeploy(string $target, string $logFile, array $rollback = []): void
{
    $cmd = '/bin/bash ' . escapeshellarg(RUNTIME_DIR . '/deploy.sh') . ' --target ' . escapeshellarg($target);
    if ($rollback !== []) {
        $cmd .= ' --rollback-from ' . escapeshellarg($rollback['baselineSha'])
            . ' --rollback-source ' . escapeshellarg(json_encode($rollback['source'], JSON_THROW_ON_ERROR));
    }
    $cmd .= ' >> ' . escapeshellarg($logFile) . ' 2>&1';
    exec($cmd, $lines, $exitCode);
    if ($exitCode !== 0) {
        if ($rollback !== [] && preg_match_all('/^BLOCKED: AWS source release: (rollback_[a-z_]+)$/m',
            tailFile($logFile), $matches)) {
            throw new RuntimeException(end($matches[1]));
        }
        throw new RuntimeException('deploy_exit_' . $exitCode);
    }
}

function syncRuntime(): void
{
    foreach ([
        APP_DIR . '/scripts/code-editor-preview-gateway.cjs' => RUNTIME_DIR . '/code-editor-preview-gateway.cjs',
        APP_DIR . '/scripts/code-editor-preview.php' => RUNTIME_DIR . '/code-editor-preview.php',
        APP_DIR . '/scripts/code-editor-preview-setup.php' => RUNTIME_DIR . '/code-editor-preview-setup.php',
        APP_DIR . '/scripts/code-editor-tools.php' => RUNTIME_DIR . '/code-editor-tools.php',
        APP_DIR . '/scripts/code-editor-publish.php' => RUNTIME_DIR . '/code-editor-publish.php',
        APP_DIR . '/scripts/admin-assistant-patch.php' => RUNTIME_DIR . '/admin-assistant-patch.php',
        APP_DIR . '/scripts/release-scope.php' => RUNTIME_DIR . '/release-scope.php',
        APP_DIR . '/scripts/update-notes.php' => RUNTIME_DIR . '/update-notes.php',
        APP_DIR . '/scripts/update-agent.php' => RUNTIME_DIR . '/update-agent.php',
        APP_DIR . '/scripts/verify-release-ci.php' => RUNTIME_DIR . '/verify-release-ci.php',
        APP_DIR . '/scripts/system-ci.php' => RUNTIME_DIR . '/system-ci.php',
        APP_DIR . '/scripts/production-updates.php' => RUNTIME_DIR . '/production-updates.php',
        APP_DIR . '/scripts/production-provision.php' => RUNTIME_DIR . '/production-provision.php',
        APP_DIR . '/scripts/production-app.php' => RUNTIME_DIR . '/production-app.php',
        APP_DIR . '/scripts/production-ci-observer.php' => RUNTIME_DIR . '/production-ci-observer.php',
        APP_DIR . '/scripts/setup-ci-observer-ssh.py' => RUNTIME_DIR . '/setup-ci-observer-ssh.py',
        APP_DIR . '/scripts/production-profiles.php' => RUNTIME_DIR . '/production-profiles.php',
        APP_DIR . '/scripts/load-balancer-agent.php' => RUNTIME_DIR . '/load-balancer-agent.php',
        APP_DIR . '/scripts/lb-a.php' => RUNTIME_DIR . '/lb-a.php',
        APP_DIR . '/scripts/verify-release-evidence.php' => RUNTIME_DIR . '/verify-release-evidence.php',
        APP_DIR . '/deploy.sh' => RUNTIME_DIR . '/deploy.sh'
    ] as $source => $target) {
        if (!is_file($source)) {
            continue;
        }
        $temp = $target . '.next';
        copy($source, $temp);
        chmod($temp, substr($target, -3) === '.sh' ? 0700 : 0600);
        rename($temp, $target);
    }
}

function runWorker(array $argv): void
{
    $id = $argv[2] ?? '';
    $action = $argv[3] ?? '';
    $target = $argv[4] ?? '';
    if (!preg_match('/^[a-z0-9]+-[0-9a-f]{8}$/', $id)
        || !in_array($action, ['deploy', 'rollback'], true)
        || !preg_match('/^[0-9a-f]{40}$/', $target)) {
        exit(2);
    }

    $started = microtime(true);
    $startedAt = gmdate('c');
    $queued = readJson(STATE_FILE);
    if (($queued['id'] ?? '') !== $id || ($queued['status'] ?? '') !== 'queued' ||
        ($queued['action'] ?? '') !== $action || ($queued['target'] ?? '') !== $target) exit(2);
    $rollback = $queued['rollbackContext'] ?? [];
    $fromCommit = '';
    $backupId = '';
    $logFile = STATE_DIR . '/' . $id . '.log';

    try {
        $fromCommit = git(['rev-parse', 'HEAD']);
        writeState($id, $action, $target, $fromCommit, $backupId, [
            'startedAt' => $startedAt,
            'status' => 'running',
            'progress' => 5,
            'message' => $action === 'rollback' ? 'creating_backup' : 'starting_deploy'
        ]);
        if ($action === 'rollback') {
            $fromCommit = updateRuntimeSha();
            if (!preg_match('/^[0-9a-f]{40}$/', $fromCommit)) {
                throw new RuntimeException('rollback_runtime_unknown');
            }
            if (awsUpdateHost()) {
                if (($rollback['baselineSha'] ?? '') !== $fromCommit ||
                    ($rollback['source'] ?? null) !== releaseEvidenceSource()) {
                    throw new RuntimeException('rollback_context_changed');
                }
                // The AWS transaction takes and verifies the backup under the deployment lock.
            } else {
                $backupId = makeBackup();
            }
            writeState($id, $action, $target, $fromCommit, $backupId, [
                'startedAt' => $startedAt,
                'status' => 'running',
                'progress' => 15,
                'message' => $backupId !== '' ? 'backup_completed' : 'rollback_preflight'
            ]);
        }
        writeState($id, $action, $target, $fromCommit, $backupId, [
            'startedAt' => $startedAt,
            'status' => 'running',
            'progress' => 20,
            'message' => $action === 'rollback' ? 'rolling_back' : 'deploying'
        ]);
        runDeploy($target, $logFile, $rollback);
        if ($rollback !== []) {
            $receipt = readJson('/var/lib/quangit-release/aws-source/state.json');
            if (($receipt['rollback'] ?? false) === true && ($receipt['state'] ?? '') === 'active' &&
                ($receipt['sha'] ?? '') === $target && ($receipt['old_sha'] ?? '') === $fromCommit) {
                $backupId = (string) ($receipt['backup']['id'] ?? '');
            }
        }
        if ($action === 'deploy') {
            syncRuntime();
        }
        $toCommit = git(['rev-parse', 'HEAD']);
        $runtimeSha = '';
        if ($action === 'rollback') {
            $runtimeSha = updateRuntimeSha();
            if ($toCommit !== $target || $runtimeSha !== $target) {
                throw new RuntimeException('rollback_runtime_mismatch');
            }
        }
        $finishedAt = gmdate('c');
        writeState($id, $action, $target, $fromCommit, $backupId, [
            'startedAt' => $startedAt,
            'status' => 'success',
            'progress' => 100,
            'message' => 'completed',
            'finishedAt' => $finishedAt,
            'toCommit' => $toCommit,
            'runtimeSha' => $runtimeSha
        ]);
        appendHistory([
            'id' => $id,
            'action' => $action,
            'status' => 'success',
            'message' => 'completed',
            'fromCommit' => $fromCommit,
            'toCommit' => $toCommit,
            'target' => $target,
            'runtimeSha' => $runtimeSha,
            'backupId' => $backupId,
            'startedAt' => $startedAt,
            'finishedAt' => $finishedAt,
            'durationMs' => (int) round((microtime(true) - $started) * 1000)
        ]);
    } catch (Throwable $error) {
        $message = $action === 'rollback'
            ? (preg_match('/^(rollback_[a-z_]+|deploy_exit_[0-9]+|pre_rollback_backup_[a-z_]+)$/D', $error->getMessage())
                ? $error->getMessage() : 'rollback_failed')
            : substr($error->getMessage(), 0, 500);
        $toCommit = '';
        try {
            $toCommit = git(['rev-parse', 'HEAD']);
        } catch (Throwable $ignored) {
        }
        $finishedAt = gmdate('c');
        writeState($id, $action, $target, $fromCommit, $backupId, [
            'startedAt' => $startedAt,
            'status' => 'failed',
            'progress' => 100,
            'message' => $message,
            'finishedAt' => $finishedAt,
            'toCommit' => $toCommit
        ]);
        appendHistory([
            'id' => $id,
            'action' => $action,
            'status' => 'failed',
            'message' => $message,
            'fromCommit' => $fromCommit,
            'toCommit' => $toCommit,
            'target' => $target,
            'backupId' => $backupId,
            'startedAt' => $startedAt,
            'finishedAt' => $finishedAt,
            'durationMs' => (int) round((microtime(true) - $started) * 1000)
        ]);
        exit(1);
    }
    exit(0);
}

if (($argv[1] ?? '') === '--docker-build-worker') {
    require_once __DIR__ . '/docker-build-agent.php';
    d4Worker((string) ($argv[2] ?? ''));
    exit(0);
}
if (($argv[1] ?? '') === '--worker') {
    runWorker($argv);
}

try {
    $command = trim((string) getenv('SSH_ORIGINAL_COMMAND'));
    if (preg_match('/^vps-primary [a-z-]{3,32}$/D', $command)) {
        require_once __DIR__ . '/vps-primary-agent.php';
        vpMain();
        exit(0);
    }
    if (preg_match('/^editor-preview ([a-f0-9]{32}) (config|start|state|sync|stop|provision-check|provision-status|provision)$/D', $command, $match)) {
        require_once __DIR__ . '/code-editor-preview.php';
        $raw = file_get_contents('php://stdin', false, null, 0, 18874369);
        if ($raw === false || strlen($raw) > 18874368) throw new RuntimeException('invalid_input');
        $input = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
        if (!is_array($input)) throw new RuntimeException('invalid_input');
        outputJson(editorPreview($match[1], $match[2], $input));
    }
    if (preg_match('/^editor-tools ([a-f0-9]{24}) (start|state|input|resize|interrupt|debug|file|stop)$/D', $command, $match)) {
        require_once __DIR__ . '/code-editor-tools.php';
        $input = $match[2] === 'start' ? file_get_contents('php://stdin') : file_get_contents('php://stdin', false, null, 0, 20001);
        if ($input === false) throw new RuntimeException('invalid_input');
        outputJson(editorTools($match[1], $match[2], $input));
    }
    if (preg_match('/^admin-operations ([a-z-]{3,30})$/D', $command, $match)) {
        require_once __DIR__ . '/admin-operations-agent.php';
        $input = json_decode((string) file_get_contents('php://stdin', false, null, 0, 196609), true);
        if (!is_array($input)) throw new RuntimeException('invalid_input');
        outputJson(aoDispatch($match[1], $input));
    }
    if (preg_match('/^editor-blame ([a-f0-9]{40}) ([1-9][0-9]{0,8})$/D', $command, $match)) {
        require_once __DIR__ . '/code-editor-tools.php';
        $input = json_decode((string) file_get_contents('php://stdin', false, null, 0, 4097), true);
        if (!is_string($input['path'] ?? null)) throw new RuntimeException('invalid_input');
        outputJson(editorGitBlame($match[1], $input['path'], (int) $match[2]));
    }
    if (preg_match('/^editor-git ([a-f0-9]{40})$/D', $command, $match)) {
        require_once __DIR__ . '/code-editor-tools.php';
        outputJson(editorGitHistory($match[1]));
    }
    if ($command === 'editor-source-head') {
        require_once __DIR__ . '/code-editor-publish.php';
        outputJson(editorSourceHead() + ['packageReview' => true]);
    }
    if (preg_match('/^editor-source ([a-f0-9]{40}) (0|[1-9][0-9]{0,8})$/D', $command, $match)) {
        require_once __DIR__ . '/code-editor-publish.php';
        outputJson(editorSource($match[1], (int) $match[2]));
    }
    if (preg_match('/^editor-log ([a-f0-9]{24}) (runner|checks|tests|build|rollout|push) ([0-9]{1,6})$/D', $command, $match)) {
        require_once __DIR__ . '/code-editor-publish.php';
        outputJson(editorLogPage($match[1], $match[2], (int) $match[3]));
    }
    if (preg_match('/^editor-status ([a-f0-9]{24})$/D', $command, $match)) {
        require_once __DIR__ . '/code-editor-publish.php';
        outputJson(editorLiveStatus($match[1]));
    }
    if (preg_match('/^editor-(apply|check) ([a-f0-9]{24}) ([a-f0-9]{40})$/D', $command, $match)) {
        require_once __DIR__ . '/code-editor-publish.php';
        $input = file_get_contents('php://stdin');
        outputJson(editorStart($match[2], $match[3], (string) $input, $match[1]));
    }
    if (preg_match('/^editor-publish ([a-f0-9]{24}) ([a-f0-9]{40})$/D', $command, $match)) {
        require_once __DIR__ . '/code-editor-publish.php';
        $input = file_get_contents('php://stdin');
        outputJson(editorStart($match[1], $match[2], (string) $input));
    }
    if (strpos($command, 'lb-') === 0) {
        require_once __DIR__ . '/load-balancer-agent.php';
        outputJson(lbPanelDispatch($command));
    }
    if (preg_match('/^assistant-restart-tts ([a-f0-9]{24}) ([a-f0-9]{40}) ([a-f0-9]{12})$/', $command, $match)) {
        require_once __DIR__ . '/admin-assistant-actions.php';
        outputJson(adminAssistantRestartTts($match[1], $match[2], $match[3]));
    }
    if (preg_match('/^assistant-patch-status ([a-f0-9]{24})$/', $command, $match)) {
        require_once __DIR__ . '/admin-assistant-patch.php';
        outputJson(patchStatus($match[1]));
    }
    if (preg_match('/^assistant-patch ([a-f0-9]{24}) ([a-f0-9]{40})$/', $command, $match)) {
        require_once __DIR__ . '/admin-assistant-patch.php';
        $input = file_get_contents('php://stdin', false, null, 0, 196609);
        outputJson(patchStart($match[1], $match[2], (string) $input));
    }
    if (preg_match('/^docker-inventory (0|[1-9][0-9]{0,4})$/', $command, $match)) {
        require_once __DIR__ . '/docker-inventory.php';
        outputJson(dockerInventoryHost((int) $match[1]));
    }
    if ($command === 'docker-resources') {
        require_once __DIR__ . '/docker-inventory.php';
        outputJson(dockerResourceView());
    }
    if ($command === 'docker-signals') {
        $json = command(['timeout', '8', 'python3', '-I', __DIR__ . '/docker-monitor.py', 'signals',
            STATE_DIR . '/docker-monitor']);
        $data = json_decode($json, true, 16, JSON_THROW_ON_ERROR);
        if (!is_array($data['events'] ?? null) || count($data['events']) > 500) {
            throw new RuntimeException('docker_signals_unavailable');
        }
        $data['host'] = substr((string) gethostname(), 0, 160);
        outputJson($data);
    }
    if (preg_match('/^docker-history ([a-f0-9]{64}) (1h|24h|7d)$/D', $command, $match)) {
        $json = command(['timeout', '8', 'python3', '-I', __DIR__ . '/docker-monitor.py', 'read',
            STATE_DIR . '/docker-monitor', $match[1], $match[2]]);
        $data = json_decode($json, true, 16, JSON_THROW_ON_ERROR);
        if (($data['containerId'] ?? '') !== $match[1] || ($data['period'] ?? '') !== $match[2]) {
            throw new RuntimeException('docker_metrics_unavailable');
        }
        $data['host'] = substr((string) gethostname(), 0, 160);
        outputJson($data);
    }
    if (preg_match('/^docker-detail ([a-f0-9]{64})$/', $command, $match)) {
        require_once __DIR__ . '/docker-observe.php';
        outputJson(dockerObserveDetail($match[1]));
    }
    if (preg_match('/^docker-logs ([a-f0-9]{64}) (50|100|200|500) (0|[1-9][0-9]{0,11})$/', $command, $match)) {
        require_once __DIR__ . '/docker-observe.php';
        outputJson(dockerObserveLogs($match[1], (int) $match[2], (int) $match[3]));
    }
    if (preg_match('/^docker-operation-approval ([a-f0-9]{64}) ([a-f0-9]{40}) (grant|revoke)$/', $command, $match)) {
        require_once __DIR__ . '/docker-operation.php';
        outputJson(dockerOpApproval($match[1], $match[2], $match[3]));
    }
    if (preg_match('/^docker-operation-preview ([a-f0-9]{64}) (start|stop|restart)$/', $command, $match)) {
        require_once __DIR__ . '/docker-operation.php';
        outputJson(dockerOpPreview($match[1], $match[2]));
    }
    if (preg_match('/^docker-operation-execute ([a-f0-9]{24}) ([a-f0-9]{40}) ([a-f0-9]{64}) (start|stop|restart)$/', $command, $match)) {
        require_once __DIR__ . '/docker-operation.php';
        outputJson(dockerOpExecute($match[1], $match[2], $match[3], $match[4]));
    }
    if (preg_match('/^docker-operation-receipt ([a-f0-9]{24})$/', $command, $match)) {
        require_once __DIR__ . '/docker-operation.php';
        outputJson(dockerOpReceipt($match[1]));
    }
    if (preg_match('/^docker-build-approval ([a-z0-9][a-z0-9_-]{1,35}) ([a-z0-9][a-z0-9_-]{0,35}) (build|update) ([a-f0-9]{40}) (grant|revoke)$/', $command, $match)) {
        require_once __DIR__ . '/docker-build-agent.php';
        outputJson(d4Approval($match[1], $match[2], $match[3], $match[4], $match[5]));
    }
    if (preg_match('/^docker-build-preview ([a-z0-9][a-z0-9_-]{1,35}) ([a-z0-9][a-z0-9_-]{0,35}) (build|update)$/', $command, $match)) {
        require_once __DIR__ . '/docker-build-agent.php';
        outputJson(d4Preview($match[1], $match[2], $match[3]));
    }
    if (preg_match('/^docker-build-start ([a-f0-9]{24}) ([a-f0-9]{40}) ([a-z0-9][a-z0-9_-]{1,35}) ([a-z0-9][a-z0-9_-]{0,35}) (build|update) ([a-f0-9]{40}) (none|sha256:[a-f0-9]{64}) (none|[a-f0-9]{64})$/', $command, $match)) {
        require_once __DIR__ . '/docker-build-agent.php';
        outputJson(d4Start($match[1], $match[2], $match[3], $match[4], $match[5], $match[6], $match[7], $match[8]));
    }
    if (preg_match('/^docker-build-status ([a-f0-9]{24})$/', $command, $match)) {
        require_once __DIR__ . '/docker-build-agent.php';
        outputJson(d4Status($match[1]));
    }
    if ($command === 'assistant-status') {
        require_once __DIR__ . '/admin-assistant-status.php';
        outputJson(adminAssistantHostStatus());
    }
    if (preg_match('/^github-center (branches|commits|issues|pulls|runs|releases|tags|workflows) ([1-9][0-9]{0,2})$/D', $command, $match)) {
        require_once __DIR__ . '/production-updates.php';
        outputJson(githubCenterPage($match[1], (int) $match[2]));
    }
    if ($command === 'github-center-issue') {
        require_once __DIR__ . '/production-updates.php';
        $lock = productionLock('provision');
        try { $result = githubCenterIssue((string) file_get_contents('php://stdin', false, null, 0, 2049)); }
        finally { fclose($lock); }
        outputJson($result);
    }
    if ($command === 'github-center-detail') {
        require_once __DIR__ . '/production-updates.php';
        $payload = (string) file_get_contents('php://stdin', false, null, 0, 4097);
        $input = strlen($payload) <= 4096 ? json_decode($payload, true, 512, JSON_THROW_ON_ERROR) : null;
        if (!is_array($input)) throw new RuntimeException('github_request_invalid');
        outputJson(githubCenterDetail($input));
    }
    if ($command === 'github-center-action') {
        require_once __DIR__ . '/production-updates.php';
        $lock = productionLock('provision');
        try { $result = githubCenterWrite((string) file_get_contents('php://stdin', false, null, 0, 8193)); }
        finally { fclose($lock); }
        outputJson($result);
    }
    if (preg_match('/^github-center-run ([1-9][0-9]{0,14})$/D', $command, $match)) {
        require_once __DIR__ . '/production-updates.php';
        outputJson(githubCenterRun((int) $match[1]));
    }
    if ($command === 'production-status') {
        require_once __DIR__ . '/production-updates.php';
        $ci = systemCiRead()['result'] ?? [];
        outputJson(productionStatus($ci));
    }
    if (preg_match('/^production-source read ([a-f0-9]{24})$/D', $command, $match)) {
        require_once __DIR__ . '/production-app.php';
        outputJson(productionSourceStatus($match[1]));
    }
    if (preg_match('/^production-source verify-current ([a-f0-9]{24}) ([a-f0-9]{32})$/D', $command, $match)) {
        require_once __DIR__ . '/production-app.php';
        outputJson(productionVerifyCurrentSource($match[1], $match[2]));
    }
    if (preg_match('/^production-source prepare-transition ([a-f0-9]{24}) ([1-9][0-9]{0,9}) ([a-f0-9]{32})$/D',
        $command, $match)) {
        require_once __DIR__ . '/production-app.php';
        outputJson(productionPrepareSourceTransition($match[1], (int) $match[2], $match[3], 'observeSourceTransitionRuntime'));
    }
    if (preg_match('/^production-source check-destination ([a-f0-9]{24}) ([1-9][0-9]{0,9}) ([a-f0-9]{32})$/D',
        $command, $match)) {
        require_once __DIR__ . '/production-app.php';
        outputJson(productionCheckSourceDestination($match[1], (int) $match[2], $match[3], 'observeSourceTransitionRuntime'));
    }
    if (preg_match('/^production-source check-actions ([a-f0-9]{24}) ([1-9][0-9]{0,9}) ([a-f0-9]{32})$/D',
        $command, $match)) {
        require_once __DIR__ . '/production-app.php';
        outputJson(productionCheckSourceActions($match[1], (int) $match[2], $match[3]));
    }
    if (preg_match('/^production-source (save|discard) ([a-f0-9]{24}) (0|[1-9][0-9]{0,9}) ([a-f0-9]{32})(?: (active|draft) ([1-9][0-9]{0,15}) ([a-f0-9]{64}))?$/D',
        $command, $match) && (($match[1] === 'save') === isset($match[5]))) {
        require_once __DIR__ . '/production-app.php';
        $input = ['action' => $match[1], 'revision' => (int) $match[3], 'operationId' => $match[4]];
        if (isset($match[5])) $input += ['source' => $match[5], 'repositoryId' => (int) $match[6], 'selection' => $match[7]];
        outputJson(productionSourceDraft($match[2], $input));
    }
    if (preg_match('/^production-repositories (active|draft) ([a-f0-9]{24}) ([1-9][0-9]{0,2})(?: ([1-9][0-9]{0,15}))?$/D',
        $command, $match)) {
        require_once __DIR__ . '/production-app.php';
        outputJson(productionAppRepositoryCatalog($match[1], $match[2], (int) $match[3],
            isset($match[4]) ? (int) $match[4] : null));
    }
    if (preg_match('/^production-app (status|save|test|apply|restore)$/D', $command, $match)) {
        require_once __DIR__ . '/production-app.php';
        require_once __DIR__ . '/production-ci-observer.php';
        if ($match[1] === 'status') outputJson(productionAppStatus() + ['observerDesired' => ciObserverDesired()]);
        $raw = file_get_contents('php://stdin', false, null, 0, 24577);
        $input = is_string($raw) && strlen($raw) <= 24576 ? json_decode($raw, true) : null;
        if (!is_array($input)) throw new ProductionUpdateFailure('validate_github_app', 'github_app_config_invalid', 422);
        outputJson(productionAppOperation($match[1], $input) + ['observerDesired' => ciObserverDesired()]);
    }
    if (preg_match('/^production-profiles (preview|cleanup)$/D', $command, $match)) {
        require_once __DIR__ . '/production-profiles.php';
        outputJson(productionProfiles($match[1]));
    }
    if ($command === 'production-setup-status') {
        require_once __DIR__ . '/production-provision.php';
        outputJson(productionSetupStatus());
    }
    if (preg_match('/^production-deploy ([a-f0-9]{40})$/D', $command, $match)) {
        require_once __DIR__ . '/production-updates.php';
        outputJson(productionDispatch($match[1], static fn () => updateReleaseState(true)));
    }
    $repoPattern = '([A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100})';
    $profilePattern = '((?:ISMD5|QUANGIT)_PROD_(?:PUBLIC_)?[A-F0-9]{16}_)';
    if (preg_match('~^production-setup (check|replace) ' . $repoPattern . ' ([a-f0-9]{32})$~D', $command, $match)) {
        require_once __DIR__ . '/production-provision.php';
        outputJson(productionProvisionStage($match[2], $match[3], forceCheck: true, replace: $match[1] === 'replace'));
    }
    if (preg_match('~^production-setup restore ' . $repoPattern . ' ([a-f0-9]{32}) (0|[1-9][0-9]{0,9})(?: ([a-f0-9]{24}) ([1-9][0-9]{0,9}))?$~D',
        $command, $match)) {
        require_once __DIR__ . '/production-provision.php';
        $selection = isset($match[4]) ? ['actor' => $match[4], 'revision' => (int) $match[5]] : null;
        outputJson(productionProvisionStage($match[1], $match[2], restoreRevision: (int) $match[3], sourceVerification: $selection));
    }
    if (preg_match('~^production-setup stage ' . $repoPattern . ' ([a-f0-9]{32})(?: ([a-f0-9]{24}) ([1-9][0-9]{0,9}))?$~D',
        $command, $match)) {
        require_once __DIR__ . '/production-provision.php';
        $selection = isset($match[3]) ? ['actor' => $match[3], 'revision' => (int) $match[4]] : null;
        outputJson(productionProvisionStage($match[1], $match[2], sourceVerification: $selection));
    }
    if (preg_match('~^production-setup retry ' . $repoPattern . ' ' . $profilePattern . ' ([a-f0-9]{32})$~D', $command, $match)) {
        require_once __DIR__ . '/production-provision.php';
        outputJson(productionProvisionStage($match[1], $match[3], $match[2]));
    }
    if (preg_match('~^production-setup (activate|cancel) ' . $repoPattern . ' ' . $profilePattern . '(?: ([a-f0-9]{32}))?$~D', $command, $match)) {
        require_once __DIR__ . '/production-provision.php';
        $state = productionReadProvision();
        if (isset($state['operationId']) && ($match[4] ?? '') !== $state['operationId']) {
            throw new ProductionUpdateFailure('activate_candidate', 'candidate_changed', 409);
        }
        outputJson($match[1] === 'activate' ?
            productionProvisionActivate($match[2], $match[3], operation: $match[4] ?? null) :
            productionProvisionCancel($match[2], $match[3], operation: $match[4] ?? null));
    }
    if ($command === 'check') {
        outputJson(snapshot(true));
    }
    if ($command === 'status') {
        outputJson(snapshot());
    }
    if (preg_match('/^update-notes ([a-f0-9]{40}) ([a-f0-9]{40})$/D', $command, $match)) {
        if (!isAncestor($match[2], 'origin/main')) throw new RuntimeException('target_not_in_main_history');
        outputJson(updateChangeSummary($match[1], $match[2], 'git'));
    }
    if ($command === 'update-email-status') {
        require_once __DIR__ . '/production-updates.php';
        $identity = productionSourceIdentity(releaseEvidenceSource());
        $candidate = updateCandidate();
        if ($identity !== productionSourceIdentity(releaseEvidenceSource())) throw new RuntimeException('production_source_changed');
        outputJson($candidate + ['source' => $identity]);
    }
    if (preg_match('/^production-scope-files ([a-f0-9]{64}) (0|[1-9][0-9]{0,3})$/D', $command, $match)) {
        outputJson(updateReleaseFiles($match[1], (int) $match[2]));
    }
    if (preg_match('/^production-scope-table ([a-f0-9]{64}) (0|[1-9][0-9]{0,6}) ([1-9][0-9]{0,2}) ([A-Za-z0-9_-]{1,534})$/D', $command, $match)) {
        $search = $match[4] === '-' ? '' : base64_decode(strtr($match[4], '-_', '+/'), true);
        if (!is_string($search) || strlen($search) > 400 || !preg_match('//u', $search) || (int) $match[3] > 100)
            throw new ProductionUpdateFailure('read_release_scope', 'invalid_release_scope_query', 400);
        outputJson(updateReleaseFiles($match[1], (int) $match[2], ['limit' => (int) $match[3], 'q' => $search]));
    }
    if ($command === 'history') {
        outputJson(['history' => history(50), 'state' => refreshState()]);
    }
    if (preg_match('/^ci-run ([0-9a-f]{40})(?: ([1-9][0-9]{0,14}) ([1-9][0-9]{0,3}))?$/D', $command, $match)) {
        $target = $match[1];
        require_once __DIR__ . '/production-updates.php';
        try {
            $head = git(['rev-parse', 'HEAD']);
            $runtimeSha = updateRuntimeSha();
        } catch (Throwable) {
            throw new ProductionUpdateFailure('check_full_ci_sha', 'runtime_check_failed');
        }
        if ($head !== $target || $runtimeSha !== $target) {
            throw new ProductionUpdateFailure('check_full_ci_sha', 'release_identity_mismatch');
        }
        try {
            outputJson(systemCiDispatch($target, null, (int) ($match[2] ?? 0), (int) ($match[3] ?? 0)));
        } catch (RuntimeException $error) {
            throw new ProductionUpdateFailure('dispatch_full_ci', $error->getMessage(), $error->getCode());
        }
    }
    if ($command === 'ci-economy-runs') {
        require_once __DIR__ . '/production-updates.php';
        outputJson(ciEconomyRuns());
    }
    if (preg_match('/^ci-economy-run ([1-9][0-9]{0,14}) ([1-9][0-9]{0,3})$/D', $command, $match)) {
        require_once __DIR__ . '/production-updates.php';
        outputJson(ciEconomyExactRun((int) $match[1], (int) $match[2]));
    }
    if (preg_match('/^ci-economy-jobs ([1-9][0-9]{0,14}) ([1-9][0-9]{0,3})$/D', $command, $match)) {
        require_once __DIR__ . '/production-updates.php';
        outputJson(ciEconomyJobs((int) $match[1], (int) $match[2]));
    }
    if ($command === 'ci-status') {
        outputJson(['fullCi' => systemCiStatus(git(['rev-parse', 'HEAD']), true)]);
    }
    if ($command === 'deploy') {
        $release = updateReleaseState(true);
        if (in_array($release['state'], ['UP_TO_DATE', 'NO_APP_CHANGES'], true)) {
            outputJson(['started' => false, 'reason' => strtolower($release['state'])]);
        }
        if ($release['state'] !== 'UPDATE_AVAILABLE') throw new RuntimeException($release['reason']);
        outputJson(['started' => true, 'job' => startJob('deploy', $release['remoteSha'])]);
    }
    if (preg_match('/^rollback ([0-9a-f]{40})$/i', $command, $match)) {
        $target = ensureTarget($match[1]);
        $current = git(['rev-parse', 'HEAD']);
        if ($current === $target && updateRuntimeSha() === $target) {
            outputJson(['started' => false, 'reason' => 'already_on_target'] + snapshot());
        }
        outputJson(['started' => true, 'job' => startJob('rollback', $target)]);
    }
    if (preg_match('/^rollback-check ([0-9a-f]{40})$/D', $command, $match)) {
        $target = ensureTarget($match[1]);
        if (awsUpdateHost()) $baseline = rollbackContext($target)['baselineSha'];
        elseif (!releaseCiStatus($target)['verified']) throw new RuntimeException('target_ci_not_passed');
        else $baseline = git(['rev-parse', 'HEAD']);
        outputJson(['eligible' => true, 'target' => $target, 'impact' => updateImpact($baseline, $target, true)]);
    }
    throw new RuntimeException('command_not_allowed');
} catch (Throwable $error) {
    if ($error instanceof ProductionUpdateFailure) {
        outputJson(['error' => $error->reason, 'failure' => $error->result()], 1);
    }
    if (str_starts_with($command ?? '', 'production-')) {
        outputJson(['error' => 'host_operation_failed', 'failure' => ['step' => 'host_agent', 'reason' => 'host_operation_failed']], 1);
    }
    if (preg_match('/^rollback(?:-check)? /', $command ?? '')) {
        $reason = $error->getMessage();
        if (!in_array($reason, ['invalid_target', 'target_not_in_main_history',
            'target_not_in_recent_main_history', 'target_ci_not_passed', 'update_busy'], true)) {
            $reason = 'host_operation_failed';
        }
        outputJson(['error' => $reason, 'failure' => ['step' => 'verify_recovery_run',
            'reason' => $reason, 'httpStatus' => $reason === 'host_operation_failed' ? 503 : 409]], 1);
    }
    outputJson(['error' => substr($error->getMessage(), 0, 200)], 1);
}
