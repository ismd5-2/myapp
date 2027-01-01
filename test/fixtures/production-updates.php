<?php
declare(strict_types=1);

require __DIR__ . '/../../scripts/production-provision.php';

function must(bool $condition): void
{
    global $assertions;
    $assertions = ($assertions ?? 0) + 1;
    if (!$condition) throw new RuntimeException('production_update_assertion_failed');
}

if (($argv[1] ?? '') === 'lock-probe') {
    try {
        fclose(productionLock('provision', $argv[2]));
        exit(2);
    } catch (ProductionUpdateFailure $error) {
        exit($error->reason === 'operation_in_progress' ? 0 : 3);
    }
}

function mustFail(string $reason, callable $call): void
{
    try {
        $call();
        throw new LogicException('Expected failure ' . $reason);
    } catch (ProductionUpdateFailure $error) {
        must($error->reason === $reason);
    }
}

putenv('UPDATE_GITHUB_REPOSITORY=former-dev/widget');
must(productionRepository() === 'former-dev/widget');
putenv('UPDATE_GITHUB_REPOSITORY');

$sha = str_repeat('a', 40);
$request = str_repeat('b', 24);
$run = [
    'id' => 124, 'run_attempt' => 2, 'repository' => ['id' => PRODUCTION_REPOSITORY_ID],
    'path' => '.github/workflows/deploy.yml', 'head_branch' => 'main', 'event' => 'workflow_dispatch',
    'display_title' => 'Deploy ' . $sha . ' · admin · ' . $request,
    'head_sha' => str_repeat('b', 40), 'status' => 'in_progress', 'conclusion' => null,
    'created_at' => '2026-01-01T12:00:00Z', 'run_started_at' => '2026-01-01T12:01:00Z',
];
$status = productionRun($run, 'deploy', 'sample-team/widget');
must($status['sha'] === $sha && $status['correlation'] === $request && $status['attempt'] === 2);
must($status['startedAt'] === $run['run_started_at']);
must(productionRun(array_replace($run, ['repository' => ['id' => 9]]), 'deploy', 'sample-team/widget') === null);
must(productionRun(array_replace($run, ['head_branch' => 'test']), 'deploy', 'sample-team/widget') === null);
$recovery = [
    'repository' => 'sample-team/widget', 'repositoryId' => 982, 'environment' => 'production',
    'runId' => '124', 'attempt' => '2', 'transaction' => str_repeat('1', 32),
    'phase' => 'waiting_ci', 'mode' => 'queue', 'attempts' => 1, 'observedAt' => '2027-01-02T02:00:00Z',
    'targetSha' => $sha, 'baselineSha' => str_repeat('c', 40), 'secret' => 'private fixture',
    'failure' => ['reason' => 'main_sha_changed'], 'reason' => 'raw http://private'
];
$ticket = ['sha' => str_repeat('e', 40), 'state' => 'waiting', 'created' => time()] + $recovery;
$view = productionRecoveryView($recovery, $recovery, $ticket);
must($view['pendingSha'] === $ticket['sha'] && $view['attempt'] === 2 && $view['failure'] === 'main_sha_changed');
must(!str_contains(json_encode($view), 'private'));
must(!isset(productionRecoveryView($recovery, $recovery, ['transaction' => 'other'] + $ticket)['pendingSha']));
foreach ([['repositoryId' => 7], ['attempts' => 3], ['mode' => 'force'], ['environment' => 'test']] as $invalid) {
    must(productionRecoveryView($invalid + $recovery, $recovery, $ticket) === null);
}
$failure = ['phase' => 'deployment_failed', 'reason' => 'command_failed:docker'];
$failed = productionRunResult(array_replace($status, ['status' => 'completed', 'conclusion' => 'failure']),
    $failure + ['sha' => $sha]);
must(productionFailureContext($failed, [['phase' => 'verified_backup_and_journal'], $failure])['host']['reason']
    === 'docker_backup_phase_failed');
must(productionFailureContext($failed, [['phase' => 'building_image'], ['build' => 1], $failure])['host']['reason']
    === 'docker_image_phase_failed');
must(productionFailureContext($failed, [['phase' => 'building_image']]) === $failed);
must(productionFailureContext($failed, [['phase' => 'start_app'], $failure]) === $failed);
must(productionFailureContext($failed, []) === $failed);
$reservation = ['correlation' => $request, 'sha' => $sha, 'repository' => 'sample-team/widget', 'requested' => time()];
must(productionPending($reservation, [$status]) === null);
must(productionPending($reservation, [])['status'] === 'requested');
must(productionPending(array_replace($reservation, ['requested' => time() - 900]), [])['status'] === 'dispatch_not_found');
must(productionPending(array_replace($reservation, ['repository' => 'past-team/widget']), []) === null);

$newId = 987654321;
$metadata = ['id' => $newId, 'full_name' => 'example-owner/release', 'private' => true,
    'visibility' => 'private', 'default_branch' => 'main', 'fork' => false, 'archived' => false,
    'owner' => ['id' => 765, 'login' => 'example-owner', 'type' => 'Organization']];
$identity = releaseEvidenceRepositoryMetadata($metadata);
$activeProfile = 'ISMD5_PROD_DDDDDDDDDDDDDDDD_';
$active = ['activeRepositoryId' => $newId, 'activeRepository' => $metadata['full_name'],
    'activeProfile' => $activeProfile, 'revision' => 8, 'activeSource' => $identity,
    'activeConnection' => ['repositoryId' => (string) $newId, 'repository' => $metadata['full_name'],
        'profile' => $activeProfile, 'revision' => 7, 'connectionSha' => $sha, 'runId' => 624, 'attempt' => 2],
    'repository' => 'pending-owner/next', 'repositoryId' => 123, 'status' => 'checking'];
$source = releaseEvidenceSelectSource($active, 'old-owner/widget');
must($source === $identity + ['revision' => 7]);
must(releaseEvidenceSelectSource(array_diff_key($active, ['activeSource' => true]), 'old-owner/widget')['repositoryId'] === 0);
must(releaseEvidenceSelectSource(array_replace($active, ['activeConnection' => ['repositoryId' => '1']]), '')['repositoryId'] === 0);
must(productionRequireRepository($metadata, $source['repository'], source: $source) === false);
foreach ([true, false] as $private) {
    $repo = array_replace($metadata, ['private' => $private, 'visibility' => $private ? 'private' : 'public']);
    $prefix = $private ? $activeProfile : 'ISMD5_PROD_PUBLIC_DDDDDDDDDDDDDDDD_';
    $state = array_replace($active, [
        'status' => 'active', 'repository' => $repo['full_name'], 'repositoryId' => $repo['id'],
        'activeSource' => releaseEvidenceRepositoryMetadata($repo), 'activeProfile' => $prefix, 'candidate' => $prefix,
        'activeConnection' => array_replace($active['activeConnection'], ['profile' => $prefix]),
    ]);
    $read = static function (string $step, string $method, string $path) use ($repo): array {
        must($step === 'resolve_repository' && $method === 'GET' && $path === '/repositories/' . $repo['id']);
        return $repo;
    };
    $view = productionSetupEnvelope($state, $read);
    must($view['identity']['status'] === 'current' && $view['identity']['canonicalName'] === $repo['full_name']);
    must($view['setup']['activeProfile'] === $prefix && !$view['setup']['canDirectSetup']);
    $pending = array_replace($state, ['status' => 'checking', 'repositoryId' => 123, 'requested' => time()]);
    $denied = productionSetupEnvelope($pending, $read);
    must($denied['setup']['status'] === 'failed' && !$denied['setup']['canActivate']);
    must($denied['setup']['activationReason'] === 'repository_id_mismatch');
    $drift = productionSetupEnvelope($state, fn () =>
        array_replace($repo, ['owner' => array_replace($repo['owner'], ['id' => 88])]));
    must($drift['identity']['status'] === 'unknown' && $drift['identity']['error']['reason'] === 'current_source_mismatch');
    $missing = productionSetupEnvelope(array_diff_key($state, ['activeConnection' => true]), static fn () =>
        throw new LogicException('GitHub must not be queried without active source evidence'));
    must($missing['identity']['error']['reason'] === 'current_source_mismatch');
}
mustFail('current_source_mismatch', static fn () => productionRequireRepository(
    array_replace($metadata, ['owner' => array_replace($metadata['owner'], ['id' => 77])]), $source['repository'], source: $source));
mustFail('repository_not_approved', static fn () => productionRequireRepository(
    array_replace($metadata, ['fork' => true]), $source['repository'], source: $source));
$newRun = array_replace($run, ['repository' => ['id' => $newId]]);
$observed = productionRun($newRun, 'deploy', $source['repository'], $newId);
must($observed['repositoryId'] === $newId);
must(productionRun($run, 'deploy', $source['repository'], $newId) === null);
$newReservation = array_replace($reservation, ['repository' => $source['repository'], 'repositoryId' => $newId]);
must(productionPending($newReservation, [$status], $source)['status'] === 'requested');
must(productionPending($newReservation, [$observed], $source) === null);
must(productionPending(array_replace($newReservation, ['repositoryId' => PRODUCTION_REPOSITORY_ID]), [], $source) === null);

$profile = 'ISMD5_PROD_0123456789ABCDEF_';
$candidate = ['candidate' => $profile, 'sha' => $sha];
$connection = array_replace($run, [
    'display_title' => 'Connection check ' . $profile . ' ' . $sha,
    'head_sha' => $sha, 'path' => '.github/workflows/production-connection-check.yml',
]);
must(productionConnectionRun($candidate, fn () => [$connection])['id'] === 124);
$operationCandidate=$candidate+['operationId'=>str_repeat('f',32)];
must(productionConnectionRun($operationCandidate,fn()=>[$connection])===null);
$operationRun=$connection; $operationRun['display_title'].=' '.str_repeat('f',32);
must(productionConnectionRun($operationCandidate,fn()=>[$operationRun])['id']===124);
must(productionConnectionRun($candidate, fn () => [array_replace($connection, ['head_sha' => str_repeat('b', 40)])]) === null);
foreach ([true, false] as $private) {
    $prefix = $private ? $profile : 'ISMD5_PROD_PUBLIC_0123456789ABCDEF_';
    $repo = ['id' => $newId, 'full_name' => $metadata['full_name'], 'private' => $private];
    $scoped = ['repositoryId' => $newId, 'repository' => $repo['full_name'], 'candidate' => $prefix, 'sha' => $sha,
        'operationId' => str_repeat('f', 32), 'configDigest' => str_repeat('e', 64)];
    $exactRun = array_replace($operationRun, ['repository' => $repo, 'head_repository' => $repo,
        'display_title' => 'Connection check ' . $prefix . ' ' . $sha . ' ' . $scoped['operationId'],
        'status' => 'completed', 'conclusion' => 'success']);
    must(productionConnectionRun($scoped, fn () => [$exactRun]) === $exactRun);
    must(productionConnectionRun(array_diff_key($scoped, ['configDigest' => true]), fn () => [$exactRun]) === null);
    foreach ([['full_name' => 'example-owner/other'], ['id' => $newId + 1], ['private' => !$private]] as $change) {
        must(productionConnectionRun($scoped, fn () =>
            [array_replace($exactRun, ['repository' => array_replace($repo, $change)])]) === null);
    }
    must(productionConnectionRun($scoped, fn () =>
        [array_replace($exactRun, ['head_repository' => ['id' => 123]])]) === null);
    $step = static fn (string $name): array => ['name' => $name, 'status' => 'completed', 'conclusion' => 'success'];
    $job = ['run_id' => $exactRun['id'], 'run_attempt' => $exactRun['run_attempt'], 'status' => 'completed',
        'head_sha' => $sha, 'conclusion' => 'success', 'labels' => ['ubuntu-24.04']];
    $validate = $job + ['name' => 'validate', 'steps' => [$step('Verify profile and exact workflow source')]];
    $verify = $job + ['name' => $private ? 'verify' : 'verify-isolated',
        'steps' => [$step('Verify candidate credential digest'), $step('Verify candidate production SSH key with host pin')]];
    $path = productionRepoPath($repo['full_name']);
    $observe = static function (array $jobs) use ($exactRun, $repo, $path, $private): array {
        $read = static function (string $step, string $method, string $endpoint) use ($jobs, $path, $exactRun): array {
            must($method === 'GET' && $endpoint === $path . '/actions/runs/' . $exactRun['id'] .
                '/attempts/' . $exactRun['run_attempt'] . '/jobs?per_page=30');
            return ['total_count' => count($jobs), 'jobs' => $jobs];
        };
        return productionConnectionEvidence($exactRun, $repo['full_name'], $read, $path, !$private);
    };
    must($observe([$validate, $verify])['verified']);
    must(!$observe([$verify])['verified']);
    must(!$observe([$validate, $validate, $verify])['verified']);
    must(!$observe([$validate, array_replace($verify, ['steps' => [$verify['steps'][1]]])])['verified']);
    must(!$observe([$validate, array_replace($verify, ['labels' => ['self-hosted']])])['verified']);
    must(!$observe([$validate, array_replace($verify, ['head_sha' => str_repeat('8', 40)])])['verified']);
    $stale = $observe([$validate, array_replace($verify, ['run_attempt' => 1])]);
    must(!$stale['verified'] && $stale['jobsError']['reason'] === 'connection_attempt_mismatch');
}
must(productionRepoPath('sample-team/widget') === '/repos/sample-team/widget');
$candidate = ['id' => PRODUCTION_REPOSITORY_ID, 'private' => true, 'default_branch' => 'main', 'full_name' => 'sample-team/widget'];
productionRequireRepository($candidate, 'sample-team/widget');
$renamed = array_replace($candidate, ['full_name' => 'new-owner/renamed']);
must(productionRepoPath('new-owner/renamed') === '/repos/new-owner/renamed');
productionRequireRepository($renamed, 'new-owner/renamed');
$public = [
    'id' => PRODUCTION_REPOSITORY_ID, 'private' => false, 'visibility' => 'public',
    'default_branch' => 'main', 'full_name' => 'sample-team/widget', 'fork' => false, 'archived' => false,
    'owner' => ['id' => 540987, 'login' => 'sample-team', 'type' => 'User'],
];
must(productionRequireRepository($public, 'sample-team/widget'));
mustFail('repository_not_private', fn () => productionRequireRepository($public, 'sample-team/widget', false));
foreach ([['fork' => true], ['archived' => true], ['visibility' => 'internal'], ['owner' => ['id' => 42]]] as $change) {
    mustFail('repository_not_approved', fn () => productionRequireRepository(array_replace($public, $change), 'sample-team/widget'));
}
must(productionCanonicalRepository(fn () => $public) === 'sample-team/widget');
must(productionProfile('ISMD5_PROD_PUBLIC_0123456789ABCDEF_'));
must(!productionProfile('ISMD5_PROD_PUBLIC_0123456789abcdef_'));
$mainProtected = true;
$branchPolicy = ['name' => 'main', 'type' => 'branch'];
$environmentApi = static function (string $step, string $method, string $path) use (&$mainProtected, &$branchPolicy): array {
    must($step === 'verify_public_environment' && $method === 'GET');
    return match ($path) {
        '/repos/sample-team/widget/environments/ismd5-production-public' => [
            'name' => PRODUCTION_PUBLIC_ENVIRONMENT,
            'deployment_branch_policy' => ['protected_branches' => false, 'custom_branch_policies' => true],
        ],
        '/repos/sample-team/widget/environments/ismd5-production-public/deployment-branch-policies?per_page=2' =>
            ['total_count' => 1, 'branch_policies' => [$branchPolicy]],
        '/repos/sample-team/widget/branches/main' => ['protected' => $mainProtected],
        default => throw new LogicException('Unexpected environment request'),
    };
};
productionCheckPublicEnvironment($environmentApi, '/repos/sample-team/widget');
$mainProtected = false;
mustFail('public_environment_policy_required', fn () => productionCheckPublicEnvironment($environmentApi, '/repos/sample-team/widget'));
$mainProtected = true;
$branchPolicy['type'] = 'tag';
mustFail('public_environment_policy_required', fn () => productionCheckPublicEnvironment($environmentApi, '/repos/sample-team/widget'));
foreach ([
    [['id' => 9], 'repository_id_mismatch'],
    [['private' => false], 'repository_not_approved'],
    [['full_name' => 'old-owner/widget'], 'repository_name_mismatch'],
    [['default_branch' => 'develop'], 'repository_default_branch_mismatch'],
] as [$change, $reason]) {
    try {
        productionRequireRepository(array_replace($candidate, $change), 'sample-team/widget');
        throw new LogicException('Wrong production repository accepted');
    } catch (ProductionUpdateFailure $error) {
        must($error->step === 'verify_repository' && $error->reason === $reason);
    }
}
try {
    productionRepoPath('other/widget?private=true');
    throw new LogicException('Unapproved repository accepted');
} catch (ProductionUpdateFailure $error) {
    must($error->step === 'verify_repository' && $error->reason === 'invalid_repository');
}
must(productionGithubReason(new RuntimeException('private diagnostic', 403)) === 'github_permission_denied');
must(productionGithubReason(new RuntimeException('private diagnostic', 404)) === 'github_resource_not_found');

$legacy = 'ghs_' . str_repeat('a', 36);
$stateless = 'ghs_123456_' . str_repeat('a', 24) . '.' . str_repeat('b', 350) . '.' . str_repeat('c', 171);
must(strlen($stateless) > 512);
must(productionInstallationTokenFromResponse(['token' => $legacy]) === $legacy);
must(productionInstallationTokenFromResponse(['token' => $stateless]) === $stateless);
foreach ([[], ['token' => 123], ['token' => ''], ['token' => 'with space'], ['token' => $legacy . "\r\nX-Test: value"]] as $response) {
    try {
        productionInstallationTokenFromResponse($response);
        throw new LogicException('Invalid installation token accepted');
    } catch (ProductionUpdateFailure $error) {
        must($error->step === 'connect_github_app' && $error->reason === 'github_invalid_response');
    }
}
// Both read and dispatch tokens must retain Contents: read for branch/SHA checks.
must(productionReleasePermissions('read') === ['actions' => 'read', 'contents' => 'read']);
must(productionReleasePermissions('write') === ['actions' => 'write', 'contents' => 'read']);
try {
    productionReleasePermissions('admin');
    throw new LogicException('Invalid release scope accepted');
} catch (InvalidArgumentException $error) {
    must($error->getMessage() === 'invalid_release_actions_access');
}

$canonical = 'new-owner/widget';
$expectedRepo = $canonical;
$info = ['id' => PRODUCTION_REPOSITORY_ID, 'private' => true, 'default_branch' => 'main', 'full_name' => $canonical];
foreach ([
    ['id' => 5, 'reason' => 'repository_id_mismatch'],
    ['private' => false, 'reason' => 'repository_not_approved'],
    ['default_branch' => 'work', 'reason' => 'repository_default_branch_mismatch'],
    ['full_name' => 'https://external.example/path', 'reason' => 'invalid_repository'],
] as $change) {
    $reason = $change['reason'];
    unset($change['reason']);
    mustFail($reason, static fn () => productionCanonicalRepository(static fn () => array_replace($info, $change)));
}
must(productionGithubEndpoint('/repositories/78102345') === 'https://api.github.com/repositories/78102345');
mustFail('invalid_repository', static fn () => productionGithubEndpoint('//untrusted.invalid/repositories/78102345'));
mustFail('repository_name_mismatch', static fn () => productionGithubResponse(
    'verify_repository', 301, '{"location":"https://untrusted.invalid"}'
));
mustFail('repository_moved', static fn () => productionGithubResponse(
    'resolve_repository', 307, '{"location":"https://untrusted.invalid"}'
));
foreach ([401 => 'github_token_invalid', 403 => 'github_permission_denied', 404 => 'github_resource_not_found',
    422 => 'github_validation_failed', 429 => 'github_rate_limited', 503 => 'github_server_error'] as $code => $reason) {
    mustFail($reason, static fn () => productionGithubResponse('resolve_repository', $code, '{"message":"fixture"}'));
}
mustFail('github_invalid_response', static fn () => productionGithubResponse('resolve_repository', 200, 'invalid'));

$directory = sys_get_temp_dir() . '/um-v2-' . bin2hex(random_bytes(12));
mkdir($directory, 0700);
$prepareCount = $dispatchCount = $variableWrites = 0;
$lostDispatchResponse = true;
$lostActivationResponse = false;
$activeRelease = false;
$jobsError = false;
$mismatchAttempt = false;
$jobsEmpty = false;
$isolatedJob = false;
$runState = null;
$mainSha = $sha;
$mainReadsBeforeDrift = null;
$remoteProfile = 'ISMD5_PROD_AAAAAAAAAAAAAAAA_';
$checkDigest = false;
$previousProfile = $remoteProfile;
$requested = 'old-owner/widget';
$api = static function (string $step, string $method, string $path, ?array $body = null) use (
    &$canonical, &$info, &$mainSha, &$runState, &$lostDispatchResponse, &$activeRelease, &$jobsError,
    &$mismatchAttempt, &$jobsEmpty, &$isolatedJob, &$remoteProfile, &$dispatchCount, &$variableWrites, $environmentApi,
    &$checkDigest, &$mainReadsBeforeDrift, &$lostActivationResponse
): array {
    $prefix = '/repos/' . $canonical;
    if ($step === 'verify_public_environment') return $environmentApi($step, $method, $path);
    if ($path === '/repositories/' . PRODUCTION_REPOSITORY_ID && $method === 'GET') {
        return array_replace($info, ['full_name' => $canonical]);
    }
    if ($path === $prefix && $method === 'GET') return array_replace($info, ['full_name' => $canonical]);
    if ($path === $prefix . '/branches/main' && $method === 'GET') {
        $observedSha = $mainReadsBeforeDrift !== null && $mainReadsBeforeDrift-- === 0 ? str_repeat('7', 40) : $mainSha;
        return ['commit' => ['sha' => $observedSha]];
    }
    if ($step === 'dispatch_connection_check' && $method === 'POST' &&
        $path === $prefix . '/actions/workflows/production-connection-check.yml/dispatches') {
        ++$dispatchCount;
        must($body['ref'] === 'main' && $body['inputs']['sha'] === $mainSha && productionProfile($body['inputs']['profile']));
        if ($lostDispatchResponse) throw new ProductionUpdateFailure($step, 'github_unreachable');
        return [];
    }
    if ($method === 'GET' && preg_match('~^' . $prefix . '/actions/workflows/[a-z-]+\.yml$~D', $path)) {
        return ['state' => 'active'];
    }
    if ($method === 'GET' && str_starts_with($path, $prefix . '/actions/workflows/production-connection-check.yml/runs?')) {
        return ['workflow_runs' => $runState === null ? [] : $runState];
    }
    if ($method === 'GET' && str_starts_with($path, $prefix . '/actions/workflows/')) {
        return ['workflow_runs' => $activeRelease ? [['status' => 'in_progress']] : []];
    }
    if ($method === 'GET' && preg_match('~/actions/runs/([0-9]+)/attempts/([0-9]+)/jobs~', $path, $match)) {
        if ($jobsError) throw new ProductionUpdateFailure($step, 'github_server_error', 502);
        $jobs = $jobsEmpty ? [] : [['run_id' => (int) $match[1],
            'run_attempt' => (int) $match[2] + (int) $mismatchAttempt, 'name' => $isolatedJob ? 'verify-isolated' : 'verify',
            'status' => 'completed', 'conclusion' => 'success',
            'steps' => [['name' => 'Verify candidate production SSH key with host pin',
                'status' => 'completed', 'conclusion' => 'success']]]];
        if ($checkDigest && !$jobsEmpty) $jobs[0]['steps'][] = ['name' => 'Verify candidate credential digest',
            'status' => 'completed', 'conclusion' => 'success'];
        return ['total_count' => count($jobs), 'jobs' => $jobs];
    }
    if ($path === $prefix . '/actions/variables/' . PRODUCTION_PROFILE_VARIABLE) {
        if ($method === 'GET') return ['value' => $remoteProfile];
        if ($method === 'PATCH') {
            ++$variableWrites;
            $remoteProfile = $body['value'];
            if ($lostActivationResponse) throw new ProductionUpdateFailure($step, 'github_unreachable');
            return [];
        }
    }
    throw new LogicException('Unexpected GitHub fixture request ' . $step . ' ' . $method . ' ' . $path);
};
$origin = static function (string $target, string $name) use (&$mainSha, &$canonical): void {
    must($target === $mainSha && $name === $canonical);
};
$prepare = static function (string $path, string $candidate, callable $save) use (&$prepareCount, $directory): void {
    ++$prepareCount;
    must(str_starts_with($path, '/repos/') && productionProfile($candidate));
    must(productionReadProvision($directory)['phase'] === 'validating');
    $save('write_candidate_secrets');
    must(productionReadProvision($directory)['phase'] === 'provisioning');
};
$readOnly = static function (string $step, string $method, string $path) use ($api): array {
    must($method === 'GET');
    return $api($step, $method, $path);
};

try {
    $old = ['status' => 'active', 'activeRepository' => $requested,
        'activeRepositoryId' => PRODUCTION_REPOSITORY_ID, 'activeProfile' => $previousProfile,
        'sha' => str_repeat('e', 40), 'runId' => 92, 'attempt' => 1];
    $oldConnection = productionProvisionActiveConnection($old);
    must($oldConnection !== null && $oldConnection['runId'] === 92);
    productionWrite(productionProvisionRecord($directory), $old);
    $moved = productionSetupEnvelope(productionReadProvision($directory), $readOnly);
    must($moved['identity']['status'] === 'repository_moved' && $moved['identity']['configuredName'] === $requested);
    must($moved['identity']['canonicalName'] === $canonical && $moved['setup']['status'] === 'active');
    mustFail('repository_name_mismatch', static fn () => productionProvisionStage(
        $requested, str_repeat('a', 32), api: $api, prepare: $prepare, verifyOrigin: $origin, directory: $directory
    ));
    must($prepareCount === 0 && $dispatchCount === 0);

    $lock = productionLock('provision', $directory);
    try {
        $process = proc_open([PHP_BINARY, __FILE__, 'lock-probe', $directory], [
            0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w'],
        ], $pipes);
        must(is_resource($process) && proc_close($process) === 0);
        mustFail('operation_in_progress', static fn () => productionProvisionStage(
            $canonical, str_repeat('a', 32), api: $api, prepare: $prepare, verifyOrigin: $origin, directory: $directory
        ));
    } finally {
        fclose($lock);
    }
    $requestId = str_repeat('a', 32);
    $stage = productionProvisionStage($canonical, $requestId, api: $api,
        prepare: $prepare, verifyOrigin: $origin, directory: $directory);
    $profile = $stage['setup']['candidateId'];
    must($stage['setup']['status'] === 'dispatch_pending' && $stage['setup']['activeProfile'] === $previousProfile);
    must($prepareCount === 1 && $dispatchCount === 1);
    $saved = productionReadProvision($directory);
    must($saved['sha'] !== $oldConnection['connectionSha']);
    must(productionProvisionActiveConnection($saved) === $oldConnection);
    $saved['requested'] -= 180;
    productionWrite(productionProvisionRecord($directory), $saved);
    foreach ([$requestId, str_repeat('b', 32)] as $duplicate) {
        $same = productionProvisionStage($canonical, $duplicate, api: $api,
            prepare: $prepare, verifyOrigin: $origin, directory: $directory);
        must($same['setup']['candidateId'] === $profile && $same['revision'] === $stage['revision']);
    }
    must($prepareCount === 1 && $dispatchCount === 1);
    $stillPending = productionSetupEnvelope($saved, $readOnly);
    must($stillPending['setup']['activationReason'] === 'dispatch_unconfirmed');
    mustFail('candidate_already_pending', static fn () => productionProvisionStage(
        $canonical, str_repeat('c', 32), $profile, $api, $prepare, $origin, $directory
    ));

    $runState = [array_replace($connection, [
        'display_title' => 'Connection check ' . $profile . ' ' . $sha . ' ' . $saved['operationId'],
        'run_attempt' => 1, 'status' => 'queued', 'created_at' => gmdate('c'),
    ])];
    $queued = productionSetupEnvelope($saved, $readOnly);
    must($queued['setup']['status'] === 'queued' && !$queued['setup']['canActivate']);
    $runState[0]['status'] = 'in_progress';
    must(productionSetupEnvelope($saved, $readOnly)['setup']['status'] === 'running');
    $runState[0]['status'] = 'completed';
    $runState[0]['conclusion'] = 'success';
    $verified = productionSetupEnvelope($saved, $readOnly);
    must($verified['setup']['status'] === 'verified_waiting_activation' && $verified['setup']['canActivate']);
    $runState[] = array_replace($runState[0], ['run_attempt' => 2, 'status' => 'in_progress', 'conclusion' => null]);
    $rerun = productionSetupEnvelope($saved, $readOnly);
    must($rerun['setup']['attempt'] === 2 && !$rerun['setup']['canActivate']);
    $runState[1]['status'] = 'completed';
    $runState[1]['conclusion'] = 'cancelled';
    must(productionSetupEnvelope($saved, $readOnly)['setup']['activationReason'] === 'connection_check_cancelled');
    $runState[1]['conclusion'] = 'success';
    $jobsError = true;
    $broken = productionSetupEnvelope($saved, $readOnly);
    must($broken['setup']['attempt'] === 2 && !$broken['setup']['canActivate'] && $broken['setup']['checkError']['httpStatus'] === 502);
    $jobsError = false;
    $mismatchAttempt = true;
    must(productionSetupEnvelope($saved, $readOnly)['setup']['checkError']['reason'] === 'connection_attempt_mismatch');
    $mismatchAttempt = false;
    $jobsEmpty = true;
    must(productionSetupEnvelope($saved, $readOnly)['setup']['activationReason'] === 'connection_evidence_missing');
    $jobsEmpty = false;
    $mainSha = str_repeat('b', 40);
    must(productionSetupEnvelope($saved, $readOnly)['setup']['activationReason'] === 'main_sha_changed');
    mustFail('main_sha_changed', static fn () => productionProvisionActivate($canonical, $profile, $api, $origin,
        directory: $directory));
    $mainSha = $sha;
    $activeRelease = true;
    must(!productionSetupEnvelope($saved, $readOnly)['setup']['canActivate']);
    mustFail('operation_in_progress', static fn () => productionProvisionActivate($canonical, $profile, $api, $origin,
        directory: $directory));
    $activeRelease = false;
    $expired = array_replace($saved, ['requested' => time() - PRODUCTION_CANDIDATE_TTL]);
    must(productionSetupEnvelope($expired, $readOnly)['setup']['status'] === 'expired');
    must(productionSetupEnvelope($expired, $readOnly)['setup']['activeProfile'] === $previousProfile);
    $canonical = 'moved-again/widget';
    must(productionSetupEnvelope($saved, $readOnly)['setup']['activationReason'] === 'repository_name_mismatch');
    mustFail('repository_name_mismatch', static fn () => productionProvisionActivate($expectedRepo, $profile, $api, $origin,
        directory: $directory));
    $canonical = $expectedRepo;

    mustFail('state_unwritable', static fn () => productionProvisionActivate($canonical, $profile, $api, $origin,
        static function (): void {
            throw new ProductionUpdateFailure('save_state', 'state_unwritable');
        }, $directory));
    $uncommitted = productionReadProvision($directory);
    must($variableWrites === 1 && $remoteProfile === $profile && $uncommitted['activeProfile'] === $previousProfile);
    must(productionProvisionActiveConnection($uncommitted) === $oldConnection && !isset($uncommitted['previousConnection']));
    $reconcile = productionSetupEnvelope($uncommitted, $readOnly);
    must($reconcile['setup']['activationPending'] && $reconcile['setup']['canActivate']);
    must($reconcile['setup']['activationReason'] === 'activation_reconcile_required');
    mustFail('activation_reconcile_required', static fn () => productionProvisionCancel($canonical, $profile, $directory));
    $activated = productionProvisionActivate($canonical, $profile, $api, $origin, directory: $directory);
    must($activated['setup']['status'] === 'active' && $activated['setup']['activeProfile'] === $profile);
    must($activated['setup']['runId'] === 124 && $activated['setup']['attempt'] === 2);
    must($variableWrites === 1 && $activated['revision'] > $uncommitted['revision']);
    $committed = productionReadProvision($directory);
    must($committed['previousProfile'] === $previousProfile && $committed['previousRepository'] === $requested);
    must($committed['previousConnection'] === $oldConnection && $committed['previousRetainUntil'] > time());
    $newConnection = productionProvisionActiveConnection($committed);
    must($newConnection['connectionSha'] === $saved['sha'] && $newConnection['runId'] === 124 &&
        $newConnection['attempt'] === 2 && $newConnection['revision'] === $activated['revision']);
    must(!isset($committed['activation']));
    must(productionProvisionActivate($canonical, $profile, $api, $origin, directory: $directory)['revision'] === $activated['revision']);
    must(productionReadProvision($directory)['previousConnection'] === $oldConnection);

    $legacy = array_diff_key($saved, array_flip(['revision', 'phase', 'timeline', 'dispatchAccepted']));
    productionWrite(productionProvisionRecord($directory), $legacy);
    must(productionSetupEnvelope(productionReadProvision($directory), $readOnly)['setup']['canActivate']);
    $lostDispatchResponse = false;
    $mainSha = str_repeat('d', 40);
    $next = productionProvisionStage($canonical, str_repeat('d', 32), $profile, $api, $prepare, $origin, $directory);
    must($next['setup']['candidateId'] === $profile && $prepareCount === 2 && $dispatchCount === 2);
    mustFail('candidate_changed', static fn () => productionProvisionActivate($canonical, $profile, $api, $origin,
        directory: $directory, operation: $saved['operationId']));
    mustFail('connection_check_not_found', static fn () => productionProvisionActivate($canonical, $profile, $api, $origin,
        directory: $directory));
    $cancelled = productionProvisionCancel($canonical, $next['setup']['candidateId'], $directory);
    must($cancelled['setup']['status'] === 'idle' && $cancelled['setup']['activeProfile'] === $previousProfile);

    file_put_contents(productionProvisionRecord($directory), '{');
    mustFail('setup_state_invalid', static fn () => productionReadProvision($directory));
    mustFail('setup_state_invalid', static fn () => productionProvisionStage($canonical, str_repeat('e', 32),
        api: $api, prepare: $prepare, verifyOrigin: $origin, directory: $directory));
    must($prepareCount === 2 && $dispatchCount === 2);

    productionWrite(productionProvisionRecord($directory), ['status' => 'active', 'activeProfile' => $previousProfile]);
    $canonical = $public['full_name'];
    $info = $public;
    $branchPolicy['type'] = 'branch';
    $runState = null;
    $publicPrepare = static function (string $path, string $candidate, callable $save, bool $isolated) use ($prepare): void {
        must($isolated && str_starts_with($candidate, PRODUCTION_PUBLIC_PROFILE_PREFIX));
        $prepare($path, $candidate, $save);
    };
    $mainProtected = false;
    mustFail('public_environment_policy_required', static fn () => productionProvisionStage($canonical, str_repeat('f', 32),
        api: $api, prepare: $publicPrepare, verifyOrigin: $origin, directory: $directory));
    must($prepareCount === 2 && $dispatchCount === 2);
    $mainProtected = true;
    $stage = productionProvisionStage($canonical, str_repeat('1', 32), api: $api, prepare: $publicPrepare,
        verifyOrigin: $origin, directory: $directory);
    $publicProfile = $stage['setup']['candidateId'];
    $runState = [array_replace($connection, [
        'display_title' => 'Connection check ' . $publicProfile . ' ' . $mainSha . ' ' . str_repeat('1', 32),
        'head_sha' => $mainSha, 'status' => 'completed', 'conclusion' => 'success', 'created_at' => gmdate('c'),
    ])];
    mustFail('connection_evidence_missing', static fn () => productionProvisionActivate(
        $canonical, $publicProfile, $api, $origin, directory: $directory));
    $isolatedJob = true;
    $info['private'] = true;
    $info['visibility'] = 'private';
    mustFail('repository_visibility_changed', static fn () => productionProvisionActivate(
        $canonical, $publicProfile, $api, $origin, directory: $directory));
    $info = $public;
    $activated = productionProvisionActivate($canonical, $publicProfile, $api, $origin, directory: $directory);
    must($activated['setup']['status'] === 'active' && $activated['setup']['activeProfile'] === $publicProfile);
    $stable = productionReadProvision($directory);
    $stable['activeConfigDigest'] = str_repeat('9',64);
    productionWrite(productionProvisionRecord($directory),$stable);
    $counts = [$prepareCount,$dispatchCount,$variableWrites];
    for($i=0;$i<10;$i++) {
        $same = productionProvisionStage($canonical,md5('repeat-'.$i),api:$api,prepare:$publicPrepare,
            verifyOrigin:$origin,directory:$directory,fingerprint:static fn(bool $public):string=>str_repeat('9',64));
        must($same['setup']['activeProfile']===$publicProfile && $same['setup']['status']==='active');
    }
    must([$prepareCount,$dispatchCount,$variableWrites]===$counts);
    $checked = productionProvisionStage($canonical,md5('connection-check'),api:$api,prepare:$publicPrepare,
        verifyOrigin:$origin,directory:$directory,fingerprint:static fn(bool $public):string=>str_repeat('9',64),forceCheck:true);
    must($checked['setup']['candidateId']===$publicProfile && $prepareCount===$counts[0] && $dispatchCount===$counts[1]+1);
    must($checked['setup']['operationId']===md5('connection-check'));

    foreach ([false, true] as $isPublic) {
        $info = $isPublic ? $public : $candidate;
        $canonical = $info['full_name'];
        $isolatedJob = $isPublic;
        $prefix = $isPublic ? PRODUCTION_PUBLIC_PROFILE_PREFIX : 'ISMD5_PROD_';
        $current = $prefix . str_repeat('B', 16) . '_';
        $previous = $prefix . str_repeat('C', 16) . '_';
        $remoteProfile = $current;
        $oldDigest = str_repeat('c', 64);
        $newDigest = str_repeat('b', 64);
        $anchor = ['repository' => $canonical, 'repositoryId' => (string) PRODUCTION_REPOSITORY_ID,
            'connectionSha' => str_repeat('f', 40), 'runId' => 125, 'attempt' => 1];
        $known = ['status' => 'active', 'revision' => 20, 'activeRepository' => $canonical,
            'activeRepositoryId' => PRODUCTION_REPOSITORY_ID, 'activeProfile' => $current,
            'activeConfigDigest' => $newDigest, 'activeConnection' => $anchor + ['revision' => 20, 'profile' => $current],
            'previousProfile' => $previous, 'previousConfigDigest' => $oldDigest,
            'previousConnection' => $anchor + ['revision' => 10, 'profile' => $previous],
            'previousRetainUntil' => time() + 600];
        productionWrite(productionProvisionRecord($directory), $known);
        $request = md5('restore profile' . (int) $isPublic);
        $stageRestore = static fn (int $revision) => productionProvisionStage($canonical, $request,
            api: $api, prepare: $prepare, verifyOrigin: $origin, directory: $directory, restoreRevision: $revision);
        $counts = [$prepareCount, $dispatchCount, $variableWrites];
        $changedOwner = $isPublic ? array_replace(releaseEvidenceRepositoryMetadata($info), ['ownerId' => 123456]) : null;
        if ($changedOwner !== null) {
            productionWrite(productionProvisionRecord($directory),
                $known + ['activeSource' => $changedOwner, 'previousSource' => $changedOwner]);
            mustFail('previous_profile_unavailable', static fn () => $stageRestore(10));
            productionWrite(productionProvisionRecord($directory), $known);
        }
        mustFail('previous_profile_unavailable', static fn () => $stageRestore(9));
        $activeRelease = true;
        mustFail('operation_in_progress', static fn () => $stageRestore(10));
        $activeRelease = false;
        must([$prepareCount, $dispatchCount, $variableWrites] === $counts);
        $checkDigest = false;
        $stage = $stageRestore(10);
        must($stage['setup']['restore'] && $stage['setup']['candidateId'] === $previous && $remoteProfile === $current);
        must($stage['setup']['restorableProfile']['expiresAt'] === $known['previousRetainUntil']);
        must($stageRestore(10)['revision'] === $stage['revision']);
        must([$prepareCount, $dispatchCount, $variableWrites] === [$counts[0], $counts[1] + 1, $counts[2]]);
        $staged = productionReadProvision($directory);
        must($staged['configDigest'] === $oldDigest);
        $runState = [array_replace($connection, [
            'display_title' => 'Connection check ' . $previous . ' ' . $mainSha . ' ' . $request,
            'head_sha' => $mainSha, 'status' => 'completed', 'conclusion' => 'success', 'created_at' => gmdate('c'),
        ])];
        $activateRestore = static fn (?callable $commit = null) => productionProvisionActivate($canonical, $previous,
            $api, $origin, $commit, $directory, operation: $request);
        mustFail('connection_evidence_missing', $activateRestore);
        $checkDigest = true;
        if ($changedOwner !== null) {
            productionWrite(productionProvisionRecord($directory),
                $staged + ['activeSource' => $changedOwner, 'previousSource' => $changedOwner]);
            mustFail('previous_profile_unavailable', $activateRestore);
        }
        productionWrite(productionProvisionRecord($directory), array_replace($staged, ['previousRetainUntil' => time() - 1]));
        mustFail('previous_profile_unavailable', $activateRestore);
        productionWrite(productionProvisionRecord($directory), $staged);
        $remoteProfile = $prefix . str_repeat('D', 16) . '_';
        mustFail('activation_variable_changed', $activateRestore);
        $remoteProfile = $current;
        $mainReadsBeforeDrift = 1;
        mustFail('main_sha_changed', $activateRestore);
        $mainReadsBeforeDrift = null;
        must($remoteProfile === $current && $variableWrites === $counts[2]);
        $lostActivationResponse = true;
        mustFail('github_unreachable', $activateRestore);
        $lostActivationResponse = false;
        must($remoteProfile === $previous && $variableWrites === $counts[2] + 1);
        $pending = productionReadProvision($directory);
        must($pending['activeProfile'] === $current && $pending['activation']['sha'] === $staged['sha']);
        $mainSha = str_repeat('8', 40);
        $runState = [];
        productionWrite(productionProvisionRecord($directory), array_replace($pending, [
            'requested' => time() - PRODUCTION_CANDIDATE_TTL - 1, 'previousRetainUntil' => time() - 1,
        ]));
        $setup = productionSetupEnvelope(productionReadProvision($directory), $readOnly)['setup'];
        must($setup['activationPending'] && $setup['canActivate'] && $setup['activationReason'] === 'activation_reconcile_required');
        $activation = $activateRestore();
        $restored = productionReadProvision($directory);
        must($activation['setup']['activeProfile'] === $previous && $restored['activeConfigDigest'] === $oldDigest);
        must($restored['activeConnection']['connectionSha'] === $staged['sha'] &&
            $restored['activeConnection']['runId'] === $pending['activation']['runId'] &&
            $restored['activeConnection']['attempt'] === $pending['activation']['attempt']);
        must($restored['previousProfile'] === $current && $restored['previousConfigDigest'] === $newDigest);
        if ($isPublic) {
            must($restored['activeSource'] === releaseEvidenceRepositoryMetadata($info));
            must(releaseEvidenceSelectSource($restored, '')['revision'] === $activation['revision']);
        }
        must($activateRestore()['revision'] === $activation['revision'] && $variableWrites === $counts[2] + 1);
    }
} finally {
    foreach (glob($directory . '/*') as $file) unlink($file);
    rmdir($directory);
}

echo "production update assertions passed (" . $assertions . ")\n";
