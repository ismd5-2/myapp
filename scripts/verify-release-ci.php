<?php
declare(strict_types=1);
// The approved public AWS workflow stages the exact-main verifier in a private
// bundle before changing the installed helper. Use its existing host library.
$releaseCiEvidence = __DIR__ . '/verify-release-evidence.php';
require_once ((getenv('ISMD5_CI_PUBLIC_SOURCE') === 'true' ||
    getenv('ISMD5_PUBLIC_RECOVERY_TARGET') !== false) && !is_file($releaseCiEvidence)
    ? '/www/server/app-update/verify-release-evidence.php'
    : $releaseCiEvidence);
unset($releaseCiEvidence);
/** Exact-commit host CI gate. GitHub App credentials remain on the host. */
function releaseCiUsesGithubApp(): bool
{
    $vault = '/www/server/app-update/production-vault';
    $record = $vault . '/github-app-state.json';
    if (file_exists($record) || is_link($record)) {
        if (!is_file($record) || is_link($record) || fileowner($record) !== 0 || (fileperms($record) & 0077)) return true;
        $state = json_decode((string) @file_get_contents($record, false, null, 0, 65537), true);
        if (!is_array($state) || ($state['version'] ?? null) !== 1 || !is_int($state['revision'] ?? null)) return true;
        if (isset($state['active'])) return true;
        // A saved draft must not switch an existing token-based installation to App authentication.
    }
    foreach (['github-app.json', 'github-app.pem'] as $name) {
        $file = $vault . '/' . $name;
        if (file_exists($file) || is_link($file)) return true;
    }
    return false;
}

// Never take the expected issuer from a run or an unverified callback.
function releaseCiBootstrapSource(): array
{
    return defined('PRODUCTION_BOOTSTRAP_SOURCE') ? PRODUCTION_BOOTSTRAP_SOURCE :
        ['repository' => releaseEvidenceRepository(), 'repositoryId' => PRODUCTION_REPOSITORY_ID];
}

function releaseCiApprovedPublicRepository(array $info, ?array $source = null): bool
{
    if (($info['private'] ?? null) !== false || ($info['visibility'] ?? null) !== 'public' ||
        ($info['default_branch'] ?? null) !== 'main' ||
        ($info['fork'] ?? null) !== false || ($info['archived'] ?? null) !== false ||
        ($info['disabled'] ?? false) !== false) {
        return false;
    }
    $source ??= releaseCiBootstrapSource();
    $identity = function_exists('releaseEvidenceRepositoryMetadata') ? releaseEvidenceRepositoryMetadata($info) : null;
    if ($identity === null || ($source['repositoryId'] ?? 0) !== $identity['repositoryId'] ||
        ($source['repository'] ?? '') !== $identity['repository']) return false;
    if (!isset($source['ownerId']) && ($owner = getenv('UPDATE_GITHUB_REPOSITORY_OWNER_ID')) !== false &&
        $owner !== '' && (string) $identity['ownerId'] !== $owner) return false;
    foreach (['ownerId', 'ownerType', 'visibility'] as $key) {
        if ((isset($source[$key]) || $identity['repositoryId'] !== PRODUCTION_REPOSITORY_ID) &&
            ($source[$key] ?? null) !== $identity[$key]) return false;
    }
    return true;
}

function releaseCiDeployRunMatches(array $run, string $sha, string $id, string $attempt, array $source): bool
{
    $repoId = $source['repositoryId'] ?? 0;
    $repository = $source['repository'] ?? '';
    $visibility = $source['visibility'] ?? null;
    return is_int($repoId) && $repoId > 0 && is_string($repository) && $repository !== '' &&
        (string) ($run['id'] ?? '') === $id && (string) ($run['run_attempt'] ?? '') === $attempt &&
        ($run['repository']['id'] ?? null) === $repoId &&
        ($run['repository']['full_name'] ?? null) === $repository &&
        ($repoId === PRODUCTION_REPOSITORY_ID ||
            (in_array($visibility, ['public', 'private'], true) &&
                ($run['repository']['private'] ?? null) === ($visibility === 'private') &&
                ($run['head_repository']['id'] ?? null) === $repoId)) &&
        ($run['path'] ?? '') === '.github/workflows/deploy.yml' &&
        ($run['event'] ?? '') === 'workflow_dispatch' && ($run['head_branch'] ?? '') === 'main' &&
        ($run['head_sha'] ?? '') === $sha;
}

function releaseCiPublicRunMatches(array $run, string $sha, string $id, string $attempt, ?array $source = null): bool
{
    $source ??= releaseCiBootstrapSource();
    return (($source['repositoryId'] ?? null) === PRODUCTION_REPOSITORY_ID || ($source['visibility'] ?? null) === 'public') &&
        releaseCiDeployRunMatches($run, $sha, $id, $attempt, $source);
}

function releaseCiDeployJobPassed(array $jobs, string $id, string $attempt, string $name, string $stepName,
    ?string $sha = null): bool
{
    $matches = array_values(array_filter($jobs, static fn(array $job): bool => ($job['name'] ?? '') === $name));
    if (count($matches) !== 1) return false;
    $job = $matches[0];
    if ((string) ($job['run_id'] ?? '') !== $id || (string) ($job['run_attempt'] ?? '') !== $attempt ||
        ($job['status'] ?? '') !== 'completed' || ($job['conclusion'] ?? '') !== 'success' ||
        ($sha !== null && (($job['head_sha'] ?? null) !== $sha || ($job['labels'] ?? null) !== ['ubuntu-24.04']))) {
        return false;
    }
    return count(array_filter($job['steps'] ?? [], static fn(array $step): bool =>
        ($step['name'] ?? '') === $stepName && ($step['conclusion'] ?? '') === 'success' &&
        ($sha === null || ($step['status'] ?? '') === 'completed'))) === 1;
}

function releaseCiVerifiedPublicRun(array $run, array $jobs, string $sha, string $id, string $attempt,
    ?array $source = null): bool
{
    return releaseCiPublicRunMatches($run, $sha, $id, $attempt, $source) &&
        ($run['status'] ?? '') === 'in_progress' &&
        releaseCiDeployJobPassed($jobs, $id, $attempt, 'Verify main CI, VPS3 and production release scope',
            'Verify exact commit and tested PR evidence',
            $source !== null && $source['repositoryId'] !== PRODUCTION_REPOSITORY_ID ? $sha : null);
}

function releaseCiVerifiedPublicRecovery(array $run, array $jobs, string $sha, string $id, string $attempt,
    ?array $source = null): bool
{
    return releaseCiDeployRunMatches($run, $sha, $id, $attempt, $source ?? releaseCiBootstrapSource()) &&
        ($run['status'] ?? '') === 'completed' && ($run['conclusion'] ?? '') === 'success' &&
        releaseCiDeployJobPassed($jobs, $id, $attempt, 'Verify main CI, VPS3 and production release scope',
            'Verify exact commit and tested PR evidence') &&
        (releaseCiDeployJobPassed($jobs, $id, $attempt, 'Deploy to production', 'Deploy verified commit') ||
         releaseCiDeployJobPassed($jobs, $id, $attempt, 'Deploy to production (isolated)', 'Deploy verified commit'));
}

function releaseCiRecoveryJournalMatches(array $journal, string $sha, string $target): bool
{
    return $target !== $sha && ($journal['sha'] ?? '') === $target &&
        ($journal['old_sha'] ?? '') === $sha && ($journal['old_runtime_sha'] ?? '') === $sha &&
        empty($journal['previous_editor']) &&
        in_array($journal['state'] ?? '', ['transitioning', 'recovery_required'], true) &&
        ($journal['backup']['checksummed'] ?? null) === true &&
        ($journal['backup']['filesVerified'] ?? null) === true;
}

function releaseCiPublicRecoveryAllowed(string $sha, string $target, string $source): bool
{
    if (PHP_SAPI !== 'cli' || !function_exists('posix_geteuid') || posix_geteuid() !== 0 ||
        getenv('UPDATE_GITHUB_REPOSITORY') !== releaseCiBootstrapSource()['repository'] ||
        !preg_match('/^[0-9a-f]{40}$/D', $target) || !preg_match('/^[0-9a-f]{40}$/D', $source) ||
        explode('.', gethostname() ?: '', 2)[0] !== 'ip-172-31-31-107') {
        return false;
    }
    $path = '/var/lib/quangit-release/aws-source/state.json';
    $info = @lstat($path);
    if (!$info || $info['uid'] !== 0 || ($info['mode'] & 0170077) !== 0100000 || $info['size'] > 262144) return false;
    $journal = json_decode((string) @file_get_contents($path, false, null, 0, 262145), true);
    return is_array($journal) && releaseCiRecoveryJournalMatches($journal, $sha, $target);
}

function releaseCiHistoricalDeploy(string $token, string $repoPath, string $sha, ?array $source = null,
    ?callable $read = null): bool
{
    $read ??= static fn(string $step, string $path): array => productionAppRequest($step, $token, 'GET', $path);
    $identity = $source ?? releaseCiBootstrapSource();
    $root = $repoPath . '/actions/';
    $data = $read('read_recovery_runs',
        $root . 'workflows/deploy.yml/runs?head_sha=' . $sha . '&per_page=100');
    foreach ($data['workflow_runs'] ?? [] as $run) {
        if (!is_array($run) || ($run['conclusion'] ?? '') !== 'success') continue;
        $id = (string) ($run['id'] ?? '');
        $attempt = (string) ($run['run_attempt'] ?? '');
        if (!preg_match('/^[1-9][0-9]{0,15}$/D', $id) || !preg_match('/^[1-9][0-9]{0,3}$/D', $attempt) ||
            !releaseCiDeployRunMatches($run, $sha, $id, $attempt, $identity)) continue;
        $path = $root . 'runs/' . $id . '/attempts/' . $attempt;
        $verified = $read('verify_recovery_run', $path);
        $jobs = $read('verify_recovery_jobs', $path . '/jobs?per_page=100');
        if (releaseCiVerifiedPublicRecovery($verified, $jobs['jobs'] ?? [], $sha, $id, $attempt, $identity)) return true;
    }
    return false;
}

function releaseRollbackEvidence(string $sha, array $source, callable $read, bool $backupRecovery = false): void
{
    $repo = productionRepoPath($source['repository']);
    $public = productionRequireRepository($read('verify_repository', $repo), $source['repository'], source: $source);
    $ci = $read('read_ci', $repo . '/actions/workflows/ci.yml/runs?head_sha=' . $sha . '&per_page=100');
    if (!is_array($ci['workflow_runs'] ?? null)) {
        throw new ProductionUpdateFailure('read_ci', 'github_ci_unavailable', 503);
    }
    $run = releaseCiLatestMainRun($ci, $sha, $source['repositoryId']);
    if ($run === null) throw new ProductionUpdateFailure('read_ci', 'rollback_ci_missing', 409);
    if (($run['status'] ?? '') !== 'completed') {
        throw new ProductionUpdateFailure('read_ci', 'rollback_ci_pending', 409);
    }
    if (($run['conclusion'] ?? '') !== 'success') throw new ProductionUpdateFailure('read_ci', 'ci_not_passed', 409);
    if ((!$backupRecovery || $public || $source['repositoryId'] !== PRODUCTION_REPOSITORY_ID) &&
        !releaseCiHistoricalDeploy('', $repo, $sha, $source, $read)) {
        throw new ProductionUpdateFailure('verify_recovery_run', 'rollback_deploy_evidence_missing', 409);
    }
}

function releaseRollbackStatus(string $sha, array $source, bool $backupRecovery = false): void
{
    require_once __DIR__ . '/production-provision.php';
    require_once __DIR__ . '/production-app.php';
    if (!productionSha($sha)) throw new ProductionUpdateFailure('read_ci', 'invalid_target', 409);
    productionRequireActiveSourceApproval($source);
    if (releaseEvidenceSource() !== $source) throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);
    if (!releaseCiUsesGithubApp()) throw new ProductionUpdateFailure('read_ci', 'github_app_required_for_rollback', 503);
    $token = productionInstallationToken(productionReleasePermissions('read'), $source['repositoryId']);
    $read = static fn(string $step, string $path): array => productionAppRequest($step, $token, 'GET', $path);
    releaseRollbackEvidence($sha, $source, $read, $backupRecovery);
    if (releaseEvidenceSource() !== $source) throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);
}

function releaseBackupRecoveryStatus(string $sha): array
{
    if (PHP_SAPI !== 'cli' || !function_exists('posix_geteuid') || posix_geteuid() !== 0) {
        return ['verified' => false, 'reason' => 'backup_recovery_context_rejected'];
    }
    if (!releaseCiUsesGithubApp()) return releaseCiStatus($sha);
    try {
        releaseRollbackStatus($sha, releaseEvidenceSource(), backupRecovery: true);
        return ['verified' => true, 'reason' => 'passed', 'sha' => $sha];
    } catch (ProductionUpdateFailure $error) {
        return ['verified' => false, 'reason' => $error->reason];
    } catch (RuntimeException|TypeError) {
        return ['verified' => false, 'reason' => 'github_ci_unavailable'];
    }
}

function releaseCiLatestMainRun(?array $data, string $sha, ?int $repositoryId = null): ?array
{
    if (!is_array($data['workflow_runs'] ?? null)) return null;
    $runs = array_values(array_filter($data['workflow_runs'], static fn($run): bool =>
        is_array($run) && ($run['head_sha'] ?? '') === $sha && ($run['head_branch'] ?? '') === 'main' &&
        ($repositoryId === null || ($run['repository']['id'] ?? null) === $repositoryId) &&
        ($run['event'] ?? '') !== 'pull_request' && ($run['conclusion'] ?? '') !== 'cancelled'));
    usort($runs, static fn(array $a, array $b): int => ($b['id'] ?? 0) <=> ($a['id'] ?? 0));
    return $runs[0] ?? null;
}

// The caller resolves the active source on the host and checks its approval
// before minting the repository-scoped read token used by this verifier.
function releaseCiRequireScopedDeployment(array $source, string $sha, callable $read,
    ?string $runId = null, ?string $attempt = null): void
{
    $path = productionRepoPath($source['repository']);
    $identity = $read('verify_repository', 'GET', $path);
    $public = ($source['visibility'] ?? null) === 'public';
    if ($public) {
        if (!releaseCiApprovedPublicRepository($identity, $source)) {
            throw new ProductionUpdateFailure('verify_repository', 'public_source_repository_rejected', 409);
        }
        productionCheckPublicEnvironment($read, $path);
    } else {
        productionRequireRepository($identity, $source['repository'], false, $source);
    }
    if (productionSetupMainSha($read, $path, true) !== $sha) {
        throw new ProductionUpdateFailure('check_deploy_sha', 'main_sha_changed', 409);
    }
    if ($runId === null && $attempt === null) return;
    $unverified = $public ? 'public_source_run_unverified' : 'source_workflow_unverified';
    if (!preg_match('/^[1-9][0-9]{0,15}$/D', $runId ?? '') || !preg_match('/^[1-9][0-9]{0,3}$/D', $attempt ?? '')) {
        throw new ProductionUpdateFailure('verify_deploy_run', $unverified, 409);
    }
    $attemptPath = $path . '/actions/runs/' . $runId . '/attempts/' . $attempt;
    $run = $read('verify_deploy_run', 'GET', $attemptPath);
    if (!releaseCiDeployRunMatches($run, $sha, $runId, $attempt, $source) || ($run['status'] ?? null) !== 'in_progress') {
        throw new ProductionUpdateFailure('verify_deploy_run', $unverified, 409);
    }
    $result = $read('verify_deploy_gate', 'GET', $attemptPath . '/jobs?per_page=100');
    $jobs = $result['jobs'] ?? null;
    if (!is_array($jobs) || ($result['total_count'] ?? null) !== count($jobs) ||
        !releaseCiDeployJobPassed($jobs, $runId, $attempt, 'Verify main CI, VPS3 and production release scope',
            'Verify exact commit and tested PR evidence', $sha)) {
        throw new ProductionUpdateFailure('verify_deploy_gate', $unverified, 409);
    }
}

function releaseCiStatus(string $sha, bool $forDispatch = false): array
{
    if (!preg_match('/^[0-9a-f]{40}$/iD', $sha)) {
        return ['verified' => false, 'reason' => 'invalid_target'];
    }
    $sha = strtolower($sha);
    $publicSource = getenv('ISMD5_CI_PUBLIC_SOURCE') === 'true';
    $recoveryTarget = getenv('ISMD5_PUBLIC_RECOVERY_TARGET');
    $recoverySource = (string) getenv('ISMD5_PUBLIC_RECOVERY_SOURCE');
    $publicRecovery = $recoveryTarget !== false;
    $runId = (string) getenv('ISMD5_PRODUCTION_RUN_ID');
    $attempt = (string) getenv('ISMD5_PRODUCTION_RUN_ATTEMPT');
    if ($publicRecovery && !releaseCiPublicRecoveryAllowed($sha, $recoveryTarget, $recoverySource)) {
        return ['verified' => false, 'reason' => 'public_recovery_context_rejected'];
    }
    // The initial AWS rollout can stage this verifier while the installed
    // evidence library still only knows the original repository.
    $hasSourceResolver = function_exists('releaseEvidenceSource');
    $source = match (true) {
        $publicRecovery, $publicSource && !$hasSourceResolver => releaseCiBootstrapSource(),
        $hasSourceResolver => releaseEvidenceSource(),
        default => ['repository' => releaseEvidenceRepository(), 'repositoryId' => PRODUCTION_REPOSITORY_ID],
    };
    $repository = $source['repository'];
    $legacy = $source['repositoryId'] === PRODUCTION_REPOSITORY_ID;
    $scopedExecution = !$legacy && !$forDispatch;
    if (($scopedExecution || ($publicSource && !$publicRecovery)) &&
        (PHP_SAPI !== 'cli' || getenv('ISMD5_DEPLOY_WORKFLOW') !== '1' ||
        getenv('UPDATE_GITHUB_REPOSITORY') !== $repository ||
        getenv('ISMD5_CI_VERIFIED_SHA') !== $sha ||
        !preg_match('/^[1-9][0-9]{0,15}$/D', $runId) || !preg_match('/^[1-9][0-9]{0,3}$/D', $attempt) ||
        explode('.', gethostname() ?: '', 2)[0] !== 'ip-172-31-31-107')) {
        return ['verified' => false, 'reason' => $publicSource ? 'public_source_context_rejected' : 'source_workflow_unverified'];
    }
    $public = $publicSource || $publicRecovery;
    $publicIdentity = $legacy ? ($source['visibility'] ?? 'public') === 'public'
        : ($source['visibility'] ?? null) === 'public';
    if ($source['repositoryId'] < 1 || ($public && !$publicIdentity) ||
        ($scopedExecution && $publicIdentity !== $publicSource)) {
        return ['verified' => false, 'reason' => 'public_source_repository_rejected'];
    }
    $app = releaseCiUsesGithubApp();
    if ($app || $public) {
        $provision = '/www/server/app-update/production-provision.php';
        if (!is_file($provision) || is_link($provision) || fileowner($provision) !== 0 ||
            (fileperms($provision) & 0022)) {
            return ['verified' => false, 'reason' => 'github_ci_unavailable'];
        }
        require_once $provision;
        if (!$hasSourceResolver && !$publicRecovery &&
            (productionReadProvision()['activeRepositoryId'] ?? PRODUCTION_REPOSITORY_ID) !== PRODUCTION_REPOSITORY_ID) {
            return ['verified' => false, 'reason' => 'current_source_mismatch'];
        }
        if ($hasSourceResolver && !$publicRecovery) {
            require_once dirname($provision) . '/production-app.php';
            try {
                productionRequireActiveSourceApproval($source);
            } catch (ProductionUpdateFailure $error) {
                return ['verified' => false, 'reason' => $error->reason];
            }
        }
    }
    if (!$app) {
        if ($source['repositoryId'] !== PRODUCTION_REPOSITORY_ID)
            return ['verified' => false, 'reason' => 'github_ci_unavailable'];
        $tokenFile = getenv('UPDATE_GITHUB_TOKEN_FILE') ?: '/www/server/app-update/github-token';
        $token = is_file($tokenFile) ? trim((string) file_get_contents($tokenFile)) : '';
        if ($token === '' || preg_match('/[^\x21-\x7e]/', $token)) {
            return ['verified' => false, 'reason' => 'github_ci_token_missing'];
        }
    }
    if (!preg_match('~^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$~D', $repository)) {
        return ['verified' => false, 'reason' => 'invalid_repository'];
    }
    $repoPath = '/repos/' . $repository;
    $runPath = $repoPath . '/actions/workflows/ci.yml/runs?head_sha=' . $sha . '&per_page=100';
    if ($app || $public) {
        try {
            if ($app) {
                $scope = productionReleasePermissions('read');
                if (!$legacy && $publicIdentity) $scope['environments'] = 'read';
                $token = productionInstallationToken($scope, $source['repositoryId']);
            }
            if (!$legacy) {
                $read = static fn (string $step, string $method, string $path): array =>
                    productionAppRequest($step, $token, $method, $path);
                releaseCiRequireScopedDeployment($source, $sha, $read,
                    $scopedExecution ? $runId : null, $scopedExecution ? $attempt : null);
            } else {
                $identity = productionAppRequest('verify_repository', $token, 'GET', $repoPath);
                // Dashboard dispatch only reads CI readiness. The AWS execution
                // path still verifies the exact running Deploy workflow attempt.
                if ($public || ($forDispatch && ($identity['private'] ?? null) === false)) {
                    if (!releaseCiApprovedPublicRepository($identity, $source)) {
                        return ['verified' => false, 'reason' => 'public_source_repository_rejected'];
                    }
                    $main = productionAppRequest('check_deploy_sha', $token, 'GET', $repoPath . '/branches/main');
                    if (($main['commit']['sha'] ?? '') !== ($publicRecovery ? $recoverySource : $sha)) {
                        return ['verified' => false, 'reason' => 'main_sha_changed'];
                    }
                    if ($publicRecovery) {
                        $sourceCi = productionAppRequest('read_recovery_source_ci', $token, 'GET',
                            $repoPath . '/actions/workflows/ci.yml/runs?head_sha=' . $recoverySource . '&per_page=100');
                        $sourceRun = releaseCiLatestMainRun($sourceCi, $recoverySource, $source['repositoryId']);
                        if (($sourceRun['status'] ?? '') !== 'completed' || ($sourceRun['conclusion'] ?? '') !== 'success') {
                            return ['verified' => false, 'reason' => 'public_recovery_source_ci_unverified'];
                        }
                        if (!releaseCiHistoricalDeploy($token, $repoPath, $sha)) {
                            return ['verified' => false, 'reason' => 'public_recovery_deploy_unverified'];
                        }
                    } elseif ($publicSource) {
                        $attemptPath = $repoPath . '/actions/runs/' . $runId . '/attempts/' . $attempt;
                        $run = productionAppRequest('verify_deploy_run', $token, 'GET', $attemptPath);
                        $jobs = productionAppRequest('verify_deploy_gate', $token, 'GET', $attemptPath . '/jobs?per_page=100');
                        if (!is_array($jobs['jobs'] ?? null) || ($jobs['total_count'] ?? null) !== count($jobs['jobs']) ||
                            !releaseCiVerifiedPublicRun($run, $jobs['jobs'], $sha, $runId, $attempt, $source)) {
                            return ['verified' => false, 'reason' => 'public_source_run_unverified'];
                        }
                    }
                } elseif ($hasSourceResolver) {
                    productionRequireRepository($identity, $repository, false, $source);
                } else {
                    productionRequireRepository($identity, $repository, false);
                }
            }
            $data = productionAppRequest('read_ci', $token, 'GET', $runPath);
        } catch (ProductionUpdateFailure $error) {
            return ['verified' => false, 'reason' => in_array($error->reason, [
                'public_environment_policy_required', 'public_source_repository_rejected', 'public_source_run_unverified',
                'source_workflow_unverified',
                'main_sha_changed', 'source_selection_changed', 'current_source_mismatch', 'repository_id_mismatch',
                'github_app_permissions_missing', 'source_approval_required',
            ], true) ? $error->reason : 'github_ci_unavailable'];
        } catch (RuntimeException|TypeError) {
            return ['verified' => false, 'reason' => 'github_ci_unavailable'];
        }
    } else {
        $context = stream_context_create(['http' => [
            'method' => 'GET', 'timeout' => 10, 'ignore_errors' => true, 'follow_location' => 0,
            'header' => "Accept: application/vnd.github+json\r\nUser-Agent: ISMD5-Release\r\nAuthorization: Bearer " . $token . "\r\n"
        ], 'ssl' => ['verify_peer' => true, 'verify_peer_name' => true]]);
        $response = @file_get_contents('https://api.github.com' . $runPath, false, $context);
        $data = $response !== false && preg_match('~^HTTP/\S+ 2[0-9]{2}~', $http_response_header[0] ?? '')
            ? json_decode($response, true) : null;
    }
    if (!is_array($data['workflow_runs'] ?? null)) {
        return ['verified' => false, 'reason' => 'github_ci_unavailable'];
    }
    $run = releaseCiLatestMainRun($data, $sha, $source['repositoryId']);
    $verified = ($run['status'] ?? '') === 'completed' && ($run['conclusion'] ?? '') === 'success';
    if ($verified && ($app || $public) && $hasSourceResolver && !$publicRecovery) {
        try {
            productionRequireActiveSourceApproval($source);
        } catch (ProductionUpdateFailure $error) {
            return ['verified' => false, 'reason' => $error->reason];
        }
    }
    return ['verified' => $verified, 'reason' => $verified ? 'passed' : 'ci_not_passed', 'sha' => $sha, 'url' => $run['html_url'] ?? null];
}
if (isset($_SERVER['SCRIPT_FILENAME']) && realpath($_SERVER['SCRIPT_FILENAME']) === __FILE__) {
    $result = ($argv[2] ?? '') === '--backup-recovery'
        ? releaseBackupRecoveryStatus($argv[1] ?? '')
        : releaseCiStatus($argv[1] ?? '');
    echo json_encode($result, JSON_UNESCAPED_SLASHES) . PHP_EOL;
    exit($result['verified'] ? 0 : 1);
}
