<?php
declare(strict_types=1);

require_once __DIR__ . '/verify-release-evidence.php';

const PRODUCTION_UPDATE_STATE = '/www/backup/app-updates/production';
const PRODUCTION_UPDATE_VAULT = '/www/server/app-update/production-vault';

final class ProductionUpdateFailure extends RuntimeException
{
    public function __construct(public readonly string $step, public readonly string $reason, int $status = 0)
    {
        parent::__construct($reason, $status);
    }

    public function result(): array
    {
        return ['step' => $this->step, 'reason' => $this->reason, 'httpStatus' => $this->getCode()];
    }
}

function productionRepository(): string
{
    return releaseEvidenceRepository();
}

function productionRequireRepository(array $info, string $requested, bool $allowPublic = true, ?array $source = null): bool
{
    $repositoryId = $source['repositoryId'] ?? PRODUCTION_REPOSITORY_ID;
    $public = ($info['private'] ?? null) === false;
    if ($public && $allowPublic) require_once __DIR__ . '/verify-release-ci.php';
    $reason = match (true) {
        $repositoryId < 1 || ($info['id'] ?? 0) !== $repositoryId => 'repository_id_mismatch',
        ($info['full_name'] ?? '') !== $requested => 'repository_name_mismatch',
        ($info['default_branch'] ?? '') !== 'main' => 'repository_default_branch_mismatch',
        isset($info['visibility']) && (!in_array($info['visibility'], ['private', 'public'], true) ||
            ($info['private'] ?? null) !== ($info['visibility'] === 'private')) => 'repository_not_approved',
        ($info['fork'] ?? false) || ($info['archived'] ?? false) || ($info['disabled'] ?? false) => 'repository_not_approved',
        isset($source['ownerType']) && releaseEvidenceRepositoryMetadata($info) !=
            array_intersect_key($source, array_flip(['repository','repositoryId','ownerId','ownerType','visibility']))
            => 'current_source_mismatch',
        isset($source['ownerId'], $info['owner']['id']) && $source['ownerId'] !== $info['owner']['id'] => 'current_source_mismatch',
        !$allowPublic && ($info['private'] ?? null) !== true => 'repository_not_private',
        ($info['private'] ?? null) !== true && (!$public || !releaseCiApprovedPublicRepository($info, $source))
            => 'repository_not_approved',
        default => null,
    };
    if ($reason !== null) throw new ProductionUpdateFailure('verify_repository', $reason);
    return $public;
}

function productionSha(string $value): bool
{
    return preg_match('/^[a-f0-9]{40}$/D', $value) === 1;
}

function productionRead(string $file): array
{
    return json_decode((string) @file_get_contents($file, false, null, 0, 262144), true) ?: [];
}

function productionWrite(string $file, array $data): void
{
    $directory = dirname($file);
    if ((!is_dir($directory) && !@mkdir($directory, 0700, true) && !is_dir($directory)) ||
        is_link($directory) || (fileperms($directory) & 0077)) {
        throw new ProductionUpdateFailure('save_state', 'state_unwritable');
    }
    $temp = tempnam($directory, '.update-');
    if ($temp === false) throw new ProductionUpdateFailure('save_state', 'state_unwritable');
    try {
        if (!chmod($temp, 0600) || file_put_contents($temp, json_encode($data, JSON_THROW_ON_ERROR)) === false ||
            !rename($temp, $file)) {
            throw new ProductionUpdateFailure('save_state', 'state_unwritable');
        }
    } finally {
        if (is_file($temp)) unlink($temp);
    }
}

function productionLock(string $name, string $dir = PRODUCTION_UPDATE_STATE)
{
    if ((!is_dir($dir) && !@mkdir($dir, 0700, true) && !is_dir($dir)) ||
        is_link($dir) || (fileperms($dir) & 0077)) {
        throw new ProductionUpdateFailure($name, 'state_unwritable');
    }
    $file = $dir . '/' . $name . '.lock';
    $lock = fopen($file, 'c');
    if (!$lock) throw new ProductionUpdateFailure($name, 'state_unwritable');
    chmod($file, 0600);
    if (!flock($lock, LOCK_EX | LOCK_NB)) {
        fclose($lock);
        throw new ProductionUpdateFailure($name, 'operation_in_progress');
    }
    return $lock;
}

function productionGithubReason(Throwable $error): string
{
    return match (true) {
        $error->getMessage() === 'github_evidence_token_missing' => 'host_token_missing',
        in_array($error->getCode(), [301, 302, 303, 307, 308], true) => 'repository_moved',
        $error->getCode() === 401 => 'github_token_invalid',
        $error->getCode() === 403 => 'github_permission_denied',
        $error->getCode() === 404 => 'github_resource_not_found',
        $error->getCode() === 409 => 'github_conflict',
        $error->getCode() === 422 => 'github_validation_failed',
        $error->getCode() === 429 => 'github_rate_limited',
        $error->getCode() >= 500 => 'github_server_error',
        default => 'github_unreachable',
    };
}

function productionApi(string $step, string $path, ?array $body = null, ?string $method = null, ?array $source = null): array
{
    // The GitHub Center needs repository Contents, Issues, Pull requests and
    // Actions access. Its previous read-token API returned 404 after owner transfer.
    require_once __DIR__ . '/verify-release-ci.php';
    $source ??= releaseEvidenceSource();
    if (releaseCiUsesGithubApp()) {
        require_once __DIR__ . '/production-provision.php';
        static $tokens = [];
        $id = $source['repositoryId'];
        return productionAppRequest($step, $tokens[$id] ??= productionInstallationToken(repositoryId: $id),
            $method ?? ($body === null ? 'GET' : 'POST'), productionRepoPath($source['repository']) . $path, $body);
    }

    try {
        return releaseEvidenceApi($path, $body, $method, $source);
    } catch (RuntimeException $error) {
        throw new ProductionUpdateFailure($step, productionGithubReason($error), $error->getCode());
    }
}

// Release operations read the exact main commit before dispatching Actions.
// Explicit token scopes replace (rather than extend) the installation grants.
function productionReleasePermissions(string $access): array
{
    if (!in_array($access, ['read', 'write'], true)) {
        throw new InvalidArgumentException('invalid_release_actions_access');
    }
    return ['actions' => $access, 'contents' => 'read'];
}

function productionReleaseApi(string $step, string $path, ?array $body = null, ?array $source = null): array
{
    require_once __DIR__ . '/verify-release-ci.php';
    $source ??= releaseEvidenceSource();
    if (!releaseCiUsesGithubApp()) return productionApi($step, $path, $body, source: $source);

    require_once __DIR__ . '/production-provision.php';
    static $tokens = [];
    $access = $body === null ? 'read' : 'write';
    $id = $source['repositoryId'];
    $token = $tokens[$id][$access] ??= productionInstallationToken(productionReleasePermissions($access), $id);
    return productionAppRequest($step, $token, $body === null ? 'GET' : 'POST',
        productionRepoPath($source['repository']) . $path, $body);
}

function productionCenterApi(array $source): Closure
{
    return static fn (string $step, string $path, ?array $body = null, ?string $method = null): array =>
        productionApi($step, $path, $body, $method, $source);
}

function githubCenterPage(string $kind, int $page, ?callable $api = null): array
{
    $paths = [
        'branches' => '/branches',
        'commits' => '/commits',
        'issues' => '/issues',
        'pulls' => '/pulls',
        'runs' => '/actions/runs',
        'releases' => '/releases',
        'tags' => '/tags',
        'workflows' => '/actions/workflows'
    ];
    if (!isset($paths[$kind]) || $page < 1 || $page > 100) throw new RuntimeException('github_request_invalid');
    $source = releaseEvidenceSource();
    $repo = $source['repository'];
    $api ??= productionCenterApi($source);
    $info = $api('verify_repository', '');
    $public = productionRequireRepository($info, $repo, source: $source);
    $items = $api('read_repository', $paths[$kind] . '?per_page=15&page=' . $page
        . (in_array($kind, ['issues', 'pulls'], true) ? '&state=all' : ''));
    if ($kind === 'runs') $items = $items['workflow_runs'] ?? [];
    if ($kind === 'workflows') $items = $items['workflows'] ?? [];
    $rows = [];
    foreach ($items as $row) {
        if (!is_array($row)) continue;
        $title = (string) ($row['title'] ?? $row['name'] ?? $row['tag_name'] ?? '');
        $status = (string) ($row['conclusion'] ?? $row['state'] ?? $row['status'] ?? '');
        $link = (string) ($row['html_url'] ?? '');
        if ($kind === 'issues' && isset($row['pull_request'])) continue;
        $sha = match ($kind) {
            'branches', 'tags' => $row['commit']['sha'] ?? null,
            'commits' => $row['sha'] ?? null,
            'runs' => $row['head_sha'] ?? null,
            'pulls' => $row['head']['sha'] ?? null,
            default => null
        };
        if (!is_string($sha) || !productionSha($sha)) $sha = null;
        $ref = match ($kind) {
            'runs' => $row['head_branch'] ?? '',
            'pulls' => $row['head']['ref'] ?? '',
            'releases' => $row['tag_name'] ?? '',
            default => ''
        };
        if ($kind === 'commits') {
            $title = explode("\n", (string) ($row['commit']['message'] ?? ''), 2)[0];
            if ($title === '') $title = substr($sha ?? '', 0, 12);
        }
        if (in_array($kind, ['branches', 'tags', 'commits'], true)) $status = substr($sha ?? '', 0, 12);
        if (in_array($kind, ['branches', 'tags'], true)) {
            $link = 'https://github.com/' . $repo . '/tree/' . rawurlencode($title);
        }
        if ($kind === 'pulls') {
            if (!empty($row['merged_at'])) $status = 'merged';
            elseif (($row['draft'] ?? false) && $status === 'open') $status = 'draft';
        }
        if ($kind === 'releases') {
            if ($title === '') $title = (string) $ref;
            $status = !empty($row['draft']) ? 'draft' : (!empty($row['prerelease']) ? 'prerelease' : 'published');
        }
        if ($title === '') continue;
        $date = $kind === 'commits' ? ($row['commit']['committer']['date'] ?? '')
            : ($row['updated_at'] ?? $row['published_at'] ?? $row['created_at'] ?? '');
        $rows[] = [
            'title' => githubCenterText($title, 260), 'status' => githubCenterText($status, 40),
            'url' => str_starts_with($link, 'https://github.com/' . $repo . '/') ? $link : '',
            'number' => isset($row['number']) ? (int) $row['number'] : null,
            'sha' => $sha, 'ref' => githubCenterText((string) $ref, 260),
            'updatedAt' => githubCenterText((string) $date, 40),
            'attempt' => $kind === 'runs' && is_int($row['run_attempt'] ?? null) ? $row['run_attempt'] : null,
            'runId' => $kind === 'runs' && is_int($row['id'] ?? null) ? $row['id'] : null,
            'controllable' => $kind === 'runs' && githubCenterControllableRun($row),
            'workflowPath' => $kind === 'workflows' && is_string($row['path'] ?? null)
                && preg_match('~^\.github/workflows/[^/\x00-\x1f]+\.ya?ml$~D', $row['path']) ? $row['path'] : null,
            'workflowId' => $kind === 'workflows' && is_int($row['id'] ?? null) ? $row['id'] : null
        ];
    }
    return ['repository' => $repo, 'repositoryId' => $info['id'], 'branch' => $info['default_branch'],
        'visibility' => $public ? 'public' : 'private',
        'rows' => $rows, 'next' => count($items) === 15 && $page < 100];
}

function githubCenterIssue(string $input): array
{
    $data = json_decode($input, true, 512, JSON_THROW_ON_ERROR);
    $title = $data['title'] ?? '';
    if (!is_string($title) || trim($title) === '' || strlen($title) > 240) throw new RuntimeException('github_request_invalid');
    $source = releaseEvidenceSource();
    $repo = $source['repository'];
    $api = productionCenterApi($source);
    productionRequireRepository($api('verify_repository', ''), $repo, source: $source);
    $issue = $api('create_issue', '/issues', ['title' => trim($title)]);
    $number = $issue['number'] ?? null;
    if (!is_int($number) || $number < 1) throw new RuntimeException('github_request_failed');
    return ['number' => $number, 'url' => 'https://github.com/' . $repo . '/issues/' . $number];
}

function githubCenterBranch(mixed $value): string
{
    if (!is_string($value) || !preg_match('~^[A-Za-z0-9][A-Za-z0-9_./-]{0,139}$~D', $value)
        || str_contains($value, '..')) throw new RuntimeException('github_request_invalid');
    foreach (explode('/', $value) as $part)
        if ($part === '' || str_starts_with($part, '.') || str_ends_with($part, '.') || str_ends_with($part, '.lock'))
            throw new RuntimeException('github_request_invalid');
    return $value;
}

function githubCenterText(string $value, int $limit): string
{
    $value = substr($value, 0, $limit);
    while ($value !== '' && preg_match('//u', $value) !== 1) $value = substr($value, 0, -1);
    return $value;
}

function githubCenterFiles(array $items): array
{
    $files = [];
    $patchBytes = 120000;
    foreach (array_slice($items, 0, 20) as $row) {
        if (!is_string($row['filename'] ?? null) || $row['filename'] === '') continue;
        $patch = (string) ($row['patch'] ?? '');
        $preview = githubCenterText($patch, min(4000, intdiv($patchBytes, 6)));
        $patchBytes -= max(0, strlen(json_encode($preview, JSON_INVALID_UTF8_SUBSTITUTE)) - 2);
        $files[] = [
            'name' => githubCenterText($row['filename'], 512),
            'previous' => githubCenterText((string) ($row['previous_filename'] ?? ''), 512),
            'status' => githubCenterText((string) ($row['status'] ?? ''), 24),
            'additions' => max(0, (int) ($row['additions'] ?? 0)),
            'deletions' => max(0, (int) ($row['deletions'] ?? 0)),
            'patch' => $preview,
            'shortened' => strlen($patch) > strlen($preview)
        ];
    }
    return $files;
}

function githubCenterDetail(array $input, ?callable $api = null): array
{
    $source = releaseEvidenceSource();
    $api ??= productionCenterApi($source);
    $repo = $source['repository'];
    $kind = $input['kind'] ?? '';
    if ($kind === 'compare') {
        $base = githubCenterBranch($input['base'] ?? null);
        $head = githubCenterBranch($input['head'] ?? null);
        productionRequireRepository($api('verify_repository', ''), $repo, source: $source);
        $path = '/compare/' . rawurlencode($base) . '...' . rawurlencode($head);
        $result = $api('compare_refs', $path . '?per_page=15&page=1');
        $commits = [];
        foreach (array_slice($result['commits'] ?? [], 0, 15) as $entry) {
            if (!productionSha($entry['sha'] ?? '')) continue;
            $message = explode("\n", (string) ($entry['commit']['message'] ?? ''), 2)[0];
            $commits[] = ['sha' => $entry['sha'], 'title' => githubCenterText($message, 300),
                'url' => 'https://github.com/' . $repo . '/commit/' . $entry['sha']];
        }
        $files = $result['files'] ?? [];
        return ['repositoryId' => $source['repositoryId'], 'status' => githubCenterText((string) ($result['status'] ?? ''), 24),
            'ahead' => (int) ($result['ahead_by'] ?? 0), 'behind' => (int) ($result['behind_by'] ?? 0),
            'files' => githubCenterFiles($files), 'commits' => $commits,
            'limited' => count($files) > 20 || (int) ($result['total_commits'] ?? 0) > count($commits),
            'url' => 'https://github.com/' . $repo . $path];
    }
    $number = $input['number'] ?? null;
    $page = $input['page'] ?? null;
    $revision = $input['revision'] ?? '';
    if ($kind !== 'pull' || !is_int($number) || $number < 1 || $number > 1000000000
        || !is_int($page) || $page < 1 || $page > 150
        || !is_string($revision) || ($revision !== '' && !productionSha($revision)))
        throw new RuntimeException('github_request_invalid');
    productionRequireRepository($api('verify_repository', ''), $repo, source: $source);
    $path = '/pulls/' . $number;
    $pull = $api('read_pull_request', $path);
    $baseSha = $pull['base']['sha'] ?? '';
    $headSha = $pull['head']['sha'] ?? '';
    if (($pull['number'] ?? 0) !== $number || ($pull['base']['repo']['id'] ?? 0) !== $source['repositoryId']
        || !productionSha($baseSha) || !productionSha($headSha))
        throw new RuntimeException('github_request_invalid');
    $key = sha1($source['repositoryId'] . ':' . $baseSha . ':' . $headSha);
    if ($revision !== '' && !hash_equals($key, $revision))
        throw new ProductionUpdateFailure('read_pull_request', 'github_pull_changed', 409);
    $files = $api('read_pull_files', $path . '/files?per_page=20&page=' . $page);
    $fresh = $api('read_pull_request', $path);
    if (($fresh['base']['repo']['id'] ?? 0) !== $source['repositoryId'] ||
        ($fresh['base']['sha'] ?? '') !== $baseSha || ($fresh['head']['sha'] ?? '') !== $headSha)
        throw new ProductionUpdateFailure('read_pull_request', 'github_pull_changed', 409);
    $total = (int) ($pull['changed_files'] ?? 0);
    return ['repositoryId' => $source['repositoryId'], 'number' => $number,
        'state' => $fresh['state'] ?? null, 'merged' => $fresh['merged'] ?? null,
        'revision' => $key, 'head' => $headSha, 'base' => $baseSha, 'total' => $total,
        'files' => githubCenterFiles($files), 'next' => count($files) === 20 && $page < 150 && ($page * 20 < $total),
        'url' => 'https://github.com/' . $repo . '/pull/' . $number . '/files'];
}

function githubCenterControllableRun(array $run): bool
{
    return ($run['event'] ?? '') === 'pull_request'
        && in_array($run['path'] ?? '', [
            '.github/workflows/ci.yml', '.github/workflows/code-editor.yml',
            '.github/workflows/admin-operations.yml', '.github/workflows/ui6-admin.yml', '.github/workflows/ui-ci.yml',
            '.github/workflows/security-ci.yml', '.github/workflows/operations-ci.yml',
            '.github/workflows/nginx-manager.yml', '.github/workflows/incident-center.yml'
        ], true);
}

function githubCenterRun(int $runId, ?callable $api = null): array
{
    if ($runId < 1) throw new RuntimeException('github_request_invalid');
    $source = releaseEvidenceSource();
    $api ??= productionCenterApi($source);
    $repo = $source['repository'];
    productionRequireRepository($api('verify_repository', ''), $repo, source: $source);
    $url = 'https://github.com/' . $repo . '/actions/runs/' . $runId;
    $run = $api('read_workflow_run', '/actions/runs/' . $runId);
    if (($run['id'] ?? 0) !== $runId || ($run['repository']['id'] ?? 0) !== $source['repositoryId'])
        throw new RuntimeException('github_request_invalid');
    $response = $api('read_workflow_jobs', '/actions/runs/' . $runId . '/jobs?per_page=20');
    $jobs = [];
    foreach ($response['jobs'] ?? [] as $job) {
        if (!is_int($job['id'] ?? null) || ($job['run_id'] ?? null) !== $runId) continue;
        $steps = [];
        foreach (array_slice($job['steps'] ?? [], 0, 25) as $step)
            $steps[] = ['name' => githubCenterText((string) ($step['name'] ?? ''), 160),
                'status' => githubCenterText((string) ($step['conclusion'] ?? $step['status'] ?? ''), 35)];
        $jobs[] = ['name' => githubCenterText((string) ($job['name'] ?? ''), 160),
            'status' => githubCenterText((string) ($job['conclusion'] ?? $job['status'] ?? ''), 35),
            'url' => $url . '/job/' . $job['id'], 'steps' => $steps];
    }
    return ['url' => $url, 'jobs' => $jobs, 'total' => (int) ($response['total_count'] ?? 0),
        'repositoryId' => $source['repositoryId'], 'runId' => $runId, 'sha' => $run['head_sha'] ?? null,
        'attempt' => $run['run_attempt'] ?? null,
        'pullRequestCheck' => githubCenterControllableRun($run) && ($run['conclusion'] ?? null) === 'failure',
        'attemptBound' => isset($run['run_attempt']) && !empty($jobs) && count($jobs) === count($response['jobs']) &&
            !array_filter($response['jobs'], static fn($job) => ($job['run_attempt'] ?? null) !== $run['run_attempt'] ||
                ($job['head_sha'] ?? null) !== ($run['head_sha'] ?? null))];
}

function githubCenterWrite(string $input, ?callable $api = null): array
{
    $source = releaseEvidenceSource();
    $api ??= productionCenterApi($source);
    $data = json_decode($input, true, 512, JSON_THROW_ON_ERROR);
    $action = $data['action'] ?? '';
    $repo = $source['repository'];
    productionRequireRepository($api('verify_repository', ''), $repo, source: $source);
    if ($action === 'selected_unit_tests') {
        $files = $data['files'] ?? null;
        $caseId = $data['caseId'] ?? '';
        $request = $data['requestId'] ?? null;
        if (!is_array($files) || !array_is_list($files) || !count($files) || count($files) > 8 ||
            !is_string($caseId) || ($caseId !== '' && (count($files) !== 1 || !preg_match('/^[a-f0-9]{64}$/D', $caseId))) ||
            !is_string($request) || !preg_match('/^[a-f0-9]{24}$/D', $request) ||
            ($data['repositoryId'] ?? null) !== $source['repositoryId'] ||
            ($data['generation'] ?? null) !== productionSourceIdentity($source)['generation'] ||
            !is_string($data['sha'] ?? null) || !productionSha($data['sha']))
            throw new RuntimeException('github_workflow_not_allowed');
        foreach ($files as $file) {
            if (!is_string($file) || strlen($file) > 200 || str_contains($file, '..') ||
                !preg_match('~^test/unit/[a-zA-Z0-9_][\w.-]*\.test\.js$~D', $file) ||
                preg_match('~(?:^|[-/])(?:android|notifyvn|twa|bubblewrap)(?:[-.]|$)~i', $file))
                throw new RuntimeException('github_workflow_not_allowed');
        }
        if (count(array_unique($files)) !== count($files)) throw new RuntimeException('github_workflow_not_allowed');
        $main = $api('read_branch', '/git/ref/heads/main');
        if (($main['object']['sha'] ?? null) !== $data['sha']) throw new RuntimeException('github_workflow_state_changed');
        $api('dispatch_selected_tests', '/actions/workflows/ci-selected.yml/dispatches', [
            'ref' => 'main', 'inputs' => ['sha' => $data['sha'], 'request_id' => $request, 'case_id' => $caseId,
                'files' => json_encode($files, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)]
        ]);
        return ['accepted' => true, 'requestId' => $request];
    }
    // Only advisory workflows reviewed independently of mandatory CI and release checks.
    if ($action === 'optional_workflow_state') {
        $file = $data['file'] ?? null;
        $id = $data['workflowId'] ?? null;
        $enabled = $data['enabled'] ?? null;
        if (!in_array($file, ['admission-shadow.yml', 'standalone-image-preview.yml'], true)
            || !is_bool($enabled) || !is_int($id) || $id < 1
            || ($data['repositoryId'] ?? null) !== $source['repositoryId']
            || !is_string($data['sha'] ?? null) || !productionSha($data['sha']))
            throw new RuntimeException('github_workflow_not_allowed');
        $path = '/actions/workflows/'.$id;
        $check = static function (string $state) use ($api, $id, $path, $file): void {
            $row = $api('read_studio_workflow', $path);
            if (($row['id'] ?? null) !== $id || ($row['path'] ?? null) !== '.github/workflows/'.$file
                || ($row['state'] ?? null) !== $state) throw new RuntimeException('github_workflow_state_changed');
        };
        $check($enabled ? 'disabled_manually' : 'active');
        $main = $api('read_branch', '/git/ref/heads/main');
        if (($main['object']['sha'] ?? '') !== $data['sha']) throw new RuntimeException('github_workflow_state_changed');
        $api('set_studio_workflow', $path.($enabled ? '/enable' : '/disable'), null, 'PUT');
        $check($enabled ? 'active' : 'disabled_manually');
        return ['workflowId' => $id, 'enabled' => $enabled, 'accepted' => true];
    }
    if (in_array($action, ['run_rerun_failed', 'run_rerun', 'run_cancel'], true)) {
        $runId = $data['runId'] ?? null;
        if (!is_int($runId) || $runId < 1) throw new RuntimeException('github_request_invalid');
        $bound = $action === 'run_rerun' || array_key_exists('runAttempt', $data) || array_key_exists('runSha', $data);
        if ($bound && (!is_int($data['runAttempt'] ?? null) || $data['runAttempt'] < 1 ||
            $data['runAttempt'] > 9999 || !is_string($data['runSha'] ?? null) || !productionSha($data['runSha'])))
            throw new RuntimeException('github_request_invalid');
        $path = '/actions/runs/' . $runId;
        $run = $api('read_workflow_run', $path);
        if (($run['id'] ?? 0) !== $runId || ($run['repository']['id'] ?? 0) !== $source['repositoryId']
            || !githubCenterControllableRun($run))
            throw new RuntimeException('github_workflow_not_allowed');
        if ($bound && (($run['run_attempt'] ?? 0) !== $data['runAttempt'] || ($run['head_sha'] ?? '') !== $data['runSha']))
            throw new RuntimeException('github_workflow_state_changed');
        if ($action === 'run_rerun_failed') {
            if (($run['status'] ?? '') !== 'completed' || !in_array($run['conclusion'] ?? '', ['failure', 'timed_out'], true))
                throw new RuntimeException('github_workflow_state_changed');
            $api('rerun_workflow_jobs', $path . '/rerun-failed-jobs', []);
        } elseif ($action === 'run_rerun') {
            if (($run['status'] ?? '') !== 'completed' || !in_array($run['conclusion'] ?? '', ['failure', 'timed_out', 'cancelled'], true))
                throw new RuntimeException('github_workflow_state_changed');
            $api('rerun_workflow_run', $path . '/rerun', []);
        } else {
            if (!in_array($run['status'] ?? '', ['queued', 'in_progress', 'waiting', 'pending'], true))
                throw new RuntimeException('github_workflow_state_changed');
            $api('cancel_workflow_run', $path . '/cancel', []);
        }
        return ['runId' => $runId, 'accepted' => true];
    }
    if ($action === 'branch_create') {
        $base = githubCenterBranch($data['base'] ?? null);
        $branch = githubCenterBranch($data['branch'] ?? null);
        $sha = $data['sha'] ?? '';
        if (!is_string($sha) || !productionSha($sha) || $branch === 'main' || $branch === $base)
            throw new RuntimeException('github_request_invalid');
        $current = $api('read_branch', '/git/ref/heads/' . rawurlencode($base));
        if (($current['ref'] ?? '') !== 'refs/heads/' . $base || ($current['object']['sha'] ?? '') !== $sha)
            throw new RuntimeException('github_branch_changed');
        $result = $api('create_branch', '/git/refs', ['ref' => 'refs/heads/' . $branch, 'sha' => $sha]);
        if (($result['ref'] ?? '') !== 'refs/heads/' . $branch || ($result['object']['sha'] ?? '') !== $sha)
            throw new RuntimeException('github_request_failed');
        return ['branch' => $branch, 'sha' => $sha];
    }
    if ($action === 'draft_pr') {
        $head = githubCenterBranch($data['head'] ?? null);
        $title = $data['title'] ?? '';
        if ($head === 'main' || !is_string($title) || trim($title) === '' || strlen($title) > 240)
            throw new RuntimeException('github_request_invalid');
        $pr = $api('create_pull_request', '/pulls', ['base' => 'main', 'head' => $head,
            'title' => trim($title), 'draft' => true]);
        $number = $pr['number'] ?? null;
        if (!is_int($number) || $number < 1 || ($pr['draft'] ?? false) !== true)
            throw new RuntimeException('github_request_failed');
        return ['number' => $number, 'url' => 'https://github.com/' . $repo . '/pull/' . $number];
    }
    $number = $data['number'] ?? null;
    if (!in_array($action, ['issue_close', 'issue_reopen', 'issue_comment'], true)
        || !is_int($number) || $number < 1 || $number > 1000000000)
        throw new RuntimeException('github_request_invalid');
    $path = '/issues/' . $number;
    $issue = $api('read_issue', $path);
    if (($issue['number'] ?? 0) !== $number || isset($issue['pull_request']))
        throw new RuntimeException('github_request_invalid');
    if ($action === 'issue_comment') {
        $body = $data['body'] ?? '';
        if (!is_string($body) || trim($body) === '' || strlen($body) > 5000)
            throw new RuntimeException('github_request_invalid');
        $comment = $api('comment_issue', $path . '/comments', ['body' => trim($body)]);
        if (!is_int($comment['id'] ?? null)) throw new RuntimeException('github_request_failed');
        return ['number' => $number, 'comment' => $comment['id']];
    }
    $state = $action === 'issue_close' ? 'closed' : 'open';
    if (($issue['state'] ?? '') !== $state) {
        $updated = $api('update_issue', $path, ['state' => $state], 'PATCH');
        if (($updated['number'] ?? null) !== $number || ($updated['state'] ?? '') !== $state)
            throw new RuntimeException('github_request_failed');
    }
    return ['number' => $number, 'state' => $state];
}

function productionWorkflowRuns(string $workflow, ?callable $api = null, ?array $source = null): array
{
    $api ??= static fn (string $step, string $path): array => productionReleaseApi($step, $path, source: $source);
    return $api('read_' . $workflow, '/actions/workflows/' . $workflow . '.yml/runs?branch=main&event=workflow_dispatch&per_page=20')['workflow_runs'] ?? [];
}

function productionActive(string $status): bool
{
    return in_array($status, ['requested', 'queued', 'in_progress', 'waiting', 'pending', 'requested_unconfirmed'], true);
}

function productionRun(array $run, string $workflow, string $repo, int $repositoryId = PRODUCTION_REPOSITORY_ID): ?array
{
    $id = (int) ($run['id'] ?? 0);
    $attempt = (int) ($run['run_attempt'] ?? 0);
    $path = '.github/workflows/' . $workflow . '.yml';
    if ($repositoryId < 1 || $id < 1 || $attempt < 1 || ($run['path'] ?? '') !== $path || ($run['head_branch'] ?? '') !== 'main' ||
        ($run['event'] ?? '') !== 'workflow_dispatch' ||
        ($run['repository']['id'] ?? null) !== $repositoryId) {
        return null;
    }
    $title = (string) ($run['display_title'] ?? '');
    $target = '';
    $source = 'github';
    $correlation = '';
    $actor = $run['triggering_actor']['login'] ?? $run['actor']['login'] ?? '';
    if (!is_string($actor) || !preg_match('/^[a-z0-9][a-z0-9-]{0,38}(?:\[bot\])?$/iD', $actor)) $actor = '';
    if ($workflow === 'deploy') {
        if (preg_match('/^Deploy ([a-f0-9]{40}) · (auto|admin|github)(?: · ([a-f0-9]{24}))?$/uD', $title, $parts)) {
            [, $target, $source] = $parts;
            $correlation = $parts[3] ?? '';
        } elseif ($title === 'Deploy Production' && productionSha((string) ($run['head_sha'] ?? ''))) {
            $target = $run['head_sha'];
            if (($run['actor']['login'] ?? '') === 'github-actions[bot]') $source = 'auto';
        } else {
            return null;
        }
    } elseif ($workflow === 'release-evidence') {
        if (!preg_match('/^Release Evidence ([1-9][0-9]{0,15})$/D', $title, $parts)) return null;
        $correlation = $parts[1];
    }
    return [
        'repository' => $repo, 'repositoryId' => $repositoryId,
        'runId' => $id, 'attempt' => $attempt, 'sha' => $target, 'source' => $source,
        'correlation' => $correlation, 'githubActor' => $actor, 'status' => (string) ($run['status'] ?? ''),
        'conclusion' => $run['conclusion'] ?? null,
        'startedAt' => $run['run_started_at'] ?? $run['created_at'] ?? null,
        'updatedAt' => $run['updated_at'] ?? null, 'url' => 'https://github.com/' . $repo . '/actions/runs/' . $id,
    ];
}

function productionRunResult(array $run, array $event, array $release = []): array
{
    if (($event['sha'] ?? null) !== $run['sha'] ||
        !preg_match('/^[a-z0-9_:-]{3,100}$/D', (string) ($event['phase'] ?? ''))) return $run;
    if (isset($event['version']) && (($event['version'] ?? 0) !== 1 ||
        ($event['repositoryId'] ?? 0) !== ($run['repositoryId'] ?? PRODUCTION_REPOSITORY_ID) ||
        ($event['repository'] ?? '') !== $run['repository'] ||
        ($event['runId'] ?? 0) !== $run['runId'] || ($event['attempt'] ?? 0) !== $run['attempt'] ||
        ($event['environment'] ?? '') !== 'production' || ($event['targetSha'] ?? '') !== $run['sha'] ||
        !productionSha((string) ($event['baselineSha'] ?? '')))) return $run;

    $phase = $event['phase'];
    $hasOutcome = in_array($phase, ['deployed', 'up_to_date', 'no_app_changes', 'post_verification_pending'], true);
    $observedAt = is_string($event['observedAt'] ?? null) ? strtotime($event['observedAt']) : false;
    $verifiedAt = is_string($release['runtime']['verifiedAt'] ?? null) ? strtotime($release['runtime']['verifiedAt']) : false;
    if (isset($event['version']) && $hasOutcome) {
        if ($observedAt === false ||
            !is_string($event['analysisHash'] ?? null) || !preg_match('/^[a-f0-9]{64}$/D', $event['analysisHash']) ||
            !is_string($event['policyVersion'] ?? null) || !preg_match('/^[a-f0-9]{64}$/D', $event['policyVersion']) ||
            ($event['deploymentPerformed'] ?? null) !== in_array($phase, ['deployed', 'post_verification_pending'], true) ||
            (($phase === 'up_to_date' || $phase === 'no_app_changes') &&
                ($event['baselineSha'] === $run['sha']) !== ($phase === 'up_to_date'))) return $run;
        $image = $event['runtime']['image'] ?? null;
        if (!is_string($image) || !preg_match('/^sha256:[a-f0-9]{64}$/D', $image)) return $run;
        if ($phase !== 'post_verification_pending' &&
            (($event['runtime']['state'] ?? '') !== 'VERIFIED' ||
                ($event['runtime']['deployedSha'] ?? '') !== ($phase === 'deployed' ? $run['sha'] : $event['baselineSha']))) return $run;
    }
    $run['host'] = $event;
    $run['outcome'] = match (true) {
        in_array($phase, ['rolled_back', 'recovery_required', 'scope_blocked'], true) => $phase,
        isset($event['version']) && $hasOutcome && $run['status'] === 'completed' &&
            $run['conclusion'] !== 'success' &&
            in_array($event['recoveryCoordinator']['state'] ?? '', ['syncing', 'failed'], true)
            => 'recovery_coordinator_pending',
        $run['status'] !== 'completed' || $run['conclusion'] !== 'success' => null,
        !isset($event['version']) => 'success_unverified',
        $phase === 'post_verification_pending' && $observedAt !== false && $verifiedAt !== false &&
            ($release['repository'] ?? '') === $run['repository'] &&
            ($release['runtime']['state'] ?? '') === 'VERIFIED' &&
            ($release['runtime']['deployedSha'] ?? '') === $run['sha'] &&
            $verifiedAt >= $observedAt && ($release['runtime']['image'] ?? '') === $event['runtime']['image'] => 'deployed',
        $hasOutcome => $phase,
        default => 'success_unverified',
    };
    return $run;
}

function productionSteps(array $run, string $workflow, ?callable $api = null): array
{
    $api ??= 'productionReleaseApi';
    $id = $run['runId'];
    $jobPath = '/actions/runs/' . $id . '/attempts/' . $run['attempt'] . '/jobs?per_page=30';
    try {
        $jobs = $api('read_jobs', $jobPath)['jobs'] ?? [];
        $steps = [];
        foreach (array_slice($jobs, 0, 8) as $job) {
            foreach (array_slice($job['steps'] ?? [], 0, 25) as $step) {
                $clean = static function ($value, int $length): string {
                    preg_match('/^.{0,' . $length . '}/us', (string) $value, $match);
                    return $match[0] ?? '';
                };
                $name = $clean($step['name'] ?? '', 125);
                if ($name === '' || $name === 'Set up job' || $name === 'Complete job' || str_starts_with($name, 'Post ')) continue;
                $steps[] = [
                    'name' => $clean($job['name'] ?? '', 100) . ' / ' . $name,
                    'status' => $step['status'] ?? '', 'conclusion' => $step['conclusion'] ?? null,
                    'startedAt' => $step['started_at'] ?? null, 'finishedAt' => $step['completed_at'] ?? null,
                ];
                if (count($steps) >= 30) break 2;
            }
        }
        $run['steps'] = $steps;
    } catch (ProductionUpdateFailure $error) {
        $run['jobsError'] = $error->result();
    }
    return $workflow === 'deploy' ? productionObserveRun($run) : $run;
}

// Older controllers reported a generic Docker failure. Only infer the phase if
// the matching journal ends with the same failure as the host receipt.
function productionFailureContext(array $run, array $entries): array
{
    if (($run['host']['phase'] ?? '') !== 'deployment_failed' ||
        ($run['host']['reason'] ?? '') !== 'command_failed:docker') return $run;
    $last = array_pop($entries);
    if (($last['phase'] ?? '') !== 'deployment_failed' || ($last['reason'] ?? '') !== 'command_failed:docker') return $run;
    foreach (array_reverse($entries) as $entry) {
        if (!isset($entry['phase'])) continue;
        $run['host']['reason'] = match ($entry['phase']) {
            'verified_backup_and_journal' => 'docker_backup_phase_failed',
            'building_image' => 'docker_image_phase_failed',
            default => 'command_failed:docker',
        };
        break;
    }
    return $run;
}

function productionObserveRun(array $run, bool $withJournal = false): array
{
    if (!isset($run['runId'], $run['attempt'])) return $run;
    $file = PRODUCTION_UPDATE_STATE . '/runs/' . $run['runId'] . '-' . $run['attempt'];
    if (productionActive($run['status']) || !isset($run['outcome']) ||
        in_array($run['outcome'], ['success_unverified', 'post_verification_pending', 'recovery_coordinator_pending', 'recovery_required'], true)) {
        $event = productionRead($file . '.json');
        $release = ($event['phase'] ?? '') === 'post_verification_pending' && function_exists('updateReleaseState')
            ? updateReleaseState() : [];
        $run = productionRunResult($run, $event, $release);
        if (($run['outcome'] ?? '') === 'deployed' && ($event['phase'] ?? '') === 'post_verification_pending') {
            $run['reconciledRuntime'] = array_intersect_key($release['runtime'], array_flip(['state', 'deployedSha', 'image', 'verifiedAt']));
        }
        if ($run['status'] === 'completed' && $run['conclusion'] === 'success' && !isset($run['outcome'])) {
            $run['outcome'] = 'success_unverified';
        }
    }
    if ($withJournal) {
        $journal = productionRead($file . '.journal.json');
        if (($journal['sha'] ?? null) === $run['sha'] && is_array($journal['entries'] ?? null)) {
            $run['journal'] = array_slice($journal['entries'], -100);
            $run = productionFailureContext($run, $run['journal']);
        }
    }
    return $run;
}

function productionRecoveryRecord(string $path): array
{
    $st = @lstat($path);
    if (!$st || $st['uid'] !== 0 || ($st['mode'] & 0170077) !== 0100000 ||
        $st['size'] > 262144 || $st['nlink'] !== 1) return [];
    return productionRead($path);
}

function productionRecoveryView(array $event, array $source, array $ticket): ?array
{
    // Never forward the private transaction journal, raw errors, backup paths or CI credentials.
    if (($event['environment'] ?? '') !== 'production' ||
        ($event['repositoryId'] ?? 0) < 1 || ($event['repositoryId'] ?? 0) !== ($source['repositoryId'] ?? null) ||
        ($event['repository'] ?? '') !== ($source['repository'] ?? null) ||
        !preg_match('/^[a-f0-9]{32}$/D', (string) ($event['transaction'] ?? '')) ||
        !preg_match('/^[1-9][0-9]{0,15}$/D', (string) ($event['runId'] ?? '')) ||
        !preg_match('/^[1-9][0-9]{0,3}$/D', (string) ($event['attempt'] ?? '')) ||
        !productionSha((string) ($event['targetSha'] ?? '')) || !productionSha((string) ($event['baselineSha'] ?? '')) ||
        !in_array($event['attempts'] ?? null, [0, 1, 2], true) ||
        !in_array($event['mode'] ?? '', ['observe', 'confirm', 'restore', 'queue'], true) ||
        !in_array($event['phase'] ?? '', ['active', 'rolled_back', 'checking', 'confirming', 'restoring',
            'blocked', 'waiting_ci', 'waiting', 'providers_verified', 'fleet_verified', 'writers_fenced',
            'post_verification_pending', 'needs_restore', 'would_confirm', 'would_restore'], true)) return null;
    $view = array_intersect_key($event, array_flip(['repositoryId', 'repository', 'transaction', 'mode', 'phase',
        'targetSha', 'baselineSha', 'attempts']));
    $view['runId'] = (int) $event['runId'];
    $view['attempt'] = (int) $event['attempt'];
    $view['alert'] = ($event['alert'] ?? false) === true;
    foreach (['observedAt', 'nextCheck'] as $key) {
        $at = is_string($event[$key] ?? null) ? strtotime($event[$key]) : false;
        $view[$key] = $at ? gmdate('c', $at) : null;
    }
    if (!$view['observedAt']) return null;
    $view['sourceSha'] = productionSha((string) ($event['sourceSha'] ?? '')) ? $event['sourceSha'] : null;
    foreach (['reason' => $event['reason'] ?? '', 'failure' => $event['failure']['reason'] ?? '',
              'step' => $event['failure']['step'] ?? ''] as $key => $value) {
        $view[$key] = is_string($value) && preg_match('/^[a-z0-9_:-]{1,100}$/D', $value) ? $value : null;
    }
    if (($ticket['state'] ?? '') === 'waiting' && ($ticket['environment'] ?? '') === 'production' &&
        ($ticket['repository'] ?? '') === $view['repository'] && ($ticket['repositoryId'] ?? 0) === $view['repositoryId'] &&
        ($ticket['transaction'] ?? '') === $view['transaction'] && ($ticket['created'] ?? 0) >= time() - 1800 &&
        productionSha((string) ($ticket['sha'] ?? ''))) $view['pendingSha'] = $ticket['sha'];
    return $view;
}

function productionObserveRuns(array $snapshot): array
{
    $snapshot['runs'] = array_map(static fn ($run) => productionObserveRun($run, true), $snapshot['runs'] ?? []);
    $event = productionRecoveryRecord(PRODUCTION_UPDATE_STATE . '/source-recovery.json');
    $recovery = productionRecoveryView($event, $snapshot,
        productionRecoveryRecord('/var/lib/quangit-release/aws-source/pending-deploy.json'));
    if ($recovery) $snapshot['recovery'] = $recovery;
    return $snapshot;
}

function productionPending(array $reservation, array $runs, ?array $source = null): ?array
{
    $source ??= releaseEvidenceSource();
    if ($source['repositoryId'] < 1 || !isset($reservation['correlation']) ||
        ($reservation['repository'] ?? '') !== $source['repository'] ||
        ($reservation['repositoryId'] ?? PRODUCTION_REPOSITORY_ID) !== $source['repositoryId']) return null;
    foreach ($runs as $run) {
        if (($run['correlation'] ?? '') === $reservation['correlation'] && $run['sha'] === $reservation['sha'] &&
            ($run['repositoryId'] ?? PRODUCTION_REPOSITORY_ID) === $source['repositoryId']) return null;
    }
    $age = time() - (int) $reservation['requested'];
    return $reservation + [
        'source' => 'admin', 'status' => $age < 120 ? 'requested' : ($age < 600 ? 'requested_unconfirmed' : 'dispatch_not_found'),
        'startedAt' => gmdate('c', $reservation['requested']),
        'error' => $age < 120 ? null : ['step' => 'dispatch_deploy', 'reason' => 'dispatch_unconfirmed'],
    ];
}

function productionSourceIdentity(array $source, ?array $profile = null): array
{
    $profile ??= productionRead(PRODUCTION_UPDATE_STATE . '/provision.json');
    if ($source['repositoryId'] < 1 || $source !== releaseEvidenceSource()) {
        throw new RuntimeException('production_source_changed');
    }
    $generation = hash('sha256', implode(':', [$source['repository'], $source['repositoryId'],
        $profile['activeProfile'] ?? '', $profile['revision'] ?? 0]));
    return ['repositoryId' => $source['repositoryId'], 'repository' => $source['repository'], 'generation' => $generation];
}

function productionStatus(?array $fullCi = null): array
{
    $source = releaseEvidenceSource();
    $repo = $source['repository'];
    $id = $source['repositoryId'];
    $profileFile = PRODUCTION_UPDATE_STATE . '/provision.json';
    $profile = productionRead($profileFile);
    $generation = productionSourceIdentity($source, $profile)['generation'];
    $cacheFile = PRODUCTION_UPDATE_STATE . '/status.json';
    $cache = productionRead($cacheFile);
    if (($cache['generation'] ?? null) !== $generation || ($cache['fullCiRun'] ?? null) !== ($fullCi['runId'] ?? null)) $cache = [];
    $now = time();
    if (($cache['fetched'] ?? 0) > $now - 12 || ($cache['historyNextReadAt'] ?? 0) > $now)
        return productionObserveRuns($cache);
    $base = ['version' => 2, 'repository' => $repo, 'repositoryId' => $id, 'generation' => $generation,
        'fullCiRun' => $fullCi['runId'] ?? null, 'fetched' => $now];
    try {
        $runs = array_values(array_filter(array_map(
            fn ($run) => productionRun($run, 'deploy', $repo, $id),
            productionWorkflowRuns('deploy', source: $source)
        )));
        $pending = productionPending(productionRead(PRODUCTION_UPDATE_STATE . '/dispatch.json'), $runs, $source);
        usort($runs, static fn($a, $b) =>
            ((int) productionActive($b['status']) <=> (int) productionActive($a['status'])) ?: ($b['runId'] <=> $a['runId']));
        $base['runs'] = array_slice($runs, 0, 10);
        $previous = [];
        foreach ($cache['runs'] ?? [] as $old) {
            if (isset($old['runId'], $old['attempt'])) $previous[$old['runId'] . '-' . $old['attempt']] = $old;
        }
        $jobsUnavailable = false;
        foreach ($base['runs'] as &$run) {
            $old = $previous[$run['runId'] . '-' . $run['attempt']] ?? null;
            $retained = $run['status'] === 'completed' && $old && $old['status'] === 'completed' &&
                ($old['updatedAt'] ?? null) === $run['updatedAt'] && isset($old['steps']) &&
                !in_array($old['outcome'] ?? null, ['success_unverified', 'post_verification_pending'], true);
            if ($retained) $run += $old;
            elseif (!$jobsUnavailable) {
                $run = productionSteps($run, 'deploy');
                $jobsUnavailable = isset($run['jobsError']);
            }
        }
        unset($run);
        if ($pending) array_unshift($base['runs'], $pending);
        $base['historyObservedAt'] = time();
    } catch (ProductionUpdateFailure $error) {
        $base['runs'] = $cache['runs'] ?? [];
        $base['error'] = $error->result();
        $base['historyObservedAt'] = $cache['historyObservedAt'] ?? null;
        $failures = min(4, 1 + (int) ($cache['historyFailures'] ?? 0));
        $base['historyFailures'] = $failures;
        $base['historyNextReadAt'] = $now + min(240, 15 * (2 ** $failures)) + random_int(0, 5);
    }
    if (!empty($fullCi['runId'])) {
        try {
            foreach (productionWorkflowRuns('release-evidence', source: $source) as $candidate) {
                $run = productionRun($candidate, 'release-evidence', $repo, $id);
                if ($run && $run['correlation'] === (string) $fullCi['runId']) {
                    $base['evidence'] = productionSteps($run, 'release-evidence');
                    break;
                }
            }
            $base['evidenceObservedAt'] = time();
        } catch (ProductionUpdateFailure $error) {
            $base['evidenceError'] = $error->result();
            $base['evidence'] = $cache['evidence'] ?? null;
            $base['evidenceObservedAt'] = $cache['evidenceObservedAt'] ?? null;
        }
    }
    if ($profile !== productionRead($profileFile) || $source !== releaseEvidenceSource()) {
        return ['version' => 2, 'repository' => $repo, 'runs' => [],
            'error' => ['step' => 'read_release_history', 'reason' => 'release_observation_changed']];
    }
    productionWrite($cacheFile, $base);
    return productionObserveRuns($base);
}

function productionDispatch(string $target, callable $releaseState): array
{
    if (!productionSha($target)) throw new ProductionUpdateFailure('check_deploy_sha', 'release_identity_mismatch');
    $lock = productionLock('dispatch_deploy');
    try {
        $source = releaseEvidenceSource();
        $repo = $source['repository'];
        $id = $source['repositoryId'];
        require_once __DIR__ . '/production-app.php';
        productionRequireActiveSourceApproval($source);
        productionRequireRepository(productionReleaseApi('verify_repository', '', source: $source), $repo, source: $source);
        $main = productionReleaseApi('check_deploy_sha', '/branches/main', source: $source);
        if (($main['commit']['sha'] ?? '') !== $target) throw new ProductionUpdateFailure('check_deploy_sha', 'main_sha_changed');
        $release = $releaseState();
        if (($release['repositoryId'] ?? PRODUCTION_REPOSITORY_ID) !== $id || ($release['remoteSha'] ?? '') !== $target) {
            throw new ProductionUpdateFailure('check_deploy_sha', $release['reason'] ?? 'main_sha_changed', 409);
        }
        if (in_array($release['state'], ['UP_TO_DATE', 'NO_APP_CHANGES'], true)) {
            return ['started' => false, 'reason' => strtolower($release['state'])];
        }
        if ($release['state'] !== 'UPDATE_AVAILABLE' || empty($release['analysis']['analysisHash'])) {
            throw new ProductionUpdateFailure('check_deploy_sha', $release['reason'] ?? 'release_analysis_unavailable', 409);
        }
        if (!releaseCiStatus($target, forDispatch: true)['verified']) {
            throw new ProductionUpdateFailure('check_deploy_sha', 'target_ci_not_passed', 409);
        }
        $runs = array_values(array_filter(array_map(fn ($run) => productionRun($run, 'deploy', $repo, $id),
            productionWorkflowRuns('deploy', source: $source))));
        foreach ($runs as $run) {
            if (productionActive($run['status'])) {
                return ['started' => false, 'reason' => 'already_running', 'job' => $run];
            }
        }
        $recovery = productionRecoveryView(
            productionRecoveryRecord(PRODUCTION_UPDATE_STATE . '/source-recovery.json'), $source, []);
        if ($recovery && !in_array($recovery['phase'], ['active', 'rolled_back'], true) &&
            ($recovery['mode'] !== 'queue' || $recovery['phase'] === 'blocked')) {
            throw new ProductionUpdateFailure('check_deploy_sha', 'unfinished_release_requires_recovery', 409);
        }
        $file = PRODUCTION_UPDATE_STATE . '/dispatch.json';
        $pending = productionPending(productionRead($file), $runs, $source);
        if ($pending && $pending['requested'] > time() - 600) {
            return ['started' => false, 'reason' => $pending['status'], 'job' => $pending];
        }
        productionRequireActiveSourceApproval($source);
        $reservation = [
            'repository' => $repo, 'repositoryId' => $id, 'sha' => $target,
            'requested' => time(), 'correlation' => bin2hex(random_bytes(12)),
        ];
        productionWrite($file, $reservation);
        try {
            productionReleaseApi('dispatch_deploy', '/actions/workflows/deploy.yml/dispatches', [
                'ref' => 'main', 'inputs' => ['sha' => $target, 'source' => 'admin', 'request_id' => $reservation['correlation']],
            ], $source);
        } catch (ProductionUpdateFailure $error) {
            if (in_array($error->getCode(), [401, 403, 404, 409, 422, 429], true)) {
                productionWrite($file, []);
            } else {
                throw new ProductionUpdateFailure('dispatch_deploy', 'dispatch_unconfirmed', $error->getCode());
            }
            throw $error;
        } finally {
            @unlink(PRODUCTION_UPDATE_STATE . '/status.json');
        }
        return ['started' => true, 'job' => productionPending($reservation, [], $source)];
    } finally {
        fclose($lock);
    }
}

// Bounded, read-only CI metadata. No raw logs, credentials or runner names.
function ciEconomyRunRow(array $run, int $repositoryId): ?array
{
    if (($run['repository']['id'] ?? 0) !== $repositoryId ||
        !is_int($run['id'] ?? null) || $run['id'] < 1 ||
        !is_int($run['run_attempt'] ?? null) || $run['run_attempt'] < 1 ||
        !productionSha((string) ($run['head_sha'] ?? '')) ||
        !preg_match('~^\.github/workflows/[a-zA-Z0-9_.-]+\.ya?ml$~D', (string) ($run['path'] ?? ''))) return null;
    $link = [];
    if ($run['path'] === '.github/workflows/ci-selected.yml' &&
        preg_match('/^Selected tests ([a-f0-9]{24}) · ([a-f0-9]{40})$/Du', (string) ($run['display_title'] ?? ''), $match) &&
        $match[2] === $run['head_sha']) $link['selectionId'] = $match[1];
    return $link + ['id'=>$run['id'], 'attempt'=>$run['run_attempt'], 'path'=>$run['path'], 'sha'=>$run['head_sha'],
        'controllable'=>githubCenterControllableRun($run),
        'status'=>(string) ($run['status'] ?? 'unknown'), 'conclusion'=>$run['conclusion'] ?? null,
        'createdAt'=>$run['created_at'] ?? null, 'updatedAt'=>$run['updated_at'] ?? null,
        'startedAt'=>$run['run_started_at'] ?? null];
}

function ciEconomyRuns(?callable $api = null): array
{
    $source = releaseEvidenceSource();
    $id = $source['repositoryId'];
    $repo = $source['repository'];
    $api ??= static fn (string $step, string $path): array => productionReleaseApi($step, $path, source: $source);
    productionRequireRepository($api('verify_repository', ''), $repo, source: $source);
    $data = $api('read_ci_runs', '/actions/runs?per_page=30');
    $rows = [];
    foreach (array_slice($data['workflow_runs'] ?? [], 0, 30) as $run) {
        $row = is_array($run) ? ciEconomyRunRow($run, $id) : null;
        if ($row !== null) $rows[] = $row;
    }
    return productionSourceIdentity($source) + ['checkedAt'=>gmdate('c'),
        'runs'=>$rows, 'truncated'=>(int) ($data['total_count'] ?? 0) > count($rows)];
}
function ciEconomyExactRun(int $id, int $attempt, ?callable $api = null): array
{
    if ($id < 1 || $attempt < 1 || $attempt > 9999) throw new RuntimeException('github_request_invalid');
    $source = releaseEvidenceSource();
    $repositoryId = $source['repositoryId'];
    $api ??= static fn (string $step, string $path): array => productionReleaseApi($step, $path, source: $source);
    productionRequireRepository($api('verify_repository', ''), $source['repository'], source: $source);
    try {
        $raw = $api('read_ci_run', '/actions/runs/'.$id.'/attempts/'.$attempt);
        $run = ciEconomyRunRow($raw, $repositoryId);
    } catch (ProductionUpdateFailure $error) {
        if ($error->getCode() === 404) return productionSourceIdentity($source) + ['run'=>null];
        throw $error;
    }
    if (($run['id'] ?? null) !== $id || ($run['attempt'] ?? null) !== $attempt) {
        throw new RuntimeException('ci_run_identity_mismatch');
    }
    // The workflow listing only retains the latest attempt. Bind the historical
    // target to its own verified deployment receipt, never to a newer attempt.
    $deploy = productionRun($raw, 'deploy', $source['repository'], $repositoryId);
    if ($deploy !== null && $deploy['status'] === 'completed') {
        $deploy = productionObserveRun($deploy, true);
        unset($deploy['journal']);
        if (isset($deploy['host'])) {
            $host = $deploy['host'];
            $deploy['host'] = array_intersect_key($host, array_flip([
                'sha', 'phase', 'reason', 'observedAt', 'version', 'baselineSha', 'analysisHash',
                'repositoryId', 'repository', 'runId', 'attempt', 'environment', 'targetSha', 'deploymentPerformed',
            ]));
            if (is_array($host['runtime'] ?? null)) {
                $deploy['host']['runtime'] = array_intersect_key($host['runtime'], array_flip([
                    'state', 'deployedSha', 'image', 'verifiedAt',
                ]));
            }
        }
        $run['deployment'] = $deploy;
    }
    return productionSourceIdentity($source) + ['run'=>$run];
}

function ciProgressText(mixed $value, int $max): string
{
    if (!is_string($value)) return '';
    // Cut by bytes while keeping valid UTF-8 for the host-agent JSON transport.
    $value = preg_replace('/[\x00-\x08\x0B-\x1F\x7F]/u', '', $value) ?? '';
    return preg_match('/^.{0,'.$max.'}/su', $value, $match) ? trim($match[0]) : '';
}

function ciEconomyJobs(int $id, int $attempt, ?callable $api = null, ?callable $annotations = null): array
{
    if ($id < 1 || $attempt < 1 || $attempt > 9999) throw new RuntimeException('github_request_invalid');
    $source = releaseEvidenceSource();
    $repo = $source['repository'];
    $annotations ??= $api ?? productionCenterApi($source);
    $api ??= static fn (string $step, string $path): array => productionReleaseApi($step, $path, source: $source);
    productionRequireRepository($api('verify_repository', ''), $repo, source: $source);
    $run = $api('read_ci_run', '/actions/runs/'.$id.'/attempts/'.$attempt);
    if (($run['id'] ?? 0) !== $id || ($run['run_attempt'] ?? 0) !== $attempt ||
        ($run['repository']['id'] ?? 0) !== $source['repositoryId']) throw new RuntimeException('github_request_invalid');
    $data = $api('read_ci_jobs', '/actions/runs/'.$id.'/attempts/'.$attempt.'/jobs?per_page=100');
    $detailed = in_array($run['path'] ?? '', array_map(static fn ($name) => '.github/workflows/'.$name,
        ['ci.yml', 'full-ci.yml', 'quangpro-lab-ci.yml', 'portable-build-ghcr.yml', 'ci-selected.yml']), true);
    $annotationBudget = 3;
    $rows = [];
    foreach (array_slice($data['jobs'] ?? [], 0, 100) as $job) {
        if (($job['run_id'] ?? 0) !== $id || ($job['run_attempt'] ?? 0) !== $attempt || !is_int($job['id'] ?? null)) continue;
        $labels = is_array($job['labels'] ?? null) ? $job['labels'] : [];
        $runner = in_array('self-hosted', $labels, true) ? 'self-hosted' : 'unknown';
        if ($runner === 'unknown') foreach ($labels as $label) {
            if (is_string($label) && preg_match('/^(ubuntu|windows|macos)-(latest|[0-9.]+)(?:-arm64)?$/D', $label)) $runner = 'hosted';
        }
        $activeStep = null;
        $steps = [];
        $jobSteps = is_array($job['steps'] ?? null) ? $job['steps'] : [];
        $includeSteps = $detailed && count($rows) < 12;
        foreach (array_slice($jobSteps, 0, $includeSteps ? 32 : 120) as $step) {
            if (!is_int($step['number'] ?? null) || $step['number'] < 1) continue;
            if (($step['status'] ?? null) === 'in_progress') $activeStep ??= $step['number'];
            if ($includeSteps) $steps[] = ['number'=>$step['number'], 'name'=>ciProgressText($step['name'] ?? null, 100),
                'status'=>$step['status'] ?? null, 'conclusion'=>$step['conclusion'] ?? null,
                'startedAt'=>$step['started_at'] ?? null, 'finishedAt'=>$step['completed_at'] ?? null];
        }
        $row = ['id'=>$job['id'], 'runner'=>$runner, 'status'=>(string) ($job['status'] ?? 'unknown'),
            'conclusion'=>$job['conclusion'] ?? null, 'startedAt'=>$job['started_at'] ?? null,
            'finishedAt'=>$job['completed_at'] ?? null, 'activeStep'=>$activeStep];
        if ($includeSteps) {
            $row += ['name'=>ciProgressText($job['name'] ?? null, 100), 'steps'=>$steps,
                'stepsTruncated'=>count($jobSteps) > count($steps), 'errors'=>[]];
            if ($annotationBudget > 0 && $job['id'] > 0 && in_array($row['conclusion'],
                ['failure', 'timed_out', 'startup_failure', 'action_required'], true)) {
                $annotationBudget--;
                try {
                    $notes = $annotations('read_ci_annotations', '/check-runs/'.$job['id'].'/annotations?per_page=10');
                    $row['locations'] = [];
                    $row['annotationsTruncated'] = count($notes) >= 10;
                    foreach (array_slice($notes, 0, 10) as $note) {
                        if (($note['annotation_level'] ?? null) !== 'failure') continue;
                        $message = ciProgressText($note['message'] ?? null, 1000);
                        if ($message === '') continue;
                        if (count($row['errors']) >= 3) { $row['annotationsTruncated'] = true; break; }
                        $row['errors'][] = $message;
                        $row['locations'][] = is_string($note['path'] ?? null) && strlen($note['path']) <= 500
                            ? ['path' => $note['path'], 'line' => $note['start_line'] ?? null, 'column' => $note['start_column'] ?? 1]
                            : null;
                    }
                } catch (RuntimeException) {
                    // A Checks permission or API error leaves the job and failed step available.
                }
            }
        }
        $rows[] = $row;
    }
    return productionSourceIdentity($source) + ['runId'=>$id,'attempt'=>$attempt,
        'jobs'=>$rows,'truncated'=>(int) ($data['total_count'] ?? 0) > count($rows),
        'detailed'=>$detailed,'detailsTruncated'=>$detailed && count($rows) > 12,
        'sha'=>$run['head_sha'] ?? null,'repository'=>$repo,'status'=>$run['status'] ?? null,
        'startedAt'=>$run['run_started_at'] ?? null];
}
