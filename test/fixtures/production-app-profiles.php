<?php
declare(strict_types=1);
require __DIR__ . '/../../scripts/production-app.php';
require __DIR__ . '/../../scripts/production-profiles.php';

$assertions = 0;
function check(bool $condition): void {
    global $assertions;
    $assertions++;
    if (!$condition) throw new RuntimeException('fixture_assertion_' . $assertions);
}
function fails(string $reason, callable $call): void {
    try { $call(); throw new LogicException('expected_' . $reason); }
    catch (ProductionUpdateFailure $error) { check($error->reason === $reason); }
}
function removeTree(string $directory): void {
    foreach (scandir($directory) as $name) {
        if ($name === '.' || $name === '..') continue;
        $path = $directory . '/' . $name;
        if (is_dir($path) && !is_link($path)) removeTree($path); else unlink($path);
    }
    rmdir($directory);
}

$root = sys_get_temp_dir() . '/production-app-' . bin2hex(random_bytes(8));
mkdir($root, 0700);
$vault = $root . '/vault';
$directory = $root . '/state';
mkdir($directory, 0700);
$key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
openssl_pkey_export($key, $pem);
$owner = str_repeat('a', 24);
$input = ['appId' => '123', 'installationId' => '456', 'privateKeyPem' => $pem,
    'revision' => 0, 'operationId' => str_repeat('1', 32), 'owner' => $owner];
$repo = ['id' => PRODUCTION_REPOSITORY_ID, 'full_name' => 'sample-team/widget', 'private' => false,
    'visibility' => 'public', 'default_branch' => 'main', 'fork' => false, 'archived' => false,
    'owner' => ['id' => 540987, 'login' => 'sample-team', 'type' => 'User']];
$inspect = static fn (array $value): array => ['botId' => 1234, 'botLogin' => 'fixture-app[bot]', 'repository' => 'sample-team/widget',
    'repositoryId' => PRODUCTION_REPOSITORY_ID, 'permissions' => ['contents' => 'write'], 'verifiedAt' => time()];
$permissions = array_fill_keys(['contents', 'pull_requests', 'actions', 'actions_variables', 'administration', 'environments', 'secrets'], 'write');
$request = static function (string $step, string $token, string $method, string $path, ?array $body = null) use ($repo, &$permissions): array {
    if ($path === '/app') return ['id' => 123, 'slug' => 'fixture-app'];
    if ($path === '/app/installations/456') return ['id' => 456, 'app_id' => 123, 'permissions' => $permissions, 'account' => ['id' => $repo['owner']['id']]];
    if ($path === '/app/installations/456/access_tokens') {
        check($method === 'POST' && $body['repository_ids'] === [PRODUCTION_REPOSITORY_ID] && $body['permissions'] === ['contents' => 'read']);
        return ['token' => 'fixture_opaque_token'];
    }
    if ($path === '/repositories/' . PRODUCTION_REPOSITORY_ID) return $repo;
    if ($path === '/users/fixture-app%5Bbot%5D') return ['id' => 1234, 'login' => 'fixture-app[bot]', 'type' => 'Bot'];
    throw new LogicException('unexpected_request');
};
try {
    check(!productionAppStatus($vault)['configured']);
    $saved = productionAppOperation('save', $input, $inspect, $vault, $directory);
    check($saved['revision'] === 1 && !$saved['configured'] && $saved['draft']['appId'] === '123');
    check(!str_contains(json_encode($saved), 'PRIVATE KEY') && !isset($saved['draft']['privateKeyPem']));
    $public = $repo + ['disabled' => false];
    $publicDestination = in_array('--public-destination', $argv, true);
    $destinationVisibility = $publicDestination ? 'public' : 'private';
    $destinationRepo = array_replace($public, ['id' => 987654321, 'full_name' => 'sample-team/other-release',
        'visibility' => $destinationVisibility, 'private' => !$publicDestination]);
    $catalogRows = [$public, $destinationRepo];
    $seenScopes = [];
    $catalogHead = str_repeat('a', 40);
    $protectedMain = true;
    $scoped = null;
    $catalog = static function (string $step, string $token, string $method, string $path, ?array $body = null)
        use ($public, $destinationRepo, &$catalogRows, &$seenScopes, &$scoped, &$catalogHead, &$protectedMain, $request): array {
        if ($path === '/app/installations/456') return $request($step, $token, $method, $path) +
            ['account' => ['id' => 540987]];
        if (str_ends_with($path, '/access_tokens')) {
            check($method === 'POST');
            $seenScopes[] = $body;
            $scoped = $body['repository_ids'][0] ?? null;
            return ['token' => 'fixture_catalog_token'];
        }
        if (str_starts_with($path, '/installation/repositories?')) {
            check($token === 'fixture_catalog_token' && $method === 'GET');
            if ($scoped) {
                $rows = array_values(array_filter($catalogRows, static fn (array $row): bool => $row['id'] === $scoped));
                return ['total_count' => count($rows), 'repositories' => $rows];
            }
            return ['total_count' => 21, 'repositories' => $catalogRows];
        }
        if ($path === '/repositories/' . $public['id']) return $public;
        if ($path === '/repositories/' . $destinationRepo['id']) return $destinationRepo;
        if (str_ends_with($path, '/branches/main')) {
            return ['name' => 'main', 'protected' => $protectedMain, 'commit' => ['sha' => $catalogHead]];
        }
        if (str_ends_with($path, '/actions/workflows/deploy.yml'))
            return ['state' => 'active', 'path' => '.github/workflows/deploy.yml'];
        if (str_ends_with($path, '/actions/workflows/production-connection-check.yml'))
            throw new ProductionUpdateFailure($step, 'github_not_found', 404);
        if (str_ends_with($path, '/environments/ismd5-production-public')) {
            return ['name' => PRODUCTION_PUBLIC_ENVIRONMENT,
                'deployment_branch_policy' => ['protected_branches' => false, 'custom_branch_policies' => true]];
        }
        if (str_ends_with($path, '/deployment-branch-policies?per_page=2'))
            return ['total_count' => 1, 'branch_policies' => [['name' => 'main', 'type' => 'branch']]];
        return $request($step, $token, $method, $path);
    };
    $list = productionAppRepositoryCatalog('draft', $owner, 1, request: $catalog, vault: $vault);
    check($list['source'] === 'draft' && $list['hasNext'] && $list['page'] === 1 && $list['installationId'] === '456');
    check(array_column($list['repositories'], 'visibility') === ['public', $destinationVisibility]);
    check($seenScopes === [['permissions' => ['metadata' => 'read']]]);
    $result = productionAppRepositoryCatalog('draft', $owner, 1, $destinationRepo['id'], $catalog, $vault);
    check($result['repository']['repositoryId'] === (string) $destinationRepo['id']);
    check($result['releasePolicyReason'] === 'repository_id_mismatch');
    check($result['sourceApproval'] === ['status' => 'missing']);
    $publicChecks = $publicDestination ? ['publicEnvironment' => true] : [];
    check($result['mainSha'] === str_repeat('a', 40) && $result['checks'] ===
        ['protectedMain' => true, 'deployWorkflow' => true, 'connectionWorkflow' => false] + $publicChecks);
    check($seenScopes[1] === ['permissions' => ['metadata' => 'read'], 'repository_ids' => [$destinationRepo['id']]]);
    $environmentPermission = $publicDestination ? ['environments' => 'read'] : [];
    check($seenScopes[2] === ['repository_ids' => [$destinationRepo['id']],
        'permissions' => ['contents' => 'read', 'actions' => 'read'] + $environmentPermission]);
    check(!str_contains(json_encode($result), 'fixture_catalog_token'));
    $result = productionAppRepositoryCatalog('draft', $owner, 1, $public['id'], $catalog, $vault);
    check($result['repository']['visibility'] === 'public' && $result['checks']['publicEnvironment'] === true);
    check($seenScopes[4]['permissions'] === ['contents' => 'read', 'actions' => 'read', 'environments' => 'read']);
    check(!isset($result['releasePolicyReason']));
    $catalogRows[1]['full_name'] = 'sample-team/renamed-release';
    fails('source_selection_changed', fn () => productionAppRepositoryCatalog('draft', $owner, 1, $destinationRepo['id'], $catalog, $vault));
    $catalogRows[1] = $destinationRepo;
    fails('github_app_draft_missing', fn () => productionAppRepositoryCatalog('draft', str_repeat('b', 24), 1, request: $catalog, vault: $vault));
    fails('repository_id_mismatch', fn () => productionAppRepositoryCatalog('draft', $owner, 1, 55, $catalog, $vault));
    fails('invalid_repository', fn () => productionAppRepositoryCatalog('draft', $owner, 2, $destinationRepo['id'], $catalog, $vault));
    $appSource = static fn (int $id): array =>
        productionAppRepositoryCatalog('draft', $owner, 1, $id, $catalog, $vault);
    $saveSource = ['action' => 'save', 'source' => 'draft', 'repositoryId' => $destinationRepo['id'],
        'selection' => $appSource($destinationRepo['id'])['selection'], 'operationId' => str_repeat('7', 32), 'revision' => 0];
    check(productionSourceStatus($owner, $vault, $directory) === ['revision' => 0, 'draft' => null, 'current' => ['status' => 'missing']]);
    $source = productionSourceDraft($owner, $saveSource, $catalog, $vault, $directory);
    check($source['revision'] === 1 && !$source['draft']['stale'] &&
        $source['draft']['repository']['visibility'] === $destinationVisibility);
    check($source['draft']['appId'] === '123' && $source['draft']['installationId'] === '456');
    check($source['draft']['checks']['connectionWorkflow'] === false && $source['draft']['mainSha'] === str_repeat('a', 40));
    $file = $directory . '/repository-source-' . $owner . '.json';
    check(!is_file(productionProvisionRecord($directory)) && (fileperms($file) & 0077) === 0);
    check(!str_contains(file_get_contents($file), 'PRIVATE KEY') && !str_contains(file_get_contents($file), 'fixture_catalog_token'));
    $scopesBeforeRetry = count($seenScopes);
    check(productionSourceDraft($owner, $saveSource, $catalog, $vault, $directory) === $source);
    check(count($seenScopes) === $scopesBeforeRetry);
    check(productionSourceStatus(str_repeat('b', 24), $vault, $directory) === ['revision' => 0, 'draft' => null, 'current' => ['status' => 'missing']]);
    fails('source_draft_changed', fn () =>
        productionSourceDraft($owner, array_replace($saveSource, ['operationId' => str_repeat('a', 32)]), $catalog, $vault, $directory));
    fails('source_draft_changed', fn () =>
        productionSourceDraft($owner, array_replace($saveSource, ['repositoryId' => $public['id']]), $catalog, $vault, $directory));
    $publicSource = array_replace($saveSource, ['revision' => 1, 'operationId' => str_repeat('8', 32),
        'repositoryId' => $public['id'], 'selection' => $appSource($public['id'])['selection']]);
    fails('source_selection_changed', fn () => productionSourceDraft($owner,
        array_replace($publicSource, ['selection' => str_repeat('f', 64)]), $catalog, $vault, $directory));
    $catalogHead = str_repeat('b', 40);
    fails('source_selection_changed', fn () => productionSourceDraft($owner, $publicSource, $catalog, $vault, $directory));
    check(productionSourceStatus($owner, $vault, $directory)['revision'] === 1);
    $catalogHead = str_repeat('a', 40);
    $source = productionSourceDraft($owner, $publicSource, $catalog, $vault, $directory);
    check($source['revision'] === 2 && $source['draft']['repository']['visibility'] === 'public' &&
        $source['draft']['checks']['publicEnvironment'] === true);
    $discard = ['action' => 'discard', 'revision' => 2, 'operationId' => str_repeat('9', 32)];
    check(productionSourceDraft($owner, $discard, $catalog, $vault, $directory) === ['revision' => 3, 'draft' => null, 'current' => ['status' => 'missing']]);
    check(productionSourceDraft($owner, $discard, $catalog, $vault, $directory) === ['revision' => 3, 'draft' => null, 'current' => ['status' => 'missing']]);
    $resave = array_replace($publicSource, ['revision' => 3, 'operationId' => str_repeat('d', 32)]);
    check(productionSourceDraft($owner, $resave, $catalog, $vault, $directory)['revision'] === 4);
    $catalogRows = [array_replace($public, ['owner' => ['id' => 1234, 'login' => 'sample-team', 'type' => 'User']])];
    fails('github_invalid_response', fn () => productionAppRepositoryCatalog('draft', $owner, 1, request: $catalog, vault: $vault));
    check(!productionAppStatus($vault)['configured']);
    check((fileperms($vault) & 0077) === 0 && (fileperms($vault . '/' . PRODUCTION_APP_RECORD) & 0077) === 0);
    check(productionAppOperation('save', $input, $inspect, $vault, $directory) === $saved);
    fails('github_app_revision_changed', fn () => productionAppOperation('save', array_replace($input, ['appId' => '999']), $inspect, $vault, $directory));
    $next = ['revision' => 1, 'operationId' => str_repeat('2', 32), 'owner' => $owner];
    fails('github_app_revision_changed', fn () => productionAppOperation('test', array_replace($next, ['revision' => 0]), $inspect, $vault, $directory));
    fails('github_app_draft_missing', fn () => productionAppOperation('test', array_replace($next, ['owner' => str_repeat('b', 24)]), $inspect, $vault, $directory));
    $tested = productionAppOperation('test', $next, $inspect, $vault, $directory);
    check($tested['revision'] === 2 && isset($tested['draft']['verifiedAt']));
    check(productionSourceStatus($owner, $vault, $directory)['draft']['stale'] === true);
    $apply = ['revision' => 2, 'operationId' => str_repeat('3', 32), 'owner' => $owner];
    $changed = static fn(array $value): array => array_replace($inspect($value), ['repositoryId'=>123456]);
    fails('current_source_mismatch', fn () => productionAppOperation('apply', $apply, $changed, $vault, $directory));
    fails('operation_in_progress', fn () => productionAppOperation('apply', $apply, $inspect, $vault, $directory, static fn () => true));
    check(!productionAppStatus($vault)['configured']);
    mkdir($root . '/code-editor', 0700);
    $held = productionLock('worker', $root . '/code-editor');
    fails('operation_in_progress', fn () => productionAppOperation('apply', $apply, $inspect, $vault, $directory, static fn () => false, static fn () => null));
    fclose($held);
    productionWrite($root . '/code-editor/unknown.json', ['status' => 'unknown']);
    fails('operation_in_progress', fn () => productionAppOperation('apply', $apply, $inspect, $vault, $directory, static fn () => false, static fn () => null));
    unlink($root . '/code-editor/unknown.json');
    productionWrite($root . '/current.json', ['status' => 'running']);
    fails('operation_in_progress', fn () => productionAppOperation('apply', $apply, $inspect, $vault, $directory, static fn () => false, static fn () => null));
    unlink($root . '/current.json');
    $publishAttempts = 0;
    $publish = static function (array $candidate, int $revision) use (&$publishAttempts): void {
        check($candidate['botId'] === 1234 && $revision === 3);
        if (++$publishAttempts === 1) throw new ProductionUpdateFailure('apply_github_app', 'github_server_error', 503);
    };
    fails('github_server_error', fn () => productionAppOperation('apply', $apply, $inspect, $vault, $directory, static fn () => false, $publish));
    check(productionAppStatus($vault)['revision'] === 2 && productionAppStatus($vault)['pending']['operationId'] === $apply['operationId']);
    fails('activation_reconcile_required', fn () => productionAppCredentials($vault));
    fails('activation_reconcile_required', fn () => productionAppOperation('apply', array_replace($apply, ['operationId' => str_repeat('f', 32)]), $inspect, $vault, $directory));
    $active = productionAppOperation('apply', $apply, $inspect, $vault, $directory, static fn () => false, $publish);
    check($publishAttempts === 2 && $active['pending'] === null);
    check($active['configured'] && $active['hasKey'] && $active['revision'] === 3 && $active['draft'] === null);
    check(productionAppCredentials($vault)['privateKeyPem'] === trim($pem) . "\n");
    $saveAgain = array_replace($input, ['revision' => 3, 'operationId' => str_repeat('4', 32), 'privateKeyPem' => '']);
    $saved = productionAppOperation('save', $saveAgain, $inspect, $vault, $directory);
    check($saved['draft']['keyFingerprint'] === $active['active']['keyFingerprint']);
    $apply['revision'] = 4; $apply['operationId'] = str_repeat('5', 32);
    $active = productionAppOperation('apply', $apply, $inspect, $vault, $directory, static fn () => false, static fn () => null);
    check($active['canRestore']);
    $apply['revision'] = 5; $apply['operationId'] = str_repeat('6', 32);
    check(productionAppOperation('restore', $apply, $inspect, $vault, $directory, static fn () => false, static fn () => null)['revision'] === 6);
    fails('github_app_key_invalid', fn () => productionAppValidate(array_replace($input, ['privateKeyPem' => 'invalid'])));
    $inspected = productionAppInspect($input, $request);
    check($inspected['botLogin'] === 'fixture-app[bot]' && $inspected['repositoryId'] === PRODUCTION_REPOSITORY_ID);
    $variable = null; $writes = 0;
    $variableApi = static function (string $step, string $token, string $method, string $path, ?array $body = null) use (&$variable, &$writes): array {
        if (str_ends_with($path, '/access_tokens')) {
            check($body['repository_ids'] === [PRODUCTION_REPOSITORY_ID] && $body['permissions'] === ['actions_variables' => 'write']);
            return ['token' => 'fixture_opaque_token'];
        }
        check(str_starts_with($path, '/repos/sample-team/widget/actions/variables'));
        if ($method === 'GET') {
            if ($variable === null) throw new ProductionUpdateFailure($step, 'github_not_found', 404);
            return ['value' => $variable];
        }
        check($method === ($variable === null ? 'POST' : 'PATCH') && $body['name'] === 'ISMD5_EDITOR_APP_IDENTITY');
        $writes++; $variable = $body['value']; return [];
    };
    productionAppPublishIdentity(productionAppValidate($input) + $inspected, 3, $variableApi);
    check(json_decode($variable, true)['botId'] === 1234 && !str_contains($variable, 'PRIVATE KEY'));
    productionAppPublishIdentity(productionAppValidate($input) + $inspected, 4, $variableApi);
    check($writes === 2 && json_decode($variable, true)['revision'] === 4);
    $permissions['contents'] = 'read';
    fails('github_app_permissions_missing', fn () => productionAppInspect($input, $request));
    $unsafe = $root . '/unsafe'; symlink($vault, $unsafe);
    fails('vault_unprotected', fn () => productionAppInitialize($unsafe));

    $activeProfile = 'ISMD5_PROD_PUBLIC_AAAAAAAAAAAAAAAA_';
    fails('current_source_missing', fn () =>
        productionVerifyCurrentSource($owner, str_repeat('7', 32), $catalog, $vault, $directory));
    $catalogRows = [$public];
    $journal = ['status' => 'active', 'activeProfile' => $activeProfile, 'activeRepositoryId' => PRODUCTION_REPOSITORY_ID,
        'activeRepository' => $public['full_name'], 'sha' => str_repeat('c', 40), 'runId' => 12345, 'attempt' => 2, 'revision' => 8];
    productionWrite(productionProvisionRecord($directory), $journal);
    check(productionSourceStatus($owner, $vault, $directory)['current']['status'] === 'unverified');
    $observedPrefix = $activeProfile;
    $currentMetadata = $public;
    $currentApi = static function (string $step, string $token, string $method, string $path, ?array $body = null)
        use ($catalog, &$observedPrefix, &$seenScopes, &$currentMetadata): array {
        if ($path === '/repositories/' . PRODUCTION_REPOSITORY_ID) return $currentMetadata;
        if ($path === '/repos/sample-team/widget/actions/workflows/production-connection-check.yml')
            return ['state' => 'active', 'path' => '.github/workflows/production-connection-check.yml'];
        if (str_ends_with($path, '/actions/variables/' . PRODUCTION_PROFILE_VARIABLE)) {
            $scope = end($seenScopes);
            check($method === 'GET' && $scope['repository_ids'] === [PRODUCTION_REPOSITORY_ID] &&
                in_array($scope['permissions'], [['actions_variables' => 'read'], ['actions' => 'read', 'actions_variables' => 'read']], true));
            return ['value' => $observedPrefix];
        }
        return $catalog($step, $token, $method, $path, $body);
    };
    $currentOperation = str_repeat('8', 32);
    $current = productionVerifyCurrentSource($owner, $currentOperation, $currentApi, $vault, $directory)['current'];
    check($current['status'] === 'verified' && $current['mainSha'] === $catalogHead && $current['connectionSha'] === $journal['sha']);
    check($current['runId'] === 12345 && $current['attempt'] === 2);
    $stored = productionReadCurrentSource($directory);
    check($stored['anchor']['profile'] === $activeProfile && $stored['app']['installationId'] === '456');
    check(!str_contains(json_encode($stored), 'PRIVATE KEY') && !str_contains(json_encode($stored), 'fixture_catalog_token'));
    check(productionReadProvision($directory) === $journal);
    check(productionVerifyCurrentSource($owner, $currentOperation,
        static fn () => throw new LogicException('unexpected API call'), $vault, $directory)['current'] === $current);
    check(productionSourcePreviousStatus($directory) === null);
    $olderProfile = ($publicDestination ? PRODUCTION_PUBLIC_PROFILE_PREFIX : 'ISMD5_PROD_') . 'BBBBBBBBBBBBBBBB_';
    $older = array_replace($stored['anchor'], ['repository' => $destinationRepo['full_name'], 'repositoryId' => (string) $destinationRepo['id'],
        'profile' => $olderProfile, 'revision' => 7, 'runId' => 321, 'attempt' => 1]);
    $staged = array_replace($journal, ['status' => 'checking', 'revision' => 9, 'sha' => str_repeat('f', 40),
        'runId' => 999, 'activeConnection' => $stored['anchor'], 'previousProfile' => $olderProfile,
        'previousConnection' => $older, 'previousRetainUntil' => time() + 3600]);
    productionWrite(productionProvisionRecord($directory), $staged);
    $sources = productionSourceStatus($owner, $vault, $directory);
    check($sources['current'] === $current && $sources['previous']['status'] === 'recorded');
    check($sources['previous']['repositoryId'] === (string) $destinationRepo['id'] &&
        $sources['previous']['repository'] === $destinationRepo['full_name'] && $sources['previous']['runId'] === 321 &&
        !isset($sources['previous']['profile']));
    productionWrite(productionProvisionRecord($directory), array_replace($staged, ['activation' => ['previousHash' => null]]));
    $sources = productionSourceStatus($owner, $vault, $directory);
    check($sources['current']['status'] === 'missing' && $sources['previous']['status'] === 'pending');
    productionWrite(productionProvisionRecord($directory), array_replace($staged, ['previousRetainUntil' => time() - 1]));
    check(productionSourcePreviousStatus($directory)['status'] === 'expired');
    productionWrite(productionProvisionRecord($directory), array_replace($staged, ['previousConnection' => null]));
    check(productionSourcePreviousStatus($directory)['status'] === 'unverified');
    productionWrite(productionProvisionRecord($directory), array_replace($staged, ['previousProfile' => $activeProfile]));
    check(productionSourcePreviousStatus($directory)['status'] === 'unverified' &&
        !isset(productionSourcePreviousStatus($directory)['connectionSha']));
    productionWrite(productionProvisionRecord($directory), $journal);
    $observedPrefix = 'ISMD5_PROD_PUBLIC_DDDDDDDDDDDDDDDD_';
    fails('current_source_mismatch', fn () => productionVerifyCurrentSource($owner, str_repeat('9', 32), $currentApi, $vault, $directory));
    check(productionSourceStatus($owner, $vault, $directory)['current']['status'] === 'stale');
    check(productionReadProvision($directory) === $journal);
    $observedPrefix = $activeProfile;
    check(productionVerifyCurrentSource($owner, str_repeat('a', 32), $currentApi, $vault, $directory)['current']['status'] === 'verified');
    productionWrite(productionProvisionRecord($directory), array_replace($journal, ['revision' => 9]));
    check(productionSourceStatus($owner, $vault, $directory)['current']['status'] === 'stale');
    check(productionSourceStatus($owner, $vault, $directory)['draft']['stale'] === true);
    $currentMetadata = array_replace($public, ['private' => true, 'visibility' => 'private']);
    $catalogRows = [$currentMetadata];
    $observedPrefix = 'ISMD5_PROD_AAAAAAAAAAAAAAAA_';
    $privateJournal = array_replace($journal, ['activeProfile' => $observedPrefix, 'revision' => 10]);
    productionWrite(productionProvisionRecord($directory), $privateJournal);
    $privateSource = productionVerifyCurrentSource($owner, str_repeat('b', 32), $currentApi, $vault, $directory)['current'];
    check($privateSource['status'] === 'verified' && $privateSource['visibility'] === 'private');
    $race = static function (string $step, string $token, string $method, string $path, ?array $body = null)
        use ($currentApi, $privateJournal, $directory): array {
        if (str_ends_with($path, '/actions/variables/' . PRODUCTION_PROFILE_VARIABLE))
            productionWrite(productionProvisionRecord($directory), array_replace($privateJournal, ['revision' => 11]));
        return $currentApi($step, $token, $method, $path, $body);
    };
    fails('source_selection_changed', fn () =>
        productionVerifyCurrentSource($owner, str_repeat('c', 32), $race, $vault, $directory));
    check(productionSourceStatus($owner, $vault, $directory)['current']['status'] === 'stale');
    $runtime = static fn (): array => ['state' => 'VERIFIED', 'deployedSha' => str_repeat('d', 40)];
    fails('current_source_requires_verification', fn () =>
        productionPrepareSourceTransition($owner, 4, str_repeat('1', 32), $runtime, $currentApi, $vault, $directory));
    productionVerifyCurrentSource($owner, str_repeat('d', 32), $currentApi, $vault, $directory);
    $catalogRows = [$currentMetadata, $destinationRepo];
    $comparison = 'ahead';
    $compareCalls = 0;
    $lateMain = str_repeat('a', 40);
    $transitionApi = static function (string $step, string $token, string $method, string $path, ?array $body = null)
        use ($currentApi, $destinationRepo, &$seenScopes, &$comparison, &$compareCalls, &$lateMain): array {
        if (str_ends_with($path, '/git/ref/heads/main')) return ['ref' => 'refs/heads/main', 'object' => ['sha' => $lateMain]];
        if ($path === '/repos/sample-team/other-release/actions/workflows/production-connection-check.yml')
            return ['path' => '.github/workflows/production-connection-check.yml', 'state' => 'active'];
        if ($step === 'read_candidate_history') {
            check($path === '/repos/sample-team/other-release/compare/' . str_repeat('d', 40) . '...' . str_repeat('a', 40) . '?per_page=1');
            check($method === 'GET' && end($seenScopes) ===
                ['repository_ids' => [$destinationRepo['id']], 'permissions' => ['contents' => 'read']]);
            $compareCalls++;
            if ($comparison === 'unknown') throw new ProductionUpdateFailure($step, 'github_not_found', 404);
            $mergeBase = ['ahead' => 'd', 'behind' => 'a', 'diverged' => 'f'][$comparison];
            return ['status' => $comparison, 'base_commit' => ['sha' => str_repeat('d', 40)],
                'merge_base_commit' => ['sha' => str_repeat($mergeBase, 40)]];
        }
        return $currentApi($step, $token, $method, $path, $body);
    };
    $selection = productionAppRepositoryCatalog('active', $owner, 1, $destinationRepo['id'], $transitionApi, $vault)['selection'];
    $transitionDraft = ['action' => 'save', 'source' => 'active', 'repositoryId' => $destinationRepo['id'],
        'selection' => $selection, 'operationId' => str_repeat('e', 32), 'revision' => 4];
    $prepared = productionSourceDraft($owner, $transitionDraft, $transitionApi, $vault, $directory);
    check($prepared['revision'] === 5 && !$prepared['draft']['stale'] && $prepared['current']['status'] === 'verified');
    $beforeTransition = productionReadProvision($directory);
    $prepare = static fn (string $nonce, ?callable $observer = null): array =>
        productionPrepareSourceTransition($owner, 5, str_repeat($nonce, 32), $observer ?? $runtime, $transitionApi, $vault, $directory);
    fails('source_transition_requires_check', fn () =>
        productionCheckSourceDestination($owner, 5, str_repeat('d', 32), $runtime, $transitionApi,
            static fn () => throw new LogicException('unexpected origin probe'), $vault, $directory));
    $receipt = $prepare('1')['transition'];
    check($receipt['history'] === 'ancestor' && $receipt['githubChecksPassed'] && !$receipt['stale']);
    check($receipt['runtimeSha'] === str_repeat('d', 40) && $receipt['targetSha'] === str_repeat('a', 40));
    check(productionReadProvision($directory) === $beforeTransition);
    check($prepare('1', static fn () => throw new LogicException('unexpected runtime probe'))['transition'] === $receipt);
    check($compareCalls === 1);
    $busyRepository = null;
    $busyQueries = [];
    $deployKeys = [];
    $runnerRepositoryId = (string) PRODUCTION_REPOSITORY_ID;
    $runnerScopeReads = 0;
    $destinationApi = static function (string $step, string $token, string $method, string $path, ?array $body = null)
        use ($transitionApi, $destinationRepo, &$seenScopes, &$busyRepository, &$busyQueries, &$deployKeys,
            &$runnerRepositoryId, &$runnerScopeReads): array {
        if ($path === '/repos/' . $destinationRepo['full_name'] . '/actions/variables/ISMD5_PRODUCTION_REPOSITORY_ID') {
            check($method === 'GET' && end($seenScopes) === ['repository_ids' => [$destinationRepo['id']],
                'permissions' => ['actions_variables' => 'read']]);
            $runnerScopeReads++;
            return ['value' => $runnerRepositoryId];
        }
        if ($path === '/repos/sample-team/other-release/keys?per_page=100') {
            check($method === 'GET' && end($seenScopes) === ['repository_ids' => [987654321],
                'permissions' => ['administration' => 'read']]);
            return $deployKeys;
        }
        if (str_contains($path, '/runs?branch=main&event=workflow_dispatch&per_page=30&status=')) {
            check($method === 'GET');
            $isActive = str_starts_with($path, '/repos/sample-team/widget/');
            $expectedScope = $isActive
                ? ['repository_ids' => [PRODUCTION_REPOSITORY_ID], 'permissions' => ['actions' => 'read', 'actions_variables' => 'read']]
                : ['repository_ids' => [987654321], 'permissions' => ['actions' => 'read', 'contents' => 'read']];
            check(end($seenScopes) === $expectedScope);
            $source = $isActive ? 'active' : 'target';
            $busyQueries[$source] = ($busyQueries[$source] ?? 0) + 1;
            return ['workflow_runs' => $busyRepository === $source && str_ends_with($path, '&status=queued') ? [['status' => 'queued']] : []];
        }
        return $transitionApi($step, $token, $method, $path, $body);
    };
    $probesMade = 0;
    $origin = static function (string $sha, string $name) use (&$probesMade): void {
        check($sha === str_repeat('a', 40) && $name === 'sample-team/other-release');
        $probesMade++;
    };
    $destination = static fn (string $nonce, ?callable $probe = null, ?callable $observer = null, ?callable $runGit = null): array =>
        productionCheckSourceDestination($owner, 5, str_repeat($nonce, 32), $observer ?? $runtime,
            $destinationApi, $probe ?? $origin, $vault, $directory, $runGit);
    foreach (['active', 'target'] as $repository) {
        $busyRepository = $repository;
        fails('operation_in_progress', fn () => $destination('d'));
        check($probesMade === 0);
    }
    $busyRepository = null;
    check(!isset(productionSourceStatus($owner, $vault, $directory)['transition']['connectionCheckedAt']));
    $lateMain = str_repeat('b', 40);
    fails('main_sha_changed', fn () => $destination('d'));
    $lateMain = str_repeat('a', 40);
    $runtimeObservations = 0;
    $destinationRace = static function () use (&$runtimeObservations): array {
        return ['state' => 'VERIFIED', 'deployedSha' => str_repeat(++$runtimeObservations === 1 ? 'd' : 'e', 40)];
    };
    fails('source_selection_changed', fn () => $destination('d', observer: $destinationRace));
    $connected = $destination('d')['transition'];
    check(is_int($connected['connectionCheckedAt']) && !$connected['stale'] && $probesMade === 0);
    check($connected['gitSshRequired'] && !isset($connected['gitSsh']));
    check($connected['releasePolicyReason'] === 'repository_id_mismatch' && !$connected['canStage']);
    check($runnerScopeReads === 0);
    fails('repository_id_mismatch', fn () => productionProvisionStage($destinationRepo['full_name'], md5('unapproved-fixture-source'),
        api: static fn () => throw new LogicException('unapproved source reached the provision API'),
        directory: $directory, sourceVerification: ['actor' => $owner, 'revision' => 5], observeRuntime: $runtime, vault: $vault));
    check($connected['sourceApproval'] === ['status' => 'missing']);
    fails('source_approval_required', fn () => productionCheckSourceActions($owner, 5, md5('approval-missing'),
        static fn () => throw new LogicException('missing approval reached GitHub'), $vault, $directory));
    $targetDraft = productionReadSourceDraft($owner, $directory)['draft'];
    $identityKeys = array_flip(['repository', 'repositoryId', 'ownerId', 'ownerType', 'visibility']);
    $appKeys = array_flip(['appId', 'installationId']);
    $approval = ['version' => 1, 'mainSha' => $targetDraft['mainSha'], 'expiresAt' => time() + 900] +
        array_intersect_key($targetDraft['repository'], $identityKeys) + array_intersect_key($targetDraft['app'], $appKeys);
    $approvalPath = $vault . '/repository-approval-' . $destinationRepo['id'] . '.json';
    $checkApproval = static fn (?int $now = null): array =>
        productionRepositoryApproval($targetDraft['repository'], $targetDraft['mainSha'], $targetDraft['app'], $vault, $now);
    productionWrite($approvalPath, $approval);
    check($checkApproval() === ['status' => 'verified', 'expiresAt' => $approval['expiresAt']]);
    $withApproval = productionSourceStatus($owner, $vault, $directory)['transition'];
    check($withApproval['sourceApproval'] === $checkApproval() && !$withApproval['canStage']);
    check($withApproval['releasePolicyReason'] === 'repository_id_mismatch');
    fails('repository_id_mismatch', fn () => productionProvisionStage($destinationRepo['full_name'], md5('approved-fixture-source'),
        api: static fn () => throw new LogicException('approved source skipped the workflow policy'),
        directory: $directory, sourceVerification: ['actor' => $owner, 'revision' => 5], observeRuntime: $runtime, vault: $vault));
    check($checkApproval($approval['expiresAt'])['status'] === 'expired');
    $alternate = releaseEvidenceRepositoryMetadata($destinationRepo);
    $profile = ($publicDestination ? PRODUCTION_PUBLIC_PROFILE_PREFIX : 'ISMD5_PROD_') . 'AAAAAAAAAAAAAAAA_';
    $activatedSource = ['status' => 'active', 'revision' => 2, 'activeSource' => $alternate,
        'activeProfile' => $profile, 'activeRepository' => $destinationRepo['full_name'], 'activeRepositoryId' => $destinationRepo['id'],
        'activeConnection' => ['revision' => 2, 'repositoryId' => (string) $destinationRepo['id'],
            'repository' => $destinationRepo['full_name'], 'profile' => $profile, 'runId' => 912, 'attempt' => 1,
            'connectionSha' => $targetDraft['mainSha']]];
    $activeTestDir = $root . '/alternate-active';
    productionWrite(productionProvisionRecord($activeTestDir), $activatedSource);
    $activeSource = releaseEvidenceSelectSource($activatedSource, '');
    productionRequireActiveSourceApproval($activeSource, $vault, $activeTestDir);
    fails('current_source_mismatch', fn () => productionRequireActiveSourceApproval(
        array_replace($activeSource, ['revision' => 1]), $vault, $activeTestDir));
    $wrongVisibility = $publicDestination ? 'private' : 'public';
    foreach (['repository' => 'fixture-owner/changed', 'repositoryId' => '123456789', 'ownerId' => '1',
        'ownerType' => 'Organization', 'visibility' => $wrongVisibility, 'appId' => '3', 'installationId' => '4',
        'mainSha' => str_repeat('b', 40)] as $field => $wrong) {
        productionWrite($approvalPath, array_replace($approval, [$field => $wrong]));
        check($checkApproval()['status'] === 'mismatch');
        fails('source_approval_required', fn () => productionRequireActiveSourceApproval($activeSource, $vault, $activeTestDir));
    }
    productionWrite($approvalPath, array_replace($approval, ['visibility' => $wrongVisibility]));
    check(productionRepositoryApproval(array_replace($targetDraft['repository'], ['visibility' => $wrongVisibility]),
        $targetDraft['mainSha'], $targetDraft['app'], $vault)['status'] === 'verified');
    productionWrite($approvalPath, array_replace($approval, ['expiresAt' => time() - 1]));
    check(productionSourceStatus($owner, $vault, $directory)['transition']['sourceApproval']['status'] === 'expired');
    fails('source_approval_required', fn () => productionRequireActiveSourceApproval($activeSource, $vault, $activeTestDir));
    productionWrite($approvalPath, $approval + ['unsupportedField' => true]);
    check($checkApproval()['status'] === 'invalid');
    productionWrite($approvalPath, $approval);
    chmod($approvalPath, 0644);
    check($checkApproval()['status'] === 'unavailable');
    unlink($approvalPath);
    $approvalCopy = $vault . '/fixture-approval-copy.json';
    productionWrite($approvalCopy, $approval);
    symlink($approvalCopy, $approvalPath);
    check($checkApproval()['status'] === 'unavailable');
    unlink($approvalPath);
    fails('source_approval_required', fn () => productionRequireActiveSourceApproval($activeSource, $vault, $activeTestDir));
    check($destination('d', static fn () => throw new LogicException('origin probe repeated'))['transition'] === $connected);
    check($probesMade === 0 && $busyQueries['active'] >= 10 && $busyQueries['target'] >= 10);
    check(productionReadProvision($directory) === $beforeTransition);

    $workflowPath = '.github/workflows/' . PRODUCTION_SOURCE_WORKFLOW . '.yml';
    $workflowBytes = file_get_contents(__DIR__ . '/../../' . $workflowPath);
    check(hash('sha256', $workflowBytes) === PRODUCTION_SOURCE_WORKFLOW_SHA256);
    $reviewedWorkflow = $workflowBytes;
    $submitted = null;
    $dispatches = 0;
    $sourceRun = null;
    $jobConclusion = 'success';
    $jobHeadSha = str_repeat('a', 40);
    $actionsApi = static function (string $step, string $token, string $method, string $path, ?array $body = null)
        use ($destinationApi, $destinationRepo, $workflowPath, &$reviewedWorkflow, &$seenScopes, &$submitted, &$dispatches, &$sourceRun, &$jobConclusion, &$jobHeadSha): array {
        $repoPath = '/repos/' . $destinationRepo['full_name'];
        $actionsPath = $repoPath . '/actions/workflows/' . PRODUCTION_SOURCE_WORKFLOW . '.yml';
        if ($path === $repoPath . '/contents/' . $workflowPath . '?ref=' . str_repeat('a', 40)) {
            check($method === 'GET' && end($seenScopes) === ['repository_ids' => [$destinationRepo['id']],
                'permissions' => ['actions' => 'read', 'contents' => 'read']]);
            return ['type' => 'file', 'path' => $workflowPath, 'encoding' => 'base64', 'content' => base64_encode($reviewedWorkflow)];
        }
        if ($path === $actionsPath . '/dispatches') {
            check($method === 'POST' && end($seenScopes) === ['repository_ids' => [$destinationRepo['id']],
                'permissions' => ['actions' => 'write']]);
            check($body['ref'] === 'main' && $body['inputs']['repository_id'] === (string) $destinationRepo['id'] &&
                $body['inputs']['sha'] === str_repeat('a', 40) && preg_match('/^[a-f0-9]{32}$/D', $body['inputs']['operation_id']));
            $submitted = $body['inputs'];
            $dispatches++;
            throw new ProductionUpdateFailure($step, 'github_unreachable');
        }
        if (str_starts_with($path, $actionsPath . '/runs?')) return ['workflow_runs' => $sourceRun === null ? [] : [$sourceRun]];
        if ($path === $repoPath . '/actions/runs/908')
            return $sourceRun ?? throw new ProductionUpdateFailure($step, 'github_resource_not_found', 404);
        if ($path === $repoPath . '/actions/runs/908/attempts/1/jobs?per_page=2') {
            return ['total_count' => 1, 'jobs' => [[
                'run_id' => 908, 'run_attempt' => 1, 'name' => 'Verify destination repository', 'labels' => ['ubuntu-24.04'],
                'head_sha' => $jobHeadSha, 'status' => 'completed', 'conclusion' => 'success',
                'steps' => [['name' => 'Verify exact repository and main', 'status' => 'completed', 'conclusion' => $jobConclusion]],
            ]]];
        }
        return $destinationApi($step, $token, $method, $path, $body);
    };
    $actions = static fn (string $nonce = 'a', int $revision = 5): array =>
        productionCheckSourceActions($owner, $revision, str_repeat($nonce, 32), $actionsApi, $vault, $directory)['transition'];
    productionWrite($approvalPath, $approval);
    fails('source_ssh_credentials_missing', fn () => $actions());
    fails('source_ssh_credentials_missing', fn () => $destination('e'));
    $keyName = $vault . '/github-read-' . $destinationRepo['id'];
    productionSshKeygen(['-q', '-t', 'ed25519', '-N', '', '-f', $keyName]);
    $fixtureKey = productionSshKeygen(['-y', '-P', '', '-f', $keyName]);
    $knownHosts = $vault . '/github-read-known-hosts';
    file_put_contents($knownHosts, 'github.com ' . $fixtureKey . "\n");
    chmod($knownHosts, 0600);
    $deployKeys = [['key' => $fixtureKey, 'id' => 107, 'read_only' => false]];
    fails('source_ssh_key_not_read_only', fn () => $destination('e', runGit: static fn () =>
        throw new LogicException('write key reached SSH')));
    $deployKeys[0]['read_only'] = true;
    $gitCalls = 0;
    $gitMain = str_repeat('b', 40);
    $runGit = static function (array $arguments, array $environment) use ($keyName, $knownHosts, &$gitCalls, &$gitMain): string {
        check(array_slice($arguments, -4) === ['ls-remote', '--exit-code',
            'ssh://git@github.com/sample-team/other-release.git', 'refs/heads/main']);
        check(!isset($environment['SSH_AUTH_SOCK']) && $environment['GIT_CONFIG_GLOBAL'] === '/dev/null');
        foreach (['/dev/null', 'IdentityAgent=none', 'StrictHostKeyChecking=yes', $keyName, $knownHosts] as $value) {
            check(str_contains($environment['GIT_SSH_COMMAND'], $value));
        }
        $gitCalls++;
        return $gitMain . "\trefs/heads/main";
    };
    fails('main_sha_changed', fn () => $destination('e', runGit: $runGit));
    $gitMain = str_repeat('a', 40);
    $connectionWithWrongScope = $destination('e', runGit: $runGit)['transition'];
    $ssh = $connectionWithWrongScope['gitSsh'];
    check($runnerScopeReads === 1 && $connectionWithWrongScope['releasePolicyReason'] === 'source_workflow_unverified');
    check($gitCalls === 2 && $ssh['keyId'] === 107 && str_starts_with($ssh['fingerprint'], 'SHA256:'));
    check(!str_contains(json_encode($ssh), $fixtureKey));
    check(productionSourceStatus($owner, $vault, $directory)['transition']['canCheckActions']);
    fails('source_transition_requires_check', fn () => $actions('a', 4));
    $reviewedWorkflow .= "\n# Unexpected bytes";
    fails('source_workflow_unverified', $actions);
    $reviewedWorkflow = $workflowBytes;
    check($dispatches === 0);
    check($actions()['actions'] === ['status' => 'unconfirmed']);
    check($dispatches === 1 && $submitted['operation_id'] !== str_repeat('a', 32));
    check($actions('b')['actions'] === ['status' => 'unconfirmed'] && $dispatches === 1);
    $sourceRun = ['id' => 908, 'run_attempt' => 1, 'head_sha' => str_repeat('a', 40), 'path' => $workflowPath,
        'display_title' => 'Destination check ' . $submitted['operation_id'] . ' ' . $submitted['sha'],
        'repository' => ['id' => $destinationRepo['id'], 'full_name' => $destinationRepo['full_name']], 'head_repository' => ['id' => $destinationRepo['id']],
        'event' => 'workflow_dispatch', 'head_branch' => 'main', 'status' => 'completed', 'conclusion' => 'success',
        'actor' => ['id' => 1234, 'login' => 'fixture-app[bot]', 'type' => 'Bot'], 'created_at' => gmdate('c')];
    $validRun = $sourceRun;
    $sourceRun['display_title'] = 'Destination check ' . md5('other-fixture-operation') . ' ' . $submitted['sha'];
    check($actions('c')['actions'] === ['status' => 'unconfirmed'] && $dispatches === 1);
    $sourceRun = $validRun;
    $sourceRun['actor']['id'] = 3456;
    check($actions('c')['actions'] === ['status' => 'unconfirmed']);
    $sourceRun = array_replace($validRun, ['head_repository' => ['id' => $public['id']]]);
    check($actions('d')['actions'] === ['status' => 'unverified']);
    $sourceRun = $validRun;
    $jobConclusion = 'skipped';
    check($actions('e')['actions'] === ['status' => 'unverified', 'runId' => 908, 'attempt' => 1]);
    $jobConclusion = 'success';
    $jobHeadSha = str_repeat('b', 40);
    check($actions('f')['actions'] === ['status' => 'unverified', 'runId' => 908, 'attempt' => 1]);
    $jobHeadSha = null;
    check($actions('f')['actions'] === ['status' => 'unverified', 'runId' => 908, 'attempt' => 1]);
    $jobHeadSha = str_repeat('a', 40);
    $checkedActions = $actions('f');
    check($checkedActions['actions'] === ['status' => 'verified', 'runId' => 908, 'attempt' => 1]);
    check(!$checkedActions['canStage'] && $checkedActions['releasePolicyReason'] === 'source_workflow_unverified');
    $protectedMain = false;
    fails('source_selection_changed', fn () => $destination('f', runGit: $runGit));
    fails('source_selection_changed', fn () => $actions('f'));
    $protectedMain = true;
    $runnerRepositoryId = (string) $destinationRepo['id'];
    $scopedDestination = $destination('f', runGit: $runGit)['transition'];
    check($runnerScopeReads === 2 && $scopedDestination['releasePolicyReason'] === null && $scopedDestination['canStage']);
    $verified = productionVerifiedSetupSource(['actor' => $owner, 'revision' => 5], $beforeTransition, $runtime, $vault, $directory);
    check($verified['identity'] === releaseEvidenceRepositoryMetadata($destinationRepo) && $verified['sha'] === $submitted['sha']);
    check($dispatches === 1 && productionReadProvision($directory) === $beforeTransition);
    $sourceRun['run_attempt'] = 2;
    check($actions('0')['actions']['status'] === 'unverified');
    $sourceRun = null;
    check($actions('1')['actions']['status'] === 'unverified');
    unlink($approvalPath);
    check(!isset(productionSourceStatus($owner, $vault, $directory)['transition']['actions']));
    fails('source_approval_required', $actions);
    foreach (['behind' => 'behind', 'diverged' => 'diverged', 'unknown' => 'unknown'] as $status => $expected) {
        $comparison = $status;
        check($prepare(['behind' => '2', 'diverged' => '3', 'unknown' => '4'][$status])['transition']['history'] === $expected);
    }
    check(!isset(productionSourceStatus($owner, $vault, $directory)['transition']['connectionCheckedAt']));
    fails('source_transition_requires_check', fn () => $destination('e'));
    check($prepare('5', static fn () => ['state' => 'DRIFT'])['transition']['runtimeSha'] === null);
    check($compareCalls === 4);
    $probes = 0;
    $runtimeRace = static function () use (&$probes): array {
        return ['state' => 'VERIFIED', 'deployedSha' => str_repeat(++$probes === 1 ? 'd' : 'e', 40)];
    };
    fails('source_selection_changed', fn () => $prepare('6', $runtimeRace));
    $catalogHead = str_repeat('b', 40);
    fails('source_selection_changed', fn () => $prepare('7'));
    $catalogHead = str_repeat('a', 40);
    $lateMain = str_repeat('b', 40);
    fails('main_sha_changed', fn () => $prepare('b'));
    $lateMain = str_repeat('a', 40);
    check($prepare('c', static fn () => ['state' => 'VERIFIED', 'deployedSha' => str_repeat('a', 40)])['transition']['history'] === 'identical');
    $observedPrefix = 'ISMD5_PROD_DDDDDDDDDDDDDDDD_';
    fails('current_source_mismatch', fn () => $prepare('8'));
    $observedPrefix = $privateJournal['activeProfile'];
    $newCurrent = productionVerifyCurrentSource($owner, str_repeat('e', 32), $currentApi, $vault, $directory);
    check($newCurrent['transition']['stale']);
    check(productionReadSourceTransition(str_repeat('b', 24), $directory) === []);

    $currentState = productionReadProvision($directory);
    $currentState['activeConfigDigest'] = str_repeat('e', 64);
    productionWrite(productionProvisionRecord($directory), $currentState);

    $sameRuntime = static fn (): array => ['state' => 'VERIFIED', 'deployedSha' => str_repeat('a', 40)];
    $catalogRows = [$currentMetadata];
    $approvedDraft = ['action' => 'save', 'source' => 'active', 'repositoryId' => PRODUCTION_REPOSITORY_ID,
        'selection' => productionAppRepositoryCatalog('active', $owner, 1, PRODUCTION_REPOSITORY_ID, $currentApi, $vault)['selection'],
        'operationId' => md5('approved-fixture-draft'), 'revision' => 5];
    productionSourceDraft($owner, $approvedDraft, $currentApi, $vault, $directory);
    productionPrepareSourceTransition($owner, 6, md5('approved-fixture-transition'), $sameRuntime, $transitionApi, $vault, $directory);
    $activeName = $currentMetadata['full_name'];
    $verifyTarget = static function (string $sha, string $name) use ($activeName): void {
        check($sha === str_repeat('a', 40) && $name === $activeName);
    };
    $view = productionCheckSourceDestination($owner, 6, md5('approved-fixture-connection'), $sameRuntime, $destinationApi,
        $verifyTarget, $vault, $directory);
    check($view['transition']['canStage'] === true);
    $selection = ['actor' => $owner, 'revision' => 6];
    $profileWrites = $profileChecks = $switches = 0;
    $dispatch = null;
    $lostWrite = true;
    $protected = true;
    $setupRequest = static function (string $step, string $method, string $path, ?array $payload = null)
        use ($currentMetadata, &$observedPrefix, &$profileChecks, &$dispatch, &$switches, &$lostWrite, &$protected): array {
        $repoPath = '/repos/' . $currentMetadata['full_name'];
        if ($path === $repoPath || $path === '/repositories/' . PRODUCTION_REPOSITORY_ID) return $currentMetadata;
        if ($path === $repoPath . '/branches/main') return ['commit' => ['sha' => str_repeat('a', 40)], 'protected' => $protected];
        if ($path === $repoPath . '/actions/variables/' . PRODUCTION_PROFILE_VARIABLE) {
            if ($method === 'GET') return ['value' => $observedPrefix];
            check($method === 'PATCH');
            $switches++;
            $observedPrefix = $payload['value'];
            if ($lostWrite) throw new ProductionUpdateFailure($step, 'github_unreachable');
            return [];
        }
        if (str_ends_with($path, '.yml')) return ['state' => 'active'];
        if (str_ends_with($path, '/dispatches')) {
            check($method === 'POST');
            $profileChecks++;
            $dispatch = $payload['inputs'];
            return [];
        }
        if (str_contains($path, '/production-connection-check.yml/runs?')) {
            if ($dispatch === null) return ['workflow_runs' => []];
            return ['workflow_runs' => [[
                'id' => 900, 'run_attempt' => 2, 'repository' => ['id' => PRODUCTION_REPOSITORY_ID],
                'display_title' => 'Connection check ' . $dispatch['profile'] . ' ' . $dispatch['sha'] . ' ' . $dispatch['operation_id'],
                'head_sha' => $dispatch['sha'], 'path' => '.github/workflows/production-connection-check.yml',
                'head_branch' => 'main', 'event' => 'workflow_dispatch', 'status' => 'completed', 'conclusion' => 'success',
                'created_at' => gmdate('c'),
            ]]];
        }
        if (str_contains($path, '/actions/workflows/')) return ['workflow_runs' => []];
        if (str_ends_with($path, '/runs/900/attempts/2/jobs?per_page=30')) {
            return ['jobs' => [[
                'name' => 'verify', 'status' => 'completed', 'conclusion' => 'success', 'run_id' => 900, 'run_attempt' => 2,
                'steps' => array_map(static fn (string $name): array => ['name' => $name, 'status' => 'completed',
                    'conclusion' => 'success'], ['Verify candidate credential digest', 'Verify candidate production SSH key with host pin']),
            ]]];
        }
        throw new LogicException('unexpected fixture setup request: ' . $step);
    };
    $writeProfile = static function () use (&$profileWrites): void { $profileWrites++; };
    $stage = static fn (?callable $observer = null): array =>
        productionProvisionStage($activeName, md5('approved-fixture-stage'), api: $setupRequest, prepare: $writeProfile,
            verifyOrigin: $verifyTarget, directory: $directory, fingerprint: static fn (): string => str_repeat('f', 64),
            sourceVerification: $selection, observeRuntime: $observer ?? $sameRuntime, vault: $vault);
    fails('source_selection_changed', fn () => $stage($runtime));
    $protected = false;
    fails('source_selection_changed', $stage);
    check($profileChecks === 0 && $profileWrites === 0 && $switches === 0);
    $protected = true;
    $candidate = $stage()['setup']['candidateId'];
    check($profileChecks === 1 && $profileWrites === 1 && $observedPrefix === $privateJournal['activeProfile']);
    check($stage()['setup']['candidateId'] === $candidate && $profileChecks === 1 && $profileWrites === 1);
    $setupState = productionReadProvision($directory);
    check($setupState['sourceVerification']['revision'] === 6 && $setupState['candidateSource']['repositoryId'] === PRODUCTION_REPOSITORY_ID);
    $activate = static fn (?callable $observer = null): array =>
        productionProvisionActivate($activeName, $candidate, $setupRequest, $verifyTarget, directory: $directory,
            observeRuntime: $observer ?? $sameRuntime, vault: $vault);
    fails('source_selection_changed', fn () => $activate($runtime));
    $transitionRecord = productionReadSourceTransition($owner, $directory);
    $transitionFile = $directory . '/repository-transition-' . $owner . '.json';
    $changedTransition = $transitionRecord;
    $changedTransition['connection']['operationId'] = md5('fixture-new-connection');
    productionWrite($transitionFile, $changedTransition);
    fails('source_selection_changed', $activate);
    productionWrite($transitionFile, $transitionRecord);
    check($switches === 0);
    fails('github_unreachable', $activate);
    check($switches === 1 && $observedPrefix === $candidate);
    check(productionReadProvision($directory)['activation']['sourceVerification'] === $setupState['sourceVerification']);
    // A lost response is reconciled against the already-written prefix and original receipt.
    $reconciled = $activate($runtime);
    check($switches === 1 && $reconciled['setup']['status'] === 'active' && $reconciled['setup']['runId'] === 900);
    check(productionReadProvision($directory)['previousProfile'] === $privateJournal['activeProfile']);

    $oldProfile = 'ISMD5_PROD_PUBLIC_BBBBBBBBBBBBBBBB_';
    $unknownProfile = 'ISMD5_PROD_PUBLIC_CCCCCCCCCCCCCCCC_';
    $busy = false; $failDelete = true; $names = [];
    foreach ([$activeProfile, $oldProfile, $unknownProfile] as $profile) {
        foreach (PRODUCTION_PROFILE_SUFFIXES as $suffix) $names[$profile . $suffix] = true;
    }
    $names[$oldProfile . 'OTHER_SECRET'] = true;
    $api = static function (string $step, string $method, string $path, ?array $body = null) use ($repo, &$activeProfile, &$names, &$busy, &$failDelete): array {
        if ($path === '/repositories/' . PRODUCTION_REPOSITORY_ID || $path === '/repos/sample-team/widget') return $repo;
        if (str_contains($path, '/deployment-branch-policies')) return ['total_count' => 1, 'branch_policies' => [['name' => 'main', 'type' => 'branch']]];
        if (str_ends_with($path, '/environments/ismd5-production-public')) return ['name' => PRODUCTION_PUBLIC_ENVIRONMENT, 'deployment_branch_policy' => ['protected_branches' => false, 'custom_branch_policies' => true]];
        if (str_ends_with($path, '/branches/main')) return ['protected' => true];
        if (str_contains($path, '/actions/variables/')) return ['value' => $activeProfile];
        if (str_contains($path, '/actions/runs?')) return ['total_count' => $busy ? 1 : 0, 'workflow_runs' => $busy ? [['status' => 'queued']] : []];
        if (str_contains($path, '/secrets?')) return ['total_count' => count($names), 'secrets' => array_map(static fn (string $name): array => ['name' => $name], array_keys($names))];
        if ($method === 'DELETE') {
            $name = basename($path);
            if ($failDelete && str_ends_with($name, 'SERVER_PORT')) throw new ProductionUpdateFailure($step, 'github_server_error', 503);
            check(isset($names[$name])); unset($names[$name]); return [];
        }
        throw new LogicException('unexpected_profile_request_' . $path);
    };
    productionWrite(productionProvisionRecord($directory), ['status' => 'active', 'activeProfile' => $activeProfile]);
    productionProfileTrack($oldProfile, 'sample-team/widget', $directory, time() - 1);
    $preview = productionProfiles('preview', $api, $directory);
    check(count($preview['profiles']) === 3 && count($names) === 13);
    productionProfileTrack($unknownProfile, 'fixture-owner/other-repo', $directory, time() - 1,
        repositoryId: PRODUCTION_REPOSITORY_ID + 1);
    productionProfileTrack($unknownProfile, 'sample-team/widget', $directory, time() - 1);
    $foreign = productionRead($directory . '/profiles.json')['profiles'][$unknownProfile];
    check($foreign['repositoryId'] === PRODUCTION_REPOSITORY_ID + 1);
    $rows = array_column(productionProfiles('preview', $api, $directory)['profiles'], null, 'profile');
    check($rows[$unknownProfile]['reason'] === 'profile_unmanaged');
    $busy = true;
    check(productionProfiles('cleanup', $api, $directory)['deleted'] === 0 && count($names) === 13);
    $busy = false;
    fails('github_server_error', fn () => productionProfiles('cleanup', $api, $directory));
    check(count($names) === 11 && isset($names[$activeProfile . 'SERVER_HOST']));
    $failDelete = false;
    check(productionProfiles('cleanup', $api, $directory)['deleted'] === 2 && count($names) === 9);
    check(isset($names[$oldProfile . 'OTHER_SECRET']) && isset($names[$unknownProfile . 'SERVER_HOST']));
    check(productionProfiles('cleanup', $api, $directory)['deleted'] === 0);
    check(!str_contains(json_encode($preview), 'PRIVATE KEY'));
    echo json_encode(['assertions' => $assertions]) . "\n";
} finally { removeTree($root); }
