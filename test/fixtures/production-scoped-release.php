<?php
declare(strict_types=1);

require __DIR__ . '/../../scripts/production-app.php';
require __DIR__ . '/../../scripts/verify-release-ci.php';

function expect(bool $value, string $description): void
{
    global $assertions;
    ++$assertions;
    if (!$value) throw new RuntimeException($description);
}

function expectFailure(string $reason, callable $call): void
{
    try {
        $call();
    } catch (ProductionUpdateFailure $error) {
        expect($error->reason === $reason, 'Expected ' . $reason . ', got ' . $error->reason);
        return;
    }
    throw new RuntimeException('Expected failure ' . $reason);
}

function fixtureRepository(int $id, string $name, bool $public): array
{
    return ['id' => $id, 'full_name' => 'fixture-lab/' . $name, 'private' => !$public, 'visibility' => $public ? 'public' : 'private',
        'default_branch' => 'main', 'fork' => false, 'archived' => false,
        'owner' => ['id' => 778, 'login' => 'fixture-lab', 'type' => 'Organization']];
}

function fixtureApproval(array $repo, array $app, string $sha, string $vault): void
{
    $record = releaseEvidenceRepositoryMetadata($repo);
    $record['repositoryId'] = (string) $record['repositoryId'];
    $record['ownerId'] = (string) $record['ownerId'];
    productionWrite($vault . '/repository-approval-' . $repo['id'] . '.json', $record +
        ['version' => 1, 'appId' => $app['appId'], 'installationId' => $app['installationId'],
            'mainSha' => $sha, 'expiresAt' => time() + 600]);
}

function fixtureReview(string $directory, string $vault, string $actor, array $active, array $target, string $sha, int $revision): array
{
    $app = productionSourceAppReference(productionAppCredentials($vault));
    $metadata = static function (array $repo): array {
        $identity = releaseEvidenceRepositoryMetadata($repo);
        $identity['repositoryId'] = (string) $identity['repositoryId'];
        $identity['ownerId'] = (string) $identity['ownerId'];
        return $identity + ['owner' => $repo['owner']['login']];
    };
    $current = ['version' => 1, 'anchor' => productionProvisionActiveConnection(productionReadProvision($directory)),
        'repository' => $metadata($active), 'app' => $app, 'mainSha' => $sha, 'checkedAt' => time()];
    productionWrite($directory . '/repository-source-current.json', $current);
    productionWrite($directory . '/repository-source-' . $actor . '.json', [
        'version' => 1, 'revision' => $revision, 'draft' => ['source' => 'active', 'repository' => $metadata($target),
            'app' => $app, 'mainSha' => $sha, 'checkedAt' => time()],
    ]);
    productionWrite($directory . '/repository-transition-' . $actor . '.json', ['version' => 1,
        'revision' => $revision, 'checkedAt' => time(), 'currentDigest' => productionSourceCurrentDigest($current),
        'evidence' => ['githubChecksPassed' => true, 'history' => 'identical', 'runtimeSha' => $sha, 'targetSha' => $sha],
        'connection' => ['checkedAt' => time(), 'releasePolicyReason' => null,
            'ssh' => ['keyId' => 10, 'fingerprint' => 'SHA256:' . str_repeat('A', 43)]],
        'actions' => ['status' => 'verified', 'runId' => 20, 'attempt' => 1,
            'repositoryId' => $target['id'], 'mainSha' => $sha, 'botId' => 777, 'botLogin' => 'fixture-app[bot]'],
    ]);
    fixtureApproval($target, $app, $sha, $vault);
    return ['actor' => $actor, 'revision' => $revision];
}

function fixtureStep(string $name): array
{
    return ['name' => $name, 'status' => 'completed', 'conclusion' => 'success'];
}

function fixtureRun(array $repo, string $sha, int $runId, string $workflow): array
{
    return ['id' => $runId, 'run_attempt' => 2, 'repository' => $repo, 'head_repository' => $repo, 'head_sha' => $sha,
        'path' => '.github/workflows/' . $workflow . '.yml', 'head_branch' => 'main', 'event' => 'workflow_dispatch'];
}

function fixtureVerifiedSetupReads(array $source, array $target, array $old, string $vault, callable $api): void
{
    $case = '';
    $issued = 0;
    $requested = [];
    $repo = $target['full_name'];
    $path = productionRepoPath($repo);
    $identity = $source['identity'];
    $scopedRead = static function (string $step, string $auth, string $method, string $resource, ?array $body = null) use (
        &$case, &$issued, &$requested, $target, $api
    ): array {
        if ($resource === '/app') return ['id' => 123, 'slug' => 'fixture-app'];
        if ($resource === '/app/installations/456') {
            return ['id' => $case === 'installation' ? 999 : 456, 'app_id' => 123,
                'account' => array_replace($target['owner'], $case === 'owner' ? ['id' => 99] : [])];
        }
        if ($resource === '/app/installations/456/access_tokens') {
            ++$issued;
            $permissions = ['actions' => 'read', 'contents' => 'read', 'actions_variables' => 'read'] +
                ($target['private'] ? [] : ['environments' => 'read']);
            expect($method === 'POST' && $body === [
                'repository_ids' => [$target['id']], 'permissions' => $permissions,
            ], 'Preflight requests only the verified destination and read permissions');
            if ($case === 'denied') throw new ProductionUpdateFailure($step, 'github_permission_denied', 403);
            return ['token' => 'synthetic-read-credential'];
        }
        expect($auth === 'synthetic-read-credential' && $method === 'GET' && $body === null,
            'The destination preflight only performs reads');
        $requested[] = $resource;
        return $case === 'repo_id' ? array_replace($target, ['id' => 99]) : $api($step, $method, $resource);
    };

    foreach (['owner', 'installation'] as $case) {
        expectFailure('github_app_installation_mismatch', fn () => productionVerifiedSetupReadApi($source, $vault, $scopedRead));
    }
    $case = '';
    expectFailure('source_selection_changed', fn () => productionVerifiedSetupReadApi(
        array_replace($source, ['identity' => array_diff_key($identity, ['repositoryId' => true])]), $vault, $scopedRead));
    expectFailure('github_app_installation_mismatch', fn () => productionVerifiedSetupReadApi(
        array_replace($source, ['app' => array_replace($source['app'], ['appRevision' => 999])]), $vault, $scopedRead));
    expect($issued === 0, 'Invalid identity cannot mint a repository token');
    $case = 'denied';
    expectFailure('github_permission_denied', fn () => productionVerifiedSetupReadApi($source, $vault, $scopedRead));
    expect($issued === 1 && $requested === [], 'Denied token cannot reach repository endpoints');

    $case = '';
    $read = productionVerifiedSetupReadApi($source, $vault, $scopedRead);
    [, $public, $repoId, $observed] = productionVerifySetupRepository($read, $repo, $identity);
    expect($repoId === $target['id'] && $observed === $identity && $public === !$target['private'],
        'Preflight verifies the exact destination identity and visibility');
    expect(productionSetupMainSha($read, $path, true) === $source['sha'], 'Preflight observes the reviewed protected main');
    expectFailure('github_permission_denied', fn () => $read('provision', 'PUT', $path . '/actions/secrets/test'));
    expectFailure('github_permission_denied', fn () => $read('read_other', 'GET', productionRepoPath($old['full_name'])));
    expectFailure('source_workflow_unverified', fn () =>
        productionStageCredentials($path, 'fixture-profile', static fn () => throw new LogicException(), $public, $repoId));
    $case = 'repo_id';
    expectFailure('repository_id_mismatch', fn () => productionVerifySetupRepository($read, $repo, $identity));
}

function fixtureVerifiedSetupWrites(array $source, array $target, array $old, string $vault): void
{
    $intent = 'dispatch';
    $path = productionRepoPath($target['full_name']);
    $connection = $path . '/actions/workflows/production-connection-check.yml/dispatches';
    $profile = ($target['private'] ? 'QUANGIT_PROD_' : PRODUCTION_PUBLIC_PROFILE_PREFIX) . 'BBBBBBBBBBBBBBBB_';
    $dispatchBody = ['ref' => 'main', 'inputs' => [
        'profile' => $profile, 'sha' => $source['sha'], 'operation_id' => str_repeat('b', 32),
        'credential_digest' => str_repeat('c', 64), 'repository_id' => (string) $target['id'],
    ]];
    $createBody = ['name' => PRODUCTION_PROFILE_VARIABLE, 'value' => $profile];
    $updateBody = ['value' => $profile];
    $calls = [];
    $request = static function (string $step, string $auth, string $method, string $resource, ?array $body = null) use (
        &$intent, &$calls, $target
    ): array {
        if ($resource === '/app') return ['id' => 123, 'slug' => 'fixture-app'];
        if ($resource === '/app/installations/456') return ['id' => 456, 'app_id' => 123, 'account' => $target['owner']];
        if ($resource === '/app/installations/456/access_tokens') {
            $permissions = $intent === 'dispatch' ? ['actions' => 'write', 'contents' => 'read'] : ['actions_variables' => 'write'];
            expect($body === ['repository_ids' => [$target['id']], 'permissions' => $permissions],
                'Writer uses one verified repo ID and purpose-specific permissions');
            return ['token' => 'synthetic-writer'];
        }
        expect($auth === 'synthetic-writer', 'The repository write uses the scoped token');
        $calls[] = [$method, $resource, $body];
        return [];
    };

    $dispatch = productionVerifiedSetupApi($source, $vault, 'dispatch', $request);
    expectFailure('github_permission_denied', fn () => $dispatch('verify', 'POST',
        productionRepoPath($old['full_name']) . '/actions/workflows/production-connection-check.yml/dispatches'));
    expectFailure('github_permission_denied', fn () => $dispatch('verify', 'POST', $path . '/actions/variables'));
    $dispatch('dispatch_connection_check', 'POST', $connection, $dispatchBody);

    $intent = 'activate';
    $activate = productionVerifiedSetupApi($source, $vault, 'activate', $request);
    expectFailure('github_permission_denied', fn () => $activate('verify', 'POST', $connection));
    expectFailure('github_permission_denied', fn () => $activate('verify', 'POST', $path . '/actions/variables', ['name' => 'other']));
    expectFailure('github_permission_denied', fn () => $activate('verify', 'PUT', $path . '/actions/secrets/profile'));
    $variable = $path . '/actions/variables/' . PRODUCTION_PROFILE_VARIABLE;
    expectFailure('github_permission_denied', fn () => $activate('verify', 'PATCH', $path . '/actions/variables/other', $updateBody));
    $activate('activate_candidate', 'POST', $path . '/actions/variables', $createBody);
    $activate('activate_candidate', 'PATCH', $variable, $updateBody);
    expect($calls === [
        ['POST', $connection, $dispatchBody],
        ['POST', $path . '/actions/variables', $createBody],
        ['PATCH', $variable, $updateBody],
    ], 'Scoped writers forward only the authorized requests with their complete bodies');
}

function fixtureScope(bool $publicTarget, string $directory, string $vault, bool $operatorProfile = false): void
{
    $old = fixtureRepository(32001, 'active-source', !$publicTarget);
    $target = fixtureRepository(32002, 'target-source', $publicTarget);
    $activeProfile = ($old['private'] ? 'QUANGIT_PROD_' : PRODUCTION_PUBLIC_PROFILE_PREFIX) . 'AAAAAAAAAAAAAAAA_';
    $sha = str_repeat('a', 40);
    $observedSha = $sha;
    $actor = str_repeat('1', 24);
    $vars = [$old['id'] => $activeProfile, $target['id'] => null];
    $dispatch = [];
    $switches = 0;
    $prepares = 0;
    $lostReply = false;
    $denied = false;
    $runRepo = $target;
    $runAttempt = 2;
    $jobsComplete = true;
    $protected = true;
    $connectionAttempt = $operatorProfile ? 1 : 2;
    $connectionActor = ['id' => 777, 'login' => 'fixture-app[bot]', 'type' => 'Bot'];
    $workflow = file_get_contents(__DIR__ . '/../../.github/workflows/production-connection-check.yml');
    $workflowTrusted = true;
    $dispatchDenied = false;
    $runnerScope = [$old['id'] => (string) $old['id'], $target['id'] => (string) $target['id']];

    $api = static function (string $step, string $method, string $path, ?array $body = null) use (
        $old, $target, $sha, &$observedSha, &$vars, &$dispatch, &$switches, &$lostReply, &$denied,
        &$runRepo, &$runAttempt, &$jobsComplete, &$protected, &$runnerScope, &$connectionAttempt,
        &$connectionActor, $workflow, &$workflowTrusted, &$dispatchDenied
    ): array {
        foreach ([$old, $target] as $repo) {
            $id = $repo['id'];
            $base = '/repos/' . $repo['full_name'];
            if ($path === '/repositories/' . $id || $path === $base) return $repo;
            if (!str_starts_with($path, $base . '/')) continue;
            $route = substr($path, strlen($base));
            if ($route === '/branches/main') return ['protected' => $protected, 'commit' => ['sha' => $observedSha]];
            $file = '.github/workflows/production-connection-check.yml';
            if ($route === '/contents/' . $file . '?ref=' . $sha) {
                expect($method === 'GET', 'Verifier reads the workflow at the approved SHA');
                return ['path' => $file, 'type' => 'file', 'encoding' => 'base64',
                    'content' => base64_encode($workflowTrusted ? $workflow : 'unreviewed workflow')];
            }
            if ($route === '/environments/' . PRODUCTION_PUBLIC_ENVIRONMENT) {
                expect(!$repo['private'] && $method === 'GET', 'Public policy read uses the public repository');
                return ['name' => PRODUCTION_PUBLIC_ENVIRONMENT,
                    'deployment_branch_policy' => ['protected_branches' => false, 'custom_branch_policies' => true]];
            }
            if (str_starts_with($route, '/environments/' . PRODUCTION_PUBLIC_ENVIRONMENT . '/deployment-branch-policies')) {
                return ['total_count' => 1, 'branch_policies' => [['name' => 'main', 'type' => 'branch']]];
            }
            if ($route === '/actions/variables/QUANGIT_PRODUCTION_REPOSITORY_ID' && $method === 'GET') {
                return ['value' => $runnerScope[$id]];
            }
            if ($route === '/actions/variables/' . PRODUCTION_PROFILE_VARIABLE && $method === 'GET') {
                if ($vars[$id] === null) throw new ProductionUpdateFailure($step, 'github_not_found', 404);
                return ['value' => $vars[$id]];
            }
            if ($route === '/actions/variables' && $method === 'POST') {
                expect($id === $target['id'] && $vars[$old['id']] !== null, 'Write uses only the destination repository');
                expect($vars[$id] === null && $body['name'] === PRODUCTION_PROFILE_VARIABLE, 'Create only a missing profile');
                ++$switches;
                $vars[$id] = $body['value'];
                if ($lostReply) throw new ProductionUpdateFailure($step, 'github_unreachable');
                return [];
            }
            if (str_starts_with($route, '/actions/workflows/') && str_ends_with($route, '.yml')) return ['state' => 'active'];
            if ($route === '/actions/workflows/production-connection-check.yml/dispatches') {
                expect($method === 'POST' && $body['ref'] === 'main' && $body['inputs']['sha'] === $sha &&
                    $body['inputs']['repository_id'] === (string) $id, 'Dispatch is scoped to the selected ID and exact main SHA');
                if ($dispatchDenied) throw new ProductionUpdateFailure($step, 'github_permission_denied', 403);
                $dispatch[$id] = $body['inputs'];
                return [];
            }
            if (str_starts_with($route, '/actions/workflows/production-connection-check.yml/runs?')) {
                if (!isset($dispatch[$id])) return ['workflow_runs' => []];
                $d = $dispatch[$id];
                return ['workflow_runs' => [array_replace(fixtureRun($repo, $sha, $id + 100, 'production-connection-check'),
                    ['run_attempt' => $connectionAttempt, 'actor' => $connectionActor,
                        'display_title' => 'Connection check ' . $d['profile'] . ' ' . $d['sha'] . ' ' . $d['operation_id'],
                        'status' => 'completed', 'conclusion' => 'success', 'created_at' => gmdate('c')])]];
            }
            if (str_starts_with($route, '/actions/workflows/')) return ['workflow_runs' => []];
            if ($route === '/actions/runs/' . ($id + 100) . '/attempts/' . $connectionAttempt . '/jobs?per_page=30') {
                $job = ['run_id' => $id + 100, 'run_attempt' => $connectionAttempt, 'head_sha' => $sha, 'labels' => ['ubuntu-24.04'],
                    'status' => 'completed', 'conclusion' => 'success'];
                return ['total_count' => 2, 'jobs' => [
                    $job + ['name' => 'validate', 'steps' => [fixtureStep('Verify profile and exact workflow source')]],
                    $job + ['name' => $repo['private'] ? 'verify' : 'verify-isolated', 'steps' => [
                        fixtureStep('Verify candidate credential digest'), fixtureStep('Verify candidate production SSH key with host pin')
                    ]],
                ]];
            }
            if ($route === '/actions/runs/700/attempts/2') {
                expect($id === $target['id'] && $method === 'GET', 'Release verifier reads the selected Deploy attempt');
                if ($denied) throw new ProductionUpdateFailure($step, 'github_permission_denied', 403);
                return array_replace(fixtureRun($runRepo, $sha, 700, 'deploy'), ['run_attempt' => $runAttempt, 'status' => 'in_progress']);
            }
            if ($route === '/actions/runs/700/attempts/2/jobs?per_page=100') {
                return ['total_count' => $jobsComplete ? 1 : 2, 'jobs' => [
                    ['name' => 'Verify main CI, VPS3 and production release scope', 'run_id' => 700,
                        'run_attempt' => 2, 'head_sha' => $sha, 'labels' => ['ubuntu-24.04'],
                        'status' => 'completed', 'conclusion' => 'success',
                        'steps' => [fixtureStep('Verify exact commit and tested PR evidence')]]
                ]];
            }
        }
        throw new LogicException('Unexpected fixture request ' . $method . ' ' . $path);
    };

    productionWrite(productionProvisionRecord($directory), ['revision' => 1, 'status' => 'active', 'activeProfile' => $activeProfile,
        'activeRepository' => $old['full_name'], 'activeRepositoryId' => $old['id'], 'activeConfigDigest' => str_repeat('e', 64),
        'activeSource' => releaseEvidenceRepositoryMetadata($old),
        'activeConnection' => ['repository' => $old['full_name'], 'repositoryId' => (string) $old['id'], 'profile' => $activeProfile,
            'revision' => 1, 'connectionSha' => $sha, 'runId' => 100, 'attempt' => 2],
    ]);
    $selection = fixtureReview($directory, $vault, $actor, $old, $target, $sha, 1);
    $origin = static fn (string $head, string $name) => expect($head === $sha &&
        in_array($name, [$old['full_name'], $target['full_name']], true), 'Git evidence matches the selected source');
    $runtime = static fn (): array => ['state' => 'VERIFIED', 'deployedSha' => $sha];
    $verifiedSource = productionVerifiedSetupSource($selection, productionReadProvision($directory), $runtime, $vault, $directory);
    fixtureVerifiedSetupReads($verifiedSource, $target, $old, $vault, $api);
    if ($operatorProfile) fixtureVerifiedSetupWrites($verifiedSource, $target, $old, $vault);
    $prepare = static function () use (&$prepares): void { ++$prepares; };
    $stage = static fn (?callable $writer, string $request = 'b'): array =>
        productionProvisionStage($target['full_name'], str_repeat($request, 32),
        api: $api, prepare: $writer, verifyOrigin: $origin, directory: $directory, fingerprint: static fn (): string => str_repeat('f', 64),
        sourceVerification: $selection, observeRuntime: $runtime, vault: $vault);
    $transition = productionReadSourceTransition($actor, $directory);
    $transitionPath = $directory . '/repository-transition-' . $actor . '.json';
    foreach ([
        null,
        ['status' => 'verified', 'runId' => 20, 'attempt' => 1],
        array_replace($transition['actions'], ['repositoryId' => $old['id']]),
        array_replace($transition['actions'], ['mainSha' => str_repeat('b', 40)]),
        array_replace($transition['actions'], ['attempt' => 2]),
    ] as $invalidReceipt) {
        productionWrite($transitionPath, array_replace($transition, ['actions' => $invalidReceipt]));
        expect(!productionSourceStatus($actor, $vault, $directory)['transition']['canStage'],
            'Missing or mismatched Actions receipt keeps staging unavailable');
        expectFailure('source_workflow_unverified', fn () => $stage($prepare));
    }
    expect($prepares === 0 && $dispatch === [], 'Invalid Actions receipts cannot prepare or dispatch a profile');
    productionWrite($transitionPath, $transition);
    expectFailure('source_transition_requires_check', fn () => productionProvisionStage($target['full_name'], md5('no-review'),
        api: $api, directory: $directory, vault: $vault));
    expectFailure('source_approval_required', fn () => $stage(null));
    expect($prepares === 0 && $dispatch === [], 'Alternate source never uses the legacy credential writer');
    $observedSha = str_repeat('d', 40);
    expectFailure('main_sha_changed', fn () => $stage($prepare));
    $observedSha = $sha;
    $runnerScope[$target['id']] = (string) $old['id'];
    expectFailure('source_workflow_unverified', fn () => $stage($prepare));
    expect($prepares === 0 && $dispatch === [], 'A mismatched runner scope cannot provision or dispatch');
    $runnerScope[$target['id']] = (string) $target['id'];
    $operation = str_repeat('b', 32);
    $expectedPrepares = 1;
    if ($operatorProfile) {
        $expectedPrepares = 0;
        $grantPath = $vault . '/candidate-approval-' . $target['id'] . '.json';
        $grant = ['version' => 1, 'purpose' => 'prepare_destination_profile', 'identity' => $verifiedSource['identity'],
            'sha' => $sha, 'app' => $verifiedSource['app'], 'selection' => $verifiedSource['selection'],
            'anchorDigest' => productionSourceCurrentDigest($verifiedSource['anchor']),
            'operationId' => str_repeat('d', 32),
            'profile' => ($publicTarget ? PRODUCTION_PUBLIC_PROFILE_PREFIX : 'QUANGIT_PROD_') . 'CCCCCCCCCCCCCCCC_',
            'configDigest' => str_repeat('e', 64), 'expiresAt' => time() + 600];
        foreach ([
            ['identity' => array_replace($grant['identity'], ['repositoryId' => $old['id']])],
            ['sha' => str_repeat('9', 40)],
            ['app' => array_replace($grant['app'], ['installationId' => '987'])],
            ['selection' => array_replace($grant['selection'], ['revision' => 2])],
            ['operationId' => 'invalid'], ['expiresAt' => time() - 1],
        ] as $invalid) {
            productionWrite($grantPath, array_replace($grant, $invalid));
            expectFailure('source_approval_required', fn () => $stage(null));
        }
        productionWrite($grantPath, $grant);
        $workflowTrusted = false;
        expectFailure('source_workflow_unverified', fn () => $stage(null));
        $workflowTrusted = true;
        $dispatchDenied = true;
        expectFailure('github_permission_denied', fn () => $stage(null, 'e'));
        expect($vars[$old['id']] === $activeProfile && $vars[$target['id']] === null &&
            productionReadProvision($directory)['activeProfile'] === $activeProfile && $switches === 0,
            'Failed dispatch leaves both active profiles unchanged');
        $dispatchDenied = false;
        expectFailure('candidate_changed', fn () => $stage(null, 'f'));
        $operation = str_repeat('f', 32);
        $grant['operationId'] = $operation;
        productionWrite($grantPath, $grant);
        $candidate = $stage(null, 'f')['setup']['candidateId'];
        $afterDispatch = productionReadProvision($directory);
        expect($stage(null, 'f')['setup']['candidateId'] === $candidate &&
            productionReadProvision($directory) === $afterDispatch, 'The original request is idempotent');
        expect($candidate === $grant['profile'] && $dispatch[$target['id']]['credential_digest'] === $grant['configDigest'] &&
            $dispatch[$target['id']]['operation_id'] === $operation, 'Dispatch binds the host-approved profile and operation');
    } else {
        $candidate = $stage($prepare)['setup']['candidateId'];
    }
    expect($prepares === $expectedPrepares && $vars[$old['id']] === $activeProfile && $vars[$target['id']] === null,
        'Staging preserves both profile variables');
    $pending = productionReadProvision($directory);
    expect(productionSetupEnvelope($pending, $api)['setup']['canActivate'], 'Exact connection attempt is shown on the normal setup projection');
    $activate = static fn (): array => productionProvisionActivate($target['full_name'], $candidate, $api, $origin,
        directory: $directory, operation: $operation, observeRuntime: $runtime, vault: $vault);
    if ($operatorProfile) {
        expectFailure('candidate_changed', fn () => productionProvisionActivate($target['full_name'], $candidate, $api,
            $origin, directory: $directory, operation: str_repeat('b', 32), observeRuntime: $runtime, vault: $vault));
        $connectionActor['id'] = 999;
        expectFailure('connection_check_not_found', $activate);
        $connectionActor['id'] = 777;
        $connectionAttempt = 2;
        expectFailure('connection_check_not_found', $activate);
        $connectionAttempt = 1;
        productionWrite($grantPath, array_replace($grant, ['configDigest' => str_repeat('d', 64)]));
        expectFailure('source_approval_required', $activate);
        productionWrite($grantPath, $grant);
        expect($switches === 0 && $vars[$target['id']] === null, 'Wrong proof, operation, or grant cannot activate');
    }
    $protected = false;
    expectFailure($publicTarget ? 'public_environment_policy_required' : 'source_selection_changed', $activate);
    $protected = true;
    expect($switches === 0, 'Branch policy failure prevents activation writes');

    $lostReply = true;
    expectFailure('github_unreachable', $activate);
    $journal = productionReadProvision($directory);
    expect($switches === 1 && $journal['activation']['repositoryId'] === $target['id'], 'Lost write journals the exact destination');
    expectFailure('activation_reconcile_required', fn () =>
        productionRequireActiveSourceApproval(releaseEvidenceSelectSource($journal, ''), $vault, $directory));
    expectFailure('activation_reconcile_required', fn () =>
        productionRequireActiveSourceApproval(RELEASE_CI_LEGACY_PUBLIC_SOURCE, $vault, $directory));
    $approvalPath = $vault . '/repository-approval-' . $target['id'] . '.json';
    $approval = productionRead($approvalPath);
    productionWrite($approvalPath, array_replace($approval, ['installationId' => '999']));
    expectFailure('source_approval_required', $activate);
    productionWrite($approvalPath, $approval);
    expect($activate()['setup']['status'] === 'active' && $switches === 1, 'Read-back finalizes without repeating the write');

    $active = productionReadProvision($directory);
    $source = releaseEvidenceSelectSource($active, '');
    productionRequireActiveSourceApproval($source, $vault, $directory);
    expectFailure('current_source_mismatch', fn () =>
        productionRequireActiveSourceApproval(RELEASE_CI_LEGACY_PUBLIC_SOURCE, $vault, $directory));
    expect($source['repositoryId'] === $target['id'] && $active['previousConnection']['repositoryId'] === (string) $old['id'],
        'Activation retains the previous repository proof');
    $verifyDeploy = static fn () => releaseCiRequireScopedDeployment($source, $sha, $api, '700', '2');
    releaseCiRequireScopedDeployment($source, $sha, $api);
    $verifyDeploy();
    $denied = true;
    expectFailure('github_permission_denied', $verifyDeploy);
    $denied = false;
    $runRepo = $old;
    $unverified = $publicTarget ? 'public_source_run_unverified' : 'source_workflow_unverified';
    expectFailure($unverified, $verifyDeploy);
    $runRepo = $target;
    $runAttempt = 3;
    expectFailure($unverified, $verifyDeploy);
    $runAttempt = 2;
    $jobsComplete = false;
    expectFailure($unverified, $verifyDeploy);
    $jobsComplete = true;
    $observedSha = str_repeat('4', 40);
    expectFailure('main_sha_changed', $verifyDeploy);
    $observedSha = $sha;

    $restoreSelection = fixtureReview($directory, $vault, $actor, $target, $old, $sha, 2);
    $revision = $active['previousConnection']['revision'];
    expect(productionSourceStatus($actor, $vault, $directory)['transition']['restoreRevision'] === $revision,
        'The reviewed source projection offers its retained revision');
    $restore = static fn (): array => productionProvisionStage($old['full_name'], str_repeat('c', 32),
        api: $api, verifyOrigin: $origin, directory: $directory, restoreRevision: $revision,
        sourceVerification: $restoreSelection, observeRuntime: $runtime, vault: $vault);
    productionWrite(productionProvisionRecord($directory), array_replace($active, ['previousRetainUntil' => time() - 1]));
    expectFailure('previous_profile_unavailable', $restore);
    productionWrite(productionProvisionRecord($directory), $active);
    $vars[$old['id']] = 'QUANGIT_PROD_DDDDDDDDDDDDDDDD_';
    expectFailure('activation_variable_changed', $restore);
    $vars[$old['id']] = $activeProfile;
    expect($restore()['setup']['candidateId'] === $activeProfile && $prepares === $expectedPrepares,
        'Restore selects retained credentials by identity');
    $activateRestore = static fn (?callable $commit = null): array =>
        productionProvisionActivate($old['full_name'], $activeProfile, $api, $origin, commit: $commit,
            directory: $directory, operation: str_repeat('c', 32), observeRuntime: $runtime, vault: $vault);
    $failFinalize = static fn () => throw new ProductionUpdateFailure('activate_candidate', 'setup_state_invalid');
    expectFailure('setup_state_invalid', fn () => $activateRestore($failFinalize));
    $restoreJournal = productionReadProvision($directory);
    expect($restoreJournal['activation']['previousHash'] === hash('sha256', $activeProfile) && $switches === 1,
        'An interrupted cross-repository restore journals the unchanged destination variable');
    $observedSha = str_repeat('7', 40);
    $projection = productionSetupEnvelope($restoreJournal, $api)['setup'];
    expect(!$projection['canActivate'] && $projection['activationReason'] === 'main_sha_changed',
        'An unchanged variable does not make a stale restore eligible for reconciliation');
    expectFailure('main_sha_changed', $activateRestore);
    expect(productionReadProvision($directory) === $restoreJournal && $switches === 1,
        'A stale retry neither changes the source journal nor writes a repository variable');
    $observedSha = $sha;
    $expiredRestore = array_replace($restoreJournal, ['previousRetainUntil' => time() - 1]);
    productionWrite(productionProvisionRecord($directory), $expiredRestore);
    $projection = productionSetupEnvelope($expiredRestore, $api)['setup'];
    expect(!$projection['canActivate'] && $projection['activationReason'] === 'previous_profile_unavailable',
        'An interrupted restore cannot extend the lifetime of unchanged retained credentials');
    expectFailure('previous_profile_unavailable', $activateRestore);
    productionWrite(productionProvisionRecord($directory), $restoreJournal);
    $restored = $activateRestore();
    expect($restored['setup']['status'] === 'active' && $restored['setup']['activeRepository'] === $old['full_name'] &&
        $switches === 1, 'Restore reuses the exact retained profile without rewriting either repository variable');
    $active = productionReadProvision($directory);
    expect($active['activeConnection']['repositoryId'] === (string) $old['id'] &&
        $active['previousConnection']['repositoryId'] === (string) $target['id'], 'Restore retains the outgoing source independently');
    $status = productionSourceStatus($actor, $vault, $directory);
    $current = $status['current'];
    expect($current['status'] === 'stale' && $current['repository'] === $old['full_name'] &&
        !array_key_exists('mainSha', $current) && !array_key_exists('checkedAt', $current), 'After restore, the old source catalog is not presented as current');
    expect(($current['connectionSha'] ?? null) === $sha && ($current['runId'] ?? null) === $old['id'] + 100 &&
        ($current['attempt'] ?? null) === $connectionAttempt, 'Admin shows the completed restore connection receipt');
    expect($status['previous']['repository'] === $target['full_name'] &&
        $status['previous']['runId'] === $target['id'] + 100, 'Admin keeps the outgoing source and run distinct');
    productionRequireActiveSourceApproval(releaseEvidenceSelectSource($active, ''), $vault, $directory);
    expectFailure('current_source_mismatch', fn () => productionRequireActiveSourceApproval($source, $vault, $directory));
    if ($operatorProfile) unlink($grantPath);
}

function fixtureHistoricalRollback(bool $public): void
{
    $sha = str_repeat('a', 40);
    $repo = fixtureRepository(778899, 'rollback-source', $public);
    $source = releaseEvidenceRepositoryMetadata($repo);
    $ci = ['repository' => $repo, 'head_sha' => $sha, 'head_branch' => 'main',
        'event' => 'workflow_dispatch', 'id' => 700, 'status' => 'completed', 'conclusion' => 'success'];
    $deploy = $ci + ['path' => '.github/workflows/deploy.yml', 'run_attempt' => 2, 'head_repository' => $repo];
    $job = ['run_id' => 700, 'run_attempt' => 2, 'status' => 'completed', 'conclusion' => 'success'];
    $jobs = [
        $job + ['name' => 'Verify main CI, VPS3 and production release scope',
            'steps' => [['name' => 'Verify exact commit and tested PR evidence', 'conclusion' => 'success']]],
        $job + ['name' => $public ? 'Deploy to production (isolated)' : 'Deploy to production',
            'steps' => [['name' => 'Deploy verified commit', 'conclusion' => 'success']]],
    ];
    $status = 'success';
    $attempt = 2;
    $read = static function (string $step, string $path) use ($repo, $ci, $deploy, $jobs, &$status, &$attempt): array {
        return match ($step) {
            'verify_repository' => $repo,
            'read_ci' => ['workflow_runs' => [array_replace($ci, ['conclusion' => $status, 'status' =>
                $status === 'pending' ? 'in_progress' : 'completed'])]],
            'read_recovery_runs' => ['workflow_runs' => [$deploy]],
            'verify_recovery_run' => array_replace($deploy, ['run_attempt' => $attempt]),
            'verify_recovery_jobs' => ['jobs' => $jobs, 'total_count' => count($jobs)],
            default => throw new RuntimeException('Unexpected request ' . $step),
        };
    };
    releaseRollbackEvidence($sha, $source, $read);
    releaseRollbackEvidence($sha, $source, $read, backupRecovery: true);
    $status = 'failure';
    expectFailure('ci_not_passed', fn () => releaseRollbackEvidence($sha, $source, $read));
    $status = 'pending';
    expectFailure('rollback_ci_pending', fn () => releaseRollbackEvidence($sha, $source, $read));
    $status = 'success';
    $attempt = 1;
    expectFailure('rollback_deploy_evidence_missing', fn () => releaseRollbackEvidence($sha, $source, $read));
    expectFailure('rollback_deploy_evidence_missing',
        fn () => releaseRollbackEvidence($sha, $source, $read, backupRecovery: true));
}

$assertions = 0;
$root = sys_get_temp_dir() . '/production-scoped-release-' . bin2hex(random_bytes(10));
mkdir($root, 0700);
try {
    $vault = $root . '/vault';
    $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
    if ($key === false || !openssl_pkey_export($key, $pem)) throw new RuntimeException('Cannot create fixture key');
    productionWrite($vault . '/' . PRODUCTION_APP_RECORD, ['version' => 1, 'revision' => 1, 'active' =>
        ['appId' => '123', 'installationId' => '456', 'privateKeyPem' => $pem]]);
    fixtureScope(true, $root . '/public', $vault);
    fixtureScope(false, $root . '/private', $vault);
    fixtureScope(true, $root . '/operator-public', $vault, true);
    fixtureScope(false, $root . '/operator-private', $vault, true);
    fixtureHistoricalRollback(true);
    fixtureHistoricalRollback(false);
    echo json_encode(['assertions' => $assertions], JSON_THROW_ON_ERROR) . PHP_EOL;
} finally {
    $entries = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($entries as $entry) {
        if ($entry->isDir() && !$entry->isLink()) rmdir($entry->getPathname());
        else unlink($entry->getPathname());
    }
    rmdir($root);
}
