<?php
declare(strict_types=1);

require_once __DIR__ . '/production-provision.php';

// One protected, atomically replaced record keeps App ID and PEM in the same revision.
const PRODUCTION_APP_RECORD = 'github-app-state.json';
const PRODUCTION_SOURCE_WORKFLOW = 'repository-source-check';
// SHA-256 of the reviewed .github/workflows/repository-source-check.yml.
const PRODUCTION_SOURCE_WORKFLOW_SHA256 = 'afa10188031ffce2b6baa3894be46e571737e61acaf51643f9e851d793edb180';

function productionAppState(string $vault = PRODUCTION_UPDATE_VAULT): array
{
    $raw = productionVaultRead(PRODUCTION_APP_RECORD, false, $vault);
    if ($raw === '') return ['revision' => 0];
    $state = json_decode($raw, true);
    if (!is_array($state) || ($state['version'] ?? null) !== 1 || !is_int($state['revision'] ?? null) ||
        $state['revision'] < 1) throw new ProductionUpdateFailure('read_github_app', 'github_app_config_invalid');
    return $state;
}

function productionAppCredentials(string $vault = PRODUCTION_UPDATE_VAULT, bool $allowPending = false): array
{
    $state = productionAppState($vault);
    if (isset($state['pending']) && !$allowPending)
        throw new ProductionUpdateFailure('apply_github_app', 'activation_reconcile_required', 409);
    if (isset($state['active'])) return $state['active'] + ['revision' => $state['revision']];
    $raw = productionVaultRead('github-app.json', false, $vault);
    $pem = productionVaultRead('github-app.pem', false, $vault);
    if ($raw === '' || $pem === '') return [];
    $settings = json_decode($raw, true);
    if (!is_array($settings)) throw new ProductionUpdateFailure('read_github_app', 'github_app_config_invalid');
    $settings['appId'] = (string) ($settings['appId'] ?? '');
    $settings['installationId'] = (string) ($settings['installationId'] ?? '');
    return $settings + ['privateKeyPem' => $pem, 'revision' => 0];
}

function productionAppValidate(array $input): array
{
    $appId = $input['appId'] ?? '';
    $installationId = $input['installationId'] ?? '';
    $pem = $input['privateKeyPem'] ?? '';
    if (!is_string($appId) || !preg_match('/^[1-9][0-9]{0,15}$/D', $appId) ||
        !is_string($installationId) || !preg_match('/^[1-9][0-9]{0,15}$/D', $installationId) ||
        !is_string($pem) || strlen($pem) > 16384) {
        throw new ProductionUpdateFailure('validate_github_app', 'github_app_config_invalid', 422);
    }
    $key = @openssl_pkey_get_private($pem);
    $details = $key === false ? false : openssl_pkey_get_details($key);
    if (!$details || $details['type'] !== OPENSSL_KEYTYPE_RSA || $details['bits'] < 2048) {
        throw new ProductionUpdateFailure('validate_github_app', 'github_app_key_invalid', 422);
    }
    return ['appId' => $appId, 'installationId' => $installationId, 'privateKeyPem' => trim($pem) . "\n",
        'keyFingerprint' => hash('sha256', $details['key'])];
}

function productionAppJwt(array $credentials): string
{
    $value = productionAppValidate($credentials);
    $b64 = static fn (string $raw): string => rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
    $jwt = $b64('{"alg":"RS256","typ":"JWT"}') . '.' . $b64(json_encode([
        'iat' => time() - 60, 'exp' => time() + 480, 'iss' => $value['appId'],
    ], JSON_THROW_ON_ERROR));
    if (!@openssl_sign($jwt, $sig, $value['privateKeyPem'], OPENSSL_ALGO_SHA256)) {
        throw new ProductionUpdateFailure('connect_github_app', 'github_app_key_invalid');
    }
    return $jwt . '.' . $b64($sig);
}

function productionAppTokenResponse(array $credentials, array $scope, callable $request): array
{
    return $request('connect_github_app', productionAppJwt($credentials), 'POST',
        '/app/installations/' . $credentials['installationId'] . '/access_tokens', $scope);
}

function productionAppIssueToken(array $credentials, array $scope, callable $request): string
{
    return productionInstallationTokenFromResponse(productionAppTokenResponse($credentials, $scope, $request));
}

function productionAppTokenScope(int $repositoryId, array $permissions): array
{
    if ($repositoryId < 1) throw new ProductionUpdateFailure('verify_repository', 'invalid_repository', 422);
    $scope = ['repository_ids' => [$repositoryId]];
    if ($permissions !== []) $scope['permissions'] = $permissions;
    return $scope;
}

function productionAppToken(array $credentials, array $permissions = [], ?callable $request = null,
    ?int $repositoryId = null): string
{
    $repositoryId ??= $credentials['repositoryId'] ?? PRODUCTION_REPOSITORY_ID;
    return productionAppIssueToken($credentials, productionAppTokenScope($repositoryId, $permissions),
        $request ?? 'productionAppRequest');
}

function productionAppInstallation(array $credentials, callable $request): array
{
    $jwt = productionAppJwt($credentials);
    $app = $request('verify_github_app', $jwt, 'GET', '/app');
    $installation = $request('verify_github_installation', $jwt, 'GET',
        '/app/installations/' . $credentials['installationId']);
    if ((string) ($app['id'] ?? '') !== $credentials['appId'] ||
        (string) ($installation['app_id'] ?? '') !== $credentials['appId'] ||
        (string) ($installation['id'] ?? '') !== $credentials['installationId'] ||
        !is_string($app['slug'] ?? null) || !preg_match('/^[A-Za-z0-9_-]{1,100}$/D', $app['slug'])) {
        throw new ProductionUpdateFailure('verify_github_installation', 'github_app_installation_mismatch', 422);
    }
    if (($installation['suspended_at'] ?? null) !== null) {
        throw new ProductionUpdateFailure('verify_github_installation', 'github_app_suspended', 422);
    }
    return [$app, $installation];
}

function productionAppBot(array $app, string $token, callable $request): array
{
    $login = $app['slug'] . '[bot]';
    $bot = $request('verify_github_app', $token, 'GET', '/users/' . rawurlencode($login));
    if (!is_int($bot['id'] ?? null) || $bot['id'] < 1 || ($bot['login'] ?? '') !== $login ||
        ($bot['type'] ?? '') !== 'Bot') {
        throw new ProductionUpdateFailure('verify_github_app', 'github_app_installation_mismatch', 422);
    }
    return ['botId' => $bot['id'], 'botLogin' => $login];
}

function productionAppInspect(array $credentials, ?callable $request = null,
    array $required = ['contents', 'pull_requests', 'actions', 'actions_variables', 'administration', 'environments', 'secrets'],
    ?array $source = null): array
{
    $request ??= 'productionAppRequest';
    [$app, $installation] = productionAppInstallation($credentials, $request);
    if (isset($source['ownerId']) && ($installation['account']['id'] ?? null) !== $source['ownerId'])
        throw new ProductionUpdateFailure('verify_github_installation', 'github_app_installation_mismatch', 409);
    $permissions = $installation['permissions'] ?? [];
    foreach ($required as $permission) {
        if (($permissions[$permission] ?? null) !== 'write') {
            throw new ProductionUpdateFailure('verify_github_installation', 'github_app_permissions_missing', 403);
        }
    }
    $selected = releaseEvidenceSource();
    if ($source === null && $selected['repositoryId'] > 0 && isset($credentials['repositoryId']) &&
        $credentials['repositoryId'] !== $selected['repositoryId']) {
        throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);
    }
    $repositoryId = $source['repositoryId'] ?? ($selected['repositoryId'] ?: ($credentials['repositoryId'] ?? 0));
    if (!is_int($repositoryId) || $repositoryId < 0 || ($source !== null && $repositoryId === 0))
        throw new ProductionUpdateFailure('verify_repository', 'invalid_repository', 422);
    if ($repositoryId < 1) {
        // An installation can grant access to many repositories. Only a
        // single result is unambiguous. Otherwise use the Admin selection.
        $catalogToken = productionAppIssueToken($credentials, ['permissions' => ['metadata' => 'read']], $request);
        $page = $request('read_repository_catalog', $catalogToken, 'GET', '/installation/repositories?per_page=2&page=1');
        if (($page['total_count'] ?? null) !== 1 || !is_array($page['repositories'] ?? null) ||
            count($page['repositories']) !== 1 || !is_array($page['repositories'][0] ?? null))
            throw new ProductionUpdateFailure('read_repository_catalog', 'repository_selection_required', 409);
        $row = productionAppRepositoryMetadata($page['repositories'][0], $installation);
        if ($row['blocker'] !== null) throw new ProductionUpdateFailure('verify_repository', $row['blocker'], 409);
        $repositoryId = (int) $row['repositoryId'];
    }
    $token = productionAppToken($credentials, ['contents' => 'read'], $request, $repositoryId);
    $repo = $request('verify_repository', $token, 'GET', '/repositories/' . $repositoryId);
    $name = (string) ($repo['full_name'] ?? '');
    productionRepoPath($name);
    $identity = releaseEvidenceRepositoryMetadata($repo);
    if (($repo['id'] ?? null) !== $repositoryId || $identity === null ||
        ($installation['account']['id'] ?? null) !== $identity['ownerId'] ||
        (isset($installation['account']['type']) && $installation['account']['type'] !== $identity['ownerType']) ||
        (isset($installation['account']['login']) && $installation['account']['login'] !== $repo['owner']['login']))
        throw new ProductionUpdateFailure('verify_repository', 'github_app_installation_mismatch', 409);
    productionRequireRepository($repo, $source['repository'] ?? $name, source: $source ?? $identity);
    $bot = productionAppBot($app, $token, $request);
    $permissions = array_intersect_key($installation['permissions'] ?? [], array_flip([
        'contents', 'pull_requests', 'actions', 'actions_variables', 'administration', 'environments', 'secrets', 'metadata',
    ]));
    return $bot + $identity + ['defaultBranch' => $repo['default_branch'],
        'public' => ($repo['private'] ?? null) === false, 'permissions' => $permissions, 'verifiedAt' => time()];
}

function productionAppCatalogCredentials(string $source, string $actor, string $vault): array
{
    if ($source === 'active') $credentials = productionAppCredentials($vault);
    elseif ($source === 'draft') {
        $state = productionAppState($vault);
        $credentials = $state['draft'] ?? [];
        if (($credentials['owner'] ?? null) !== $actor || $actor === '' || isset($state['pending']))
            throw new ProductionUpdateFailure('read_repository_catalog', 'github_app_draft_missing', 404);
        $credentials['revision'] = $state['revision'];
    } else throw new ProductionUpdateFailure('read_repository_catalog', 'github_app_config_invalid', 422);
    if ($credentials === []) throw new ProductionUpdateFailure('connect_github_app', 'github_app_required', 422);
    return $credentials;
}

function productionAppRepositoryMetadata(array $repo, array $installation): array
{
    $id = $repo['id'] ?? null;
    $owner = $repo['owner'] ?? null;
    $name = $repo['full_name'] ?? null;
    $branch = $repo['default_branch'] ?? null;
    $visibility = $repo['visibility'] ?? (($repo['private'] ?? null) === false ? 'public' : 'unknown');
    if (!is_int($id) || $id < 1 || !is_int($owner['id'] ?? null) || $owner['id'] < 1 ||
        !is_string($owner['login'] ?? null) || !is_string($name) || !is_string($branch) || strlen($branch) > 255 ||
        !in_array($owner['type'] ?? null, ['User', 'Organization'], true) ||
        ($installation['account']['id'] ?? null) !== $owner['id'] ||
        !str_starts_with($name, $owner['login'] . '/') || !is_bool($repo['private'] ?? null) ||
        !is_bool($repo['fork'] ?? null) || !is_bool($repo['archived'] ?? null) ||
        !is_bool($repo['disabled'] ?? null) ||
        !in_array($visibility, ['public', 'private', 'internal', 'unknown'], true) ||
        $repo['private'] !== ($visibility !== 'public')) {
        throw new ProductionUpdateFailure('read_repository_catalog', 'github_invalid_response', 502);
    }
    productionRepoPath($name);
    $blocker = match (true) {
        $repo['archived'] || $repo['disabled'] => 'repository_unavailable',
        $repo['fork'] || $visibility === 'internal' => 'repository_not_approved',
        $visibility === 'unknown' => 'repository_visibility_unverified',
        $branch !== 'main' => 'repository_default_branch_mismatch',
        default => null,
    };
    return ['repositoryId' => (string) $id, 'repository' => $name, 'ownerId' => (string) $owner['id'],
        'owner' => $owner['login'], 'ownerType' => $owner['type'], 'visibility' => $visibility,
        'defaultBranch' => $branch, 'blocker' => $blocker];
}

function productionSourceAppReference(array $credentials): array
{
    $app = productionAppValidate($credentials);
    return ['appId' => $app['appId'], 'installationId' => $app['installationId'],
        'appRevision' => $credentials['revision'], 'keyFingerprint' => $app['keyFingerprint']];
}

function productionSourceSelection(array $reference, array $observation): string
{
    return hash('sha256', json_encode([$reference, $observation['source'], $observation['repository'],
        $observation['mainSha'], $observation['checks']], JSON_THROW_ON_ERROR));
}

// The host operator owns this approval. Repository settings, workflow outputs
// and Admin drafts cannot create it. An approval is for the transition SHA.
function productionRepositoryApproval(array $repository, string $sha, array $app, string $vault, ?int $now = null): array
{
    $validId = static fn (mixed $value): bool =>
        is_string($value) && preg_match('/^[1-9][0-9]{0,15}$/D', $value) === 1;
    $id = $repository['repositoryId'] ?? null;
    if (!$validId($id)) return ['status' => 'invalid'];
    $file = 'repository-approval-' . $id . '.json';
    clearstatcache(true, $vault . '/' . $file);
    try {
        $raw = productionVaultRead($file, false, $vault);
    } catch (ProductionUpdateFailure) {
        return ['status' => 'unavailable'];
    }
    if ($raw === '') return ['status' => 'missing'];

    $expected = [
        'version' => 1,
        'repository' => $repository['repository'],
        'repositoryId' => $id,
        'ownerId' => $repository['ownerId'],
        'ownerType' => $repository['ownerType'],
        'visibility' => $repository['visibility'],
        'appId' => $app['appId'],
        'installationId' => $app['installationId'],
        'mainSha' => $sha,
    ];
    $approval = json_decode($raw, true, 8);
    if (!is_array($approval) || ($approval['version'] ?? null) !== 1 ||
        array_diff_key($approval, $expected + ['expiresAt' => true]) !== [] ||
        !is_string($approval['repository'] ?? null) || !releaseEvidenceRepositoryName($approval['repository']) ||
        !$validId($approval['repositoryId'] ?? null) || !$validId($approval['ownerId'] ?? null) ||
        !$validId($approval['appId'] ?? null) || !$validId($approval['installationId'] ?? null) ||
        !in_array($approval['ownerType'] ?? null, ['User', 'Organization'], true) ||
        !in_array($approval['visibility'] ?? null, ['public', 'private'], true) ||
        !is_string($approval['mainSha'] ?? null) || !productionSha($approval['mainSha']) ||
        !is_int($approval['expiresAt'] ?? null) || $approval['expiresAt'] < 1) {
        return ['status' => 'invalid'];
    }
    foreach ($expected as $key => $value) {
        if ($approval[$key] !== $value) return ['status' => 'mismatch'];
    }
    if ($approval['expiresAt'] <= ($now ?? time())) return ['status' => 'expired'];
    return ['status' => 'verified', 'expiresAt' => $approval['expiresAt']];
}

function productionRequireActiveSourceApproval(array $source, string $vault = PRODUCTION_UPDATE_VAULT,
    string $directory = PRODUCTION_UPDATE_STATE): void
{
    $state = productionReadProvision($directory);
    $legacy = $source['repositoryId'] === PRODUCTION_REPOSITORY_ID;
    if (isset($state['activation']) && (!$legacy ||
        ($state['repositoryId'] ?? PRODUCTION_REPOSITORY_ID) !== ($state['activeRepositoryId'] ?? PRODUCTION_REPOSITORY_ID))) {
        throw new ProductionUpdateFailure('verify_repository', 'activation_reconcile_required', 409);
    }
    $selected = releaseEvidenceSelectSource($state, '');
    if ($selected['repositoryId'] !== $source['repositoryId'] || $source['repositoryId'] < 1 ||
        (!$legacy && $selected !== $source)) {
        throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);
    }
    if ($legacy) return;

    $connection = productionProvisionActiveConnection($state);
    if ($connection === null) throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);

    productionRequireScopedSourceApproval($source, $connection['connectionSha'], $vault);
}

function productionRequireScopedSourceApproval(array $source, string $sha, string $vault): void
{
    $credentials = productionAppCredentials($vault);
    $repository = array_replace($source, ['repositoryId' => (string) $source['repositoryId'], 'ownerId' => (string) $source['ownerId']]);
    // This is the admission for the selected source. Each later release still
    // supplies its own exact-main CI, Lab and deployment evidence.
    if ($credentials === [] ||
        productionRepositoryApproval($repository, $sha, $credentials, $vault)['status'] !== 'verified') {
        throw new ProductionUpdateFailure('verify_repository', 'source_approval_required', 409);
    }
}

function productionAppRepositoryCatalog(string $source, string $actor, int $page, ?int $repositoryId = null,
    ?callable $request = null, string $vault = PRODUCTION_UPDATE_VAULT): array
{
    if ($page < 1 || $page > 999 || ($repositoryId !== null && ($repositoryId < 1 || $page !== 1)))
        throw new ProductionUpdateFailure('read_repository_catalog', 'invalid_repository', 422);
    $request ??= 'productionAppRequest';
    $credentials = productionAppCatalogCredentials($source, $actor, $vault);
    [, $installation] = productionAppInstallation($credentials, $request);
    $metadataScope = ['permissions' => ['metadata' => 'read']];
    if ($repositoryId !== null) $metadataScope['repository_ids'] = [$repositoryId];
    $token = productionAppIssueToken($credentials, $metadataScope, $request);
    $limit = 20;
    $response = $request('read_repository_catalog', $token, 'GET',
        '/installation/repositories?per_page=' . $limit . '&page=' . $page);
    $rows = $response['repositories'] ?? null;
    if (!is_array($rows) || !array_is_list($rows) || count($rows) > $limit ||
        !is_int($response['total_count'] ?? null) || $response['total_count'] < count($rows)) {
        throw new ProductionUpdateFailure('read_repository_catalog', 'github_invalid_response', 502);
    }
    $repositories = array_map(static fn (array $row): array =>
        productionAppRepositoryMetadata($row, $installation), $rows);
    $connection = ['source' => $source, 'installationId' => $credentials['installationId']];
    if ($repositoryId === null) {
        return $connection + ['repositories' => $repositories, 'page' => $page,
            'hasNext' => $page < 999 && $page * $limit < $response['total_count']];
    }
    if ($response['total_count'] !== 1 || count($repositories) !== 1 || $repositories[0]['repositoryId'] !== (string) $repositoryId)
        throw new ProductionUpdateFailure('verify_repository', 'repository_id_mismatch', 403);
    $identity = $request('verify_repository', $token, 'GET', '/repositories/' . $repositoryId);
    $repository = productionAppRepositoryMetadata($identity, $installation);
    if ($repository['repositoryId'] !== (string) $repositoryId)
        throw new ProductionUpdateFailure('verify_repository', 'repository_id_mismatch', 403);
    $listed = $repositories[0];
    $keys = array_flip(['repository', 'ownerId', 'owner', 'ownerType', 'defaultBranch']);
    if (array_intersect_key($listed, $keys) !== array_intersect_key($repository, $keys) ||
        ($listed['visibility'] !== 'unknown' && $listed['visibility'] !== $repository['visibility'])) {
        throw new ProductionUpdateFailure('verify_repository', 'source_selection_changed', 409);
    }
    $result = $connection + ['repository' => $repository, 'checkedAt' => time(), 'checks' => []];
    if ($repository['blocker'] !== null) return $result;
    try {
        productionRequireRepository($identity, $repository['repository']);
    } catch (ProductionUpdateFailure $error) {
        $result['releasePolicyReason'] = $error->reason;
    }
    $permissions = ['contents' => 'read', 'actions' => 'read'];
    if ($repository['visibility'] === 'public') $permissions['environments'] = 'read';
    $actionsToken = productionAppToken($credentials, $permissions, $request, $repositoryId);
    $path = productionRepoPath($repository['repository']);
    $branch = $request('read_main', $actionsToken, 'GET', $path . '/branches/main');
    $sha = $branch['commit']['sha'] ?? '';
    if (($branch['name'] ?? null) !== 'main' || !is_string($sha) || !productionSha($sha))
        throw new ProductionUpdateFailure('read_main', 'github_invalid_response', 502);
    $result['mainSha'] = $sha;
    if ($repositoryId !== PRODUCTION_REPOSITORY_ID)
        $result['sourceApproval'] = productionRepositoryApproval($repository, $sha, $credentials, $vault);
    $result['checks']['protectedMain'] = ($branch['protected'] ?? null) === true;
    foreach (['deploy.yml' => 'deployWorkflow', 'production-connection-check.yml' => 'connectionWorkflow'] as $file => $key) {
        try {
            $workflow = $request('read_repository_catalog', $actionsToken, 'GET', $path . '/actions/workflows/' . $file);
            $result['checks'][$key] = ($workflow['path'] ?? null) === '.github/workflows/' . $file &&
                ($workflow['state'] ?? null) === 'active';
        } catch (ProductionUpdateFailure $error) {
            if ($error->getCode() !== 404) throw $error;
            $result['checks'][$key] = false;
        }
    }
    if ($repository['visibility'] === 'public') {
        $api = static fn (string $step, string $method, string $endpoint): array =>
            $endpoint === $path . '/branches/main' ? $branch : $request($step, $actionsToken, $method, $endpoint);
        try {
            productionCheckPublicEnvironment($api, $path);
            $result['checks']['publicEnvironment'] = true;
        } catch (ProductionUpdateFailure $error) {
            if ($error->getCode() !== 404 && $error->reason !== 'public_environment_policy_required') throw $error;
            $result['checks']['publicEnvironment'] = false;
        }
    }
    $result['selection'] = productionSourceSelection(productionSourceAppReference($credentials), $result);
    return $result;
}

function productionReadSourceDraft(string $actor, string $directory): array
{
    if (!preg_match('/^[a-f0-9]{24}$/D', $actor))
        throw new ProductionUpdateFailure('read_repository_source', 'invalid_repository', 422);
    $raw = productionVaultRead('repository-source-' . $actor . '.json', false, $directory);
    if ($raw === '') return ['revision' => 0, 'draft' => null];
    $state = json_decode($raw, true);
    if (!is_array($state) || ($state['version'] ?? null) !== 1 || !is_int($state['revision'] ?? null) ||
        $state['revision'] < 1 || !array_key_exists('draft', $state) ||
        ($state['draft'] !== null && !is_array($state['draft']))) {
        throw new ProductionUpdateFailure('read_repository_source', 'setup_state_invalid');
    }
    return $state;
}

function productionSourceCurrentAnchor(string $directory): ?array
{
    $state = productionReadProvision($directory);
    $source = releaseEvidenceSelectSource($state, '');
    if (isset($state['activation']) || $source['repositoryId'] < 1 ||
        $source['repositoryId'] !== ($state['activeRepositoryId'] ?? null)) return null;
    return productionProvisionActiveConnection($state);
}

function productionSourcePreviousStatus(string $directory): ?array
{
    try {
        $state = productionReadProvision($directory);
        $profile = $state['previousProfile'] ?? null;
        if (!is_string($profile) || !productionProfile($profile)) return null;
        $saved = $state['previousConnection'] ?? null;
        $connection = is_array($saved) ? productionProvisionConnection($saved) : null;
    } catch (ProductionUpdateFailure $error) {
        return ['status' => 'unavailable', 'failure' => $error->result()];
    }
    $expiresAt = is_int($state['previousRetainUntil'] ?? null) ? $state['previousRetainUntil'] : null;
    $recorded = $connection !== null && $connection['profile'] === $profile &&
        $connection['revision'] <= ($state['revision'] ?? 0);
    $status = match (true) {
        isset($state['activation']) => 'pending',
        $expiresAt !== null && $expiresAt <= time() => 'expired',
        $recorded && $expiresAt !== null => 'recorded',
        default => 'unverified',
    };
    return ['status' => $status, 'expiresAt' => $expiresAt] + ($recorded
        ? array_intersect_key($connection, array_flip(['repository', 'repositoryId', 'connectionSha', 'runId', 'attempt']))
        : []);
}

function productionReadCurrentSource(string $directory): array
{
    $raw = productionVaultRead('repository-source-current.json', false, $directory);
    if ($raw === '') return [];
    $record = json_decode($raw, true);
    if (!is_array($record) || ($record['version'] ?? null) !== 1 ||
        !is_array($record['anchor'] ?? null) || !is_array($record['app'] ?? null) ||
        !is_string($record['repository']['owner'] ?? null) ||
        !in_array($record['repository']['visibility'] ?? null, ['public', 'private'], true) ||
        ($record['repository']['repository'] ?? null) !== ($record['anchor']['repository'] ?? null) ||
        ($record['repository']['repositoryId'] ?? null) !== ($record['anchor']['repositoryId'] ?? null) ||
        !is_string($record['mainSha'] ?? null) || !productionSha($record['mainSha']) ||
        !is_int($record['checkedAt'] ?? null) || $record['checkedAt'] < 1 || $record['checkedAt'] > time()) {
        throw new ProductionUpdateFailure('read_repository_source', 'setup_state_invalid');
    }
    return $record;
}

function productionSourceCurrentStatus(string $vault, string $directory): array
{
    try {
        $anchor = productionSourceCurrentAnchor($directory);
        $saved = productionReadCurrentSource($directory);
    } catch (ProductionUpdateFailure $error) {
        return ['status' => 'unavailable', 'failure' => $error->result()];
    }
    if ($anchor === null) return ['status' => 'missing'];
    $connection = array_intersect_key($anchor, array_flip(['repository', 'connectionSha', 'runId', 'attempt']));
    if ($saved === [] || $saved['anchor'] !== $anchor)
        return ['status' => $saved === [] ? 'unverified' : 'stale'] + $connection;
    try {
        $ref = productionSourceAppReference(productionAppCatalogCredentials('active', '', $vault));
        $fresh = !isset($saved['invalidatedAt']) && $ref === $saved['app'] &&
            $saved['checkedAt'] + PRODUCTION_CANDIDATE_TTL > time();
    } catch (ProductionUpdateFailure) {
        $fresh = false;
    }
    return ['status' => $fresh ? 'verified' : 'stale',
        'owner' => $saved['repository']['owner'], 'visibility' => $saved['repository']['visibility'],
        'mainSha' => $saved['mainSha'], 'checkedAt' => $saved['checkedAt']] + $connection;
}

function productionVerifyCurrentSource(string $actor, string $operationId, ?callable $request = null,
    string $vault = PRODUCTION_UPDATE_VAULT, string $directory = PRODUCTION_UPDATE_STATE): array
{
    if (!preg_match('/^[a-f0-9]{24}$/D', $actor) || !preg_match('/^[a-f0-9]{32}$/D', $operationId))
        throw new ProductionUpdateFailure('verify_current_source', 'invalid_repository', 422);
    $anchor = productionSourceCurrentAnchor($directory);
    if ($anchor === null)
        throw new ProductionUpdateFailure('verify_current_source', 'current_source_missing', 409);

    $request ??= 'productionAppRequest';
    $credentials = productionAppCatalogCredentials('active', $actor, $vault);
    $reference = productionSourceAppReference($credentials);
    $saved = productionReadCurrentSource($directory);
    if (($saved['operationId'] ?? null) === $operationId && ($saved['actor'] ?? null) === $actor &&
        $saved['anchor'] === $anchor && $saved['app'] === $reference && !isset($saved['invalidatedAt'])) {
        return productionSourceStatus($actor, $vault, $directory);
    }

    $repositoryId = (int) $anchor['repositoryId'];
    $observation = productionAppRepositoryCatalog('active', $actor, 1, $repositoryId, $request, $vault);
    $repository = $observation['repository'];
    $recorded = releaseEvidenceSelectSource(productionReadProvision($directory), '');
    $matches = $repository['repository'] === $anchor['repository'] &&
        ($repository['visibility'] === 'public') === productionPublicProfile($anchor['profile']) &&
        (!isset($recorded['ownerId']) || ((string) $recorded['ownerId'] === $repository['ownerId'] &&
            $recorded['ownerType'] === $repository['ownerType'] && $recorded['visibility'] === $repository['visibility'])) &&
        isset($observation['selection']) &&
        $observation['selection'] === productionSourceSelection($reference, $observation) &&
        !in_array(false, $observation['checks'], true);
    if ($matches) {
        $token = productionAppToken($credentials, ['actions_variables' => 'read'], $request, $repositoryId);
        $api = static fn (string $step, string $method, string $path): array => $request($step, $token, $method, $path);
        $matches = productionActivationValue($api, productionRepoPath($anchor['repository'])) === $anchor['profile'];
    }

    $appLock = productionLock('github-app', $vault);
    $provisionLock = null;
    try {
        $provisionLock = productionLock('provision', $directory);
        if (productionSourceCurrentAnchor($directory) !== $anchor ||
            productionSourceAppReference(productionAppCatalogCredentials('active', $actor, $vault)) !== $reference) {
            throw new ProductionUpdateFailure('verify_current_source', 'source_selection_changed', 409);
        }
        $latest = productionReadCurrentSource($directory);
        if (!$matches) {
            if ($latest !== [] && $latest === $saved && $latest['anchor'] === $anchor) {
                $latest['invalidatedAt'] = time();
                productionWrite($directory . '/repository-source-current.json', $latest);
            }
            throw new ProductionUpdateFailure('verify_current_source', 'current_source_mismatch', 409);
        }
        if (($latest['checkedAt'] ?? 0) > $observation['checkedAt'])
            throw new ProductionUpdateFailure('verify_current_source', 'source_selection_changed', 409);
        productionWrite($directory . '/repository-source-current.json', [
            'version' => 1, 'actor' => $actor, 'operationId' => $operationId,
            'anchor' => $anchor, 'app' => $reference, 'repository' => $repository,
            'mainSha' => $observation['mainSha'], 'checkedAt' => $observation['checkedAt'],
        ]);
        return productionSourceStatus($actor, $vault, $directory);
    } finally {
        if ($provisionLock) fclose($provisionLock);
        fclose($appLock);
    }
}

function productionReadSourceTransition(string $actor, string $directory): array
{
    $raw = productionVaultRead('repository-transition-' . $actor . '.json', false, $directory);
    if ($raw === '') return [];
    $record = json_decode($raw, true);
    if (!is_array($record) || ($record['version'] ?? null) !== 1 ||
        !is_int($record['revision'] ?? null) || !is_int($record['checkedAt'] ?? null) ||
        !is_string($record['currentDigest'] ?? null) || !is_array($record['evidence'] ?? null)) {
        throw new ProductionUpdateFailure('prepare_repository_transition', 'setup_state_invalid');
    }
    return $record;
}

function productionSourceCurrentDigest(array $current): string
{
    return hash('sha256', json_encode($current, JSON_THROW_ON_ERROR));
}

function productionSetupSourceIdentity(array $repository): array
{
    return ['repository' => $repository['repository'], 'repositoryId' => (int) $repository['repositoryId'],
        'visibility' => $repository['visibility'], 'ownerId' => (int) $repository['ownerId'], 'ownerType' => $repository['ownerType']];
}

function productionSourceActionsReceiptMatches(mixed $receipt, array $target): bool
{
    $repositoryId = (int) ($target['repository']['repositoryId'] ?? 0);
    $mainSha = $target['mainSha'] ?? null;
    return $repositoryId > 0 && is_string($mainSha) && productionSha($mainSha) &&
        is_array($receipt) && ($receipt['status'] ?? null) === 'verified' &&
        is_int($receipt['runId'] ?? null) && $receipt['runId'] > 0 && ($receipt['attempt'] ?? null) === 1 &&
        ($receipt['repositoryId'] ?? null) === $repositoryId && ($receipt['mainSha'] ?? null) === $mainSha;
}

function productionSourceTransitionStatus(string $actor, array $status, string $vault, string $directory): ?array
{
    $record = productionReadSourceTransition($actor, $directory);
    if ($record === []) return null;
    $current = $status['current']['status'] === 'verified' ? productionReadCurrentSource($directory) : [];
    $stale = $current === [] || !$status['draft'] || $status['draft']['stale'] ||
        $status['revision'] !== $record['revision'] ||
        productionSourceCurrentDigest($current) !== $record['currentDigest'] ||
        $record['checkedAt'] + PRODUCTION_CANDIDATE_TTL <= time();
    $draft = $status['draft'];
    $activeApp = ($draft['source'] ?? null) === 'active';
    $needsApproval = $draft !== null && (int) $draft['repository']['repositoryId'] !== PRODUCTION_REPOSITORY_ID;
    $status = $record['evidence'] + ['checkedAt' => $record['checkedAt'], 'stale' => $stale];
    if ($needsApproval) $status['gitSshRequired'] = true;
    if (!$stale && $needsApproval)
        $status['sourceApproval'] = productionRepositoryApproval($draft['repository'], $draft['mainSha'], $draft, $vault);
    if (is_int($record['connection']['checkedAt'] ?? null)) {
        $status['connectionCheckedAt'] = $record['connection']['checkedAt'];
        $status['releasePolicyReason'] = $record['connection']['releasePolicyReason'] ?? null;
        if (!$stale && ($status['sourceApproval']['status'] ?? null) === 'verified' &&
            $record['connection']['checkedAt'] + PRODUCTION_CANDIDATE_TTL > time() &&
            isset($record['connection']['ssh'])) {
            $status['gitSsh'] = $record['connection']['ssh'];
            $status['canCheckActions'] = true;
            if (is_array($record['actions'] ?? null)) {
                $status['actions'] = array_intersect_key($record['actions'], array_flip(['status', 'runId', 'attempt']));
                if (($status['actions']['status'] ?? null) === 'verified' &&
                    !productionSourceActionsReceiptMatches($record['actions'], $draft)) {
                    $status['actions']['status'] = 'unverified';
                }
            }
        }
        $status['canStage'] = !$stale && $activeApp &&
            $status['releasePolicyReason'] === null &&
            (!$needsApproval || (array_key_exists('releasePolicyReason', $record['connection']) &&
                ($status['actions']['status'] ?? null) === 'verified')) &&
            ($record['connection']['checkedAt'] + PRODUCTION_CANDIDATE_TTL > time());
        if ($status['canStage']) {
            $state = productionReadProvision($directory);
            $identity = productionSetupSourceIdentity($draft['repository']);
            if ($identity['repositoryId'] !== ($state['activeRepositoryId'] ?? null)) {
                $restore = productionRestorableProfile($state, time(), $identity);
                if ($restore !== null) $status['restoreRevision'] = $restore['revision'];
            }
        }
    }
    return $status;
}

// Rebuild the reviewed selection under the provision lock. The Admin request
// supplies only the draft revision; it cannot supply GitHub identity or evidence.
function productionVerifiedSetupSource(array $selection, array $provision, callable $observeRuntime,
    string $vault, string $directory): array
{
    $actor = $selection['actor'];
    $step = 'check_source_destination';
    $draft = productionReadSourceDraft($actor, $directory);
    $target = $draft['draft'];
    $current = productionReadCurrentSource($directory);
    $transition = productionReadSourceTransition($actor, $directory);
    $evidence = $transition['evidence'] ?? [];
    $anchor = productionProvisionActiveConnection($provision);
    $now = time();
    if ($target === null || $draft['revision'] !== $selection['revision'] ||
        ($transition['revision'] ?? null) !== $draft['revision'] ||
        $anchor === null || ($current['anchor'] ?? null) !== $anchor || isset($current['invalidatedAt']) ||
        ($transition['currentDigest'] ?? null) !== productionSourceCurrentDigest($current) ||
        ($evidence['githubChecksPassed'] ?? null) !== true ||
        !in_array($evidence['history'] ?? null, ['identical', 'ancestor'], true) ||
        ($evidence['targetSha'] ?? null) !== $target['mainSha'] ||
        !is_string($evidence['runtimeSha'] ?? null) || !productionSha($evidence['runtimeSha'])) {
        throw new ProductionUpdateFailure($step, 'source_transition_requires_check', 409);
    }
    foreach ([$target['checkedAt'], $current['checkedAt'], $transition['checkedAt'], $transition['connection']['checkedAt'] ?? null] as $checkedAt) {
        if (!is_int($checkedAt) || $checkedAt < 1 || $checkedAt > $now || $checkedAt + PRODUCTION_CANDIDATE_TTL <= $now)
            throw new ProductionUpdateFailure($step, 'source_transition_requires_check', 409);
    }
    if (isset($transition['connection']['releasePolicyReason']))
        throw new ProductionUpdateFailure('verify_repository', $transition['connection']['releasePolicyReason'], 409);
    if ($target['source'] !== 'active')
        throw new ProductionUpdateFailure($step, 'github_app_installation_mismatch', 409);
    $app = productionSourceAppReference(productionAppCatalogCredentials('active', $actor, $vault));
    $digest = hash('sha256', json_encode([$target, $transition], JSON_THROW_ON_ERROR));
    if ($app !== $target['app'] || $app !== $current['app'] ||
        (isset($selection['digest']) && $selection['digest'] !== $digest) ||
        productionSourceRuntimeSha($observeRuntime) !== $evidence['runtimeSha']) {
        throw new ProductionUpdateFailure($step, 'source_selection_changed', 409);
    }
    $repository = $target['repository'];
    if ((int) $repository['repositoryId'] !== PRODUCTION_REPOSITORY_ID) {
        if (productionRepositoryApproval($repository, $target['mainSha'], $app, $vault)['status'] !== 'verified')
            throw new ProductionUpdateFailure('verify_repository', 'source_approval_required', 409);
        $ssh = $transition['connection']['ssh'] ?? [];
        if (!is_int($ssh['keyId'] ?? null) || $ssh['keyId'] < 1 ||
            !is_string($ssh['fingerprint'] ?? null) || !preg_match('~^SHA256:[A-Za-z0-9+/]{43}$~D', $ssh['fingerprint'])) {
            throw new ProductionUpdateFailure('check_git_origin', 'source_ssh_credentials_missing', 409);
        }
        if (!array_key_exists('releasePolicyReason', $transition['connection']) ||
            !productionSourceActionsReceiptMatches($transition['actions'] ?? null, $target)) {
            throw new ProductionUpdateFailure('check_source_actions', 'source_workflow_unverified', 409);
        }
    }
    $identity = productionSetupSourceIdentity($repository);
    return ['identity' => $identity, 'sha' => $target['mainSha'], 'anchor' => $anchor,
        'activeIdentity' => releaseEvidenceSelectSource($provision, ''), 'app' => $app,
        'connectionActor' => ['id' => $transition['actions']['botId'] ?? null,
            'login' => $transition['actions']['botLogin'] ?? null, 'type' => 'Bot'],
        'selection' => ['actor' => $actor, 'revision' => $draft['revision'], 'digest' => $digest]];
}

function productionVerifiedSetupReadApi(array $source, string $vault, ?callable $request = null): callable
{
    return productionVerifiedSetupApi($source, $vault, 'read', $request);
}

function productionVerifiedSetupApi(array $source, string $vault, string $intent, ?callable $request = null): callable
{
    $identity = $source['identity'] ?? [];
    $repositoryId = $identity['repositoryId'] ?? null;
    $ownerId = $identity['ownerId'] ?? null;
    $repository = $identity['repository'] ?? null;
    $ownerType = $identity['ownerType'] ?? null;
    $visibility = $identity['visibility'] ?? null;
    if (!is_int($repositoryId) || $repositoryId < 1 || !is_int($ownerId) || $ownerId < 1 ||
        !is_string($repository) || !in_array($ownerType, ['User', 'Organization'], true) ||
        !in_array($visibility, ['public', 'private'], true)) {
        throw new ProductionUpdateFailure('verify_repository', 'source_selection_changed', 409);
    }
    $path = productionRepoPath($repository);
    $credentials = productionAppCredentials($vault);
    if ($credentials === [] || ($source['app'] ?? null) !== productionSourceAppReference($credentials)) {
        throw new ProductionUpdateFailure('verify_github_installation', 'github_app_installation_mismatch', 409);
    }
    $request ??= 'productionAppRequest';
    [, $installation] = productionAppInstallation($credentials, $request);
    $account = $installation['account'] ?? [];
    if (($account['id'] ?? null) !== $ownerId || ($account['type'] ?? null) !== $ownerType ||
        ($account['login'] ?? null) !== explode('/', $repository, 2)[0]) {
        throw new ProductionUpdateFailure('verify_github_installation', 'github_app_installation_mismatch', 409);
    }
    $permissions = match ($intent) {
        'read' => productionReleasePermissions('read') + ['actions_variables' => 'read'] +
            ($visibility === 'public' ? ['environments' => 'read'] : []),
        'dispatch' => productionReleasePermissions('write'),
        'activate' => ['actions_variables' => 'write'],
        default => throw new InvalidArgumentException('invalid_verified_setup_intent'),
    };
    $token = productionAppToken($credentials, $permissions, $request, $repositoryId);
    $canonicalPath = '/repositories/' . $repositoryId;
    return static function (string $step, string $method, string $resource, ?array $body = null) use (
        $request, $token, $canonicalPath, $path, $intent
    ): array {
        $allowed = match ($intent) {
            'read' => $method === 'GET' && $body === null &&
                ($resource === $canonicalPath || $resource === $path || str_starts_with($resource, $path . '/')),
            'dispatch' => $method === 'POST' && $resource === $path . '/actions/workflows/production-connection-check.yml/dispatches',
            'activate' => ($method === 'POST' && $resource === $path . '/actions/variables' &&
                ($body['name'] ?? null) === PRODUCTION_PROFILE_VARIABLE) ||
                ($method === 'PATCH' && $resource === $path . '/actions/variables/' . PRODUCTION_PROFILE_VARIABLE),
        };
        if (!$allowed) throw new ProductionUpdateFailure($step, 'github_permission_denied', 403);
        return $request($step, $token, $method, $resource, $body);
    };
}

function productionSourceHistory(string $runtimeSha, string $targetSha, string $repository, string $token,
    callable $request): string
{
    if ($runtimeSha === $targetSha) return 'identical';
    $path = productionRepoPath($repository) . '/compare/' . $runtimeSha . '...' . $targetSha . '?per_page=1';
    try {
        $comparison = $request('read_candidate_history', $token, 'GET', $path);
    } catch (ProductionUpdateFailure) {
        // A missing or inaccessible commit does not prove unrelated history.
        return 'unknown';
    }
    $mergeBase = $comparison['merge_base_commit']['sha'] ?? null;
    if (($comparison['base_commit']['sha'] ?? null) !== $runtimeSha ||
        !is_string($mergeBase) || !productionSha($mergeBase)) return 'unknown';
    return match ($comparison['status'] ?? null) {
        'ahead' => $mergeBase === $runtimeSha ? 'ancestor' : 'unknown',
        'behind' => $mergeBase === $targetSha ? 'behind' : 'unknown',
        'diverged' => $mergeBase !== $runtimeSha && $mergeBase !== $targetSha ? 'diverged' : 'unknown',
        default => 'unknown',
    };
}

function productionSourceRuntimeSha(callable $observeRuntime): ?string
{
    $evidence = $observeRuntime();
    $sha = $evidence['deployedSha'] ?? null;
    return ($evidence['state'] ?? null) === 'VERIFIED' && is_string($sha) && productionSha($sha) ? $sha : null;
}

function productionPrepareSourceTransition(string $actor, int $revision, string $operationId,
    callable $observeRuntime, ?callable $request = null, string $vault = PRODUCTION_UPDATE_VAULT,
    string $directory = PRODUCTION_UPDATE_STATE): array
{
    if (!preg_match('/^[a-f0-9]{24}$/D', $actor) || !preg_match('/^[a-f0-9]{32}$/D', $operationId) || $revision < 1)
        throw new ProductionUpdateFailure('prepare_repository_transition', 'invalid_repository', 422);
    $status = productionSourceStatus($actor, $vault, $directory);
    if (!$status['draft'] || $status['revision'] !== $revision)
        throw new ProductionUpdateFailure('prepare_repository_transition', 'source_draft_changed', 409);
    if ($status['current']['status'] !== 'verified')
        throw new ProductionUpdateFailure('prepare_repository_transition', 'current_source_requires_verification', 409);
    if ($status['draft']['stale'])
        throw new ProductionUpdateFailure('prepare_repository_transition', 'source_selection_changed', 409);

    $previous = productionReadSourceTransition($actor, $directory);
    $current = productionReadCurrentSource($directory);
    if ($current === [])
        throw new ProductionUpdateFailure('prepare_repository_transition', 'current_source_requires_verification', 409);
    $digest = productionSourceCurrentDigest($current);
    if (($previous['operationId'] ?? null) === $operationId) {
        if ($previous['revision'] !== $revision || $previous['currentDigest'] !== $digest || ($status['transition']['stale'] ?? true))
            throw new ProductionUpdateFailure('prepare_repository_transition', 'source_selection_changed', 409);
        return $status;
    }

    $state = productionReadSourceDraft($actor, $directory);
    if ($state['revision'] !== $revision || !$state['draft'])
        throw new ProductionUpdateFailure('prepare_repository_transition', 'source_draft_changed', 409);
    $target = $state['draft'];
    $request ??= 'productionAppRequest';
    $credentials = productionAppCatalogCredentials($target['source'], $actor, $vault);
    $reference = productionSourceAppReference($credentials);
    $id = (int) $target['repository']['repositoryId'];
    $observed = productionAppRepositoryCatalog($target['source'], $actor, 1, $id, $request, $vault);
    if ($reference !== $target['app'] || !isset($observed['selection']) ||
        $observed['selection'] !== productionSourceSelection($reference, $target) ||
        $observed['selection'] !== productionSourceSelection($reference, $observed)) {
        throw new ProductionUpdateFailure('prepare_repository_transition', 'source_selection_changed', 409);
    }

    $active = productionAppCatalogCredentials('active', $actor, $vault);
    $activeRef = productionSourceAppReference($active);
    if ($activeRef !== $current['app'])
        throw new ProductionUpdateFailure('prepare_repository_transition', 'source_selection_changed', 409);
    $activeToken = productionAppToken($active, ['actions_variables' => 'read'], $request, (int) $current['anchor']['repositoryId']);
    $activeApi = static fn (string $step, string $method, string $path): array => $request($step, $activeToken, $method, $path);
    if (productionActivationValue($activeApi, productionRepoPath($current['anchor']['repository'])) !== $current['anchor']['profile'])
        throw new ProductionUpdateFailure('prepare_repository_transition', 'current_source_mismatch', 409);

    $runtimeSha = productionSourceRuntimeSha($observeRuntime);
    $token = productionAppToken($credentials, ['contents' => 'read'], $request, $id);
    $history = $runtimeSha === null ? 'unknown' :
        productionSourceHistory($runtimeSha, $target['mainSha'], $target['repository']['repository'], $token, $request);
    $ref = $request('read_main', $token, 'GET', productionRepoPath($target['repository']['repository']) . '/git/ref/heads/main');
    if (($ref['ref'] ?? null) !== 'refs/heads/main' || ($ref['object']['sha'] ?? null) !== $target['mainSha'])
        throw new ProductionUpdateFailure('prepare_repository_transition', 'main_sha_changed', 409);

    $appLock = productionLock('github-app', $vault);
    $provisionLock = $deployLock = null;
    try {
        $provisionLock = productionLock('provision', $directory);
        $deployLock = productionLock('dispatch_deploy', $directory);
        if (productionReadSourceDraft($actor, $directory) !== $state ||
            productionSourceCurrentStatus($vault, $directory)['status'] !== 'verified' ||
            productionReadCurrentSource($directory) !== $current ||
            productionSourceAppReference(productionAppCatalogCredentials($target['source'], $actor, $vault)) !== $reference ||
            ($runtimeSha !== null && productionSourceRuntimeSha($observeRuntime) !== $runtimeSha)) {
            throw new ProductionUpdateFailure('prepare_repository_transition', 'source_selection_changed', 409);
        }
        if (productionReadSourceTransition($actor, $directory) !== $previous)
            throw new ProductionUpdateFailure('prepare_repository_transition', 'source_draft_changed', 409);

        $record = ['version' => 1, 'revision' => $revision, 'operationId' => $operationId,
            'currentDigest' => $digest, 'checkedAt' => time(), 'evidence' => [
                'runtimeSha' => $runtimeSha, 'targetSha' => $target['mainSha'], 'history' => $history,
                'githubChecksPassed' => !in_array(false, $target['checks'], true),
            ]];
        productionWrite($directory . '/repository-transition-' . $actor . '.json', $record);
        return productionSourceStatus($actor, $vault, $directory);
    } finally {
        if ($deployLock) fclose($deployLock);
        if ($provisionLock) fclose($provisionLock);
        fclose($appLock);
    }
}

function productionCheckSourceDestination(string $actor, int $revision, string $operationId,
    callable $observeRuntime, ?callable $request = null, ?callable $verifyOrigin = null,
    string $vault = PRODUCTION_UPDATE_VAULT, string $directory = PRODUCTION_UPDATE_STATE, ?callable $runGit = null): array
{
    if (!preg_match('/^[a-f0-9]{24}$/D', $actor) || !preg_match('/^[a-f0-9]{32}$/D', $operationId) || $revision < 1)
        throw new ProductionUpdateFailure('check_source_destination', 'invalid_repository', 422);
    $status = productionSourceStatus($actor, $vault, $directory);
    $state = productionReadSourceDraft($actor, $directory);
    $record = productionReadSourceTransition($actor, $directory);
    $current = productionReadCurrentSource($directory);
    $target = $state['draft'];
    $transition = $status['transition'] ?? null;
    if (!$target || $state['revision'] !== $revision || $status['revision'] !== $revision ||
        !$transition || $transition['stale'] || $status['current']['status'] !== 'verified' ||
        ($record['revision'] ?? null) !== $revision || productionSourceCurrentDigest($current) !== $record['currentDigest'] ||
        !$transition['githubChecksPassed'] || !in_array($transition['history'], ['identical', 'ancestor'], true) ||
        !is_string($transition['runtimeSha']) || !productionSha($transition['runtimeSha']) ||
        ($record['evidence']['targetSha'] ?? null) !== $target['mainSha']) {
        throw new ProductionUpdateFailure('check_source_destination', 'source_transition_requires_check', 409);
    }
    $targetId = (int) $target['repository']['repositoryId'];
    $separateKey = $targetId !== PRODUCTION_REPOSITORY_ID;
    if (($record['connection']['operationId'] ?? null) === $operationId &&
        (!$separateKey || isset($record['connection']['ssh']) || ($transition['sourceApproval']['status'] ?? null) !== 'verified'))
        return $status;

    $request ??= 'productionAppRequest';
    $verifyOrigin ??= 'productionVerifyOrigin';
    $credentials = productionAppCatalogCredentials($target['source'], $actor, $vault);
    $reference = productionSourceAppReference($credentials);
    $targetRepo = $target['repository']['repository'];
    $observation = productionAppRepositoryCatalog($target['source'], $actor, 1, $targetId, $request, $vault);
    if ($reference !== $target['app'] || !isset($observation['selection']) ||
        $observation['selection'] !== productionSourceSelection($reference, $target)) {
        throw new ProductionUpdateFailure('check_source_destination', 'source_selection_changed', 409);
    }

    $active = productionAppCatalogCredentials('active', $actor, $vault);
    if (productionSourceAppReference($active) !== $current['app'])
        throw new ProductionUpdateFailure('check_source_destination', 'source_selection_changed', 409);
    $activePath = productionRepoPath($current['anchor']['repository']);
    $targetPath = productionRepoPath($targetRepo);
    $activeToken = productionAppToken($active, ['actions' => 'read', 'actions_variables' => 'read'], $request,
        (int) $current['anchor']['repositoryId']);
    $activeApi = static fn (string $step, string $method, string $path): array => $request($step, $activeToken, $method, $path);
    if (productionActivationValue($activeApi, $activePath) !== $current['anchor']['profile'])
        throw new ProductionUpdateFailure('check_source_destination', 'current_source_mismatch', 409);
    if (productionReleaseBusy($activeApi, $activePath, true))
        throw new ProductionUpdateFailure('check_source_destination', 'operation_in_progress', 409);

    $targetToken = productionAppToken($credentials, ['actions' => 'read', 'contents' => 'read'], $request, $targetId);
    $targetApi = static fn (string $step, string $method, string $path): array => $request($step, $targetToken, $method, $path);
    if ($targetPath !== $activePath && productionReleaseBusy($targetApi, $targetPath, true))
        throw new ProductionUpdateFailure('check_source_destination', 'operation_in_progress', 409);
    if (productionSourceRuntimeSha($observeRuntime) !== $transition['runtimeSha'])
        throw new ProductionUpdateFailure('check_source_destination', 'source_selection_changed', 409);

    $ssh = null;
    if (!$separateKey) {
        $verifyOrigin($target['mainSha'], $targetRepo);
    } elseif (($observation['sourceApproval']['status'] ?? null) === 'verified') {
        $token = productionAppToken($credentials, ['administration' => 'read'], $request, $targetId);
        $keyApi = static fn (string $step, string $method, string $path): array => $request($step, $token, $method, $path);
        $ssh = productionVerifySourceGit($target['mainSha'], $targetRepo, $targetId, $keyApi, $vault, $runGit);
    }
    $ref = $targetApi('read_main', 'GET', $targetPath . '/git/ref/heads/main');
    if (($ref['ref'] ?? null) !== 'refs/heads/main' || ($ref['object']['sha'] ?? null) !== $target['mainSha'])
        throw new ProductionUpdateFailure('check_source_destination', 'main_sha_changed', 409);

    $releasePolicyReason = $observation['releasePolicyReason'] ?? null;
    if ($ssh !== null && $releasePolicyReason === 'repository_id_mismatch') {
        // The catalog uses the legacy repository policy until exact source approval and read-only SSH have passed.
        $identity = $targetApi('verify_repository', 'GET', '/repositories/' . $targetId);
        productionRequireRepository($identity, $targetRepo, source: productionSetupSourceIdentity($target['repository']));
        try {
            $token = productionAppToken($credentials, ['actions_variables' => 'read'], $request, $targetId);
            $scopeApi = static fn (string $step, string $method, string $path): array => $request($step, $token, $method, $path);
            productionRequireConnectionScope($scopeApi, $targetPath, $targetId);
            $releasePolicyReason = null;
        } catch (ProductionUpdateFailure $error) {
            if ($error->reason !== 'source_workflow_unverified' && !in_array($error->getCode(), [403, 404], true)) throw $error;
            $releasePolicyReason = 'source_workflow_unverified';
        }
    }

    $appLock = productionLock('github-app', $vault);
    $provisionLock = $deployLock = null;
    try {
        $provisionLock = productionLock('provision', $directory);
        $deployLock = productionLock('dispatch_deploy', $directory);
        if (productionReadSourceDraft($actor, $directory) !== $state ||
            productionReadSourceTransition($actor, $directory) !== $record ||
            productionReadCurrentSource($directory) !== $current ||
            productionSourceCurrentStatus($vault, $directory)['status'] !== 'verified' ||
            productionSourceAppReference(productionAppCatalogCredentials($target['source'], $actor, $vault)) !== $reference ||
            productionSourceRuntimeSha($observeRuntime) !== $transition['runtimeSha'] ||
            $record['checkedAt'] + PRODUCTION_CANDIDATE_TTL <= time() ||
            $target['checkedAt'] + PRODUCTION_CANDIDATE_TTL <= time()) {
            throw new ProductionUpdateFailure('check_source_destination', 'source_selection_changed', 409);
        }
        $record['connection'] = ['operationId' => $operationId, 'checkedAt' => time(),
            'releasePolicyReason' => $releasePolicyReason];
        if ($ssh !== null) {
            if (productionRepositoryApproval($target['repository'], $target['mainSha'], $reference, $vault)['status'] !== 'verified')
                throw new ProductionUpdateFailure('verify_repository', 'source_approval_required', 409);
            $record['connection']['ssh'] = $ssh;
        }
        productionWrite($directory . '/repository-transition-' . $actor . '.json', $record);
        return productionSourceStatus($actor, $vault, $directory);
    } finally {
        if ($deployLock) fclose($deployLock);
        if ($provisionLock) fclose($provisionLock);
        fclose($appLock);
    }
}

function productionSourceActionsResult(array $check, array $target, callable $api, string $path): array
{
    $sha = $target['mainSha'];
    $title = 'Destination check ' . $check['dispatchId'] . ' ' . $sha;
    try {
        $runs = isset($check['runId']) ? [$api('check_source_actions', 'GET', $path . '/actions/runs/' . $check['runId'])] :
            productionSetupRuns($api, $path, PRODUCTION_SOURCE_WORKFLOW, '&head_sha=' . $sha);
    } catch (ProductionUpdateFailure $error) {
        if ($error->getCode() === 404) return array_replace($check, ['status' => 'unverified']);
        throw $error;
    }
    $matches = array_values(array_filter($runs, static fn ($run) =>
        is_array($run) && ($run['display_title'] ?? null) === $title && ($run['actor']['id'] ?? null) === $check['botId']));
    if ($matches === [] && !isset($check['runId'])) return $check;

    $run = $matches[0] ?? [];
    $id = (int) $target['repository']['repositoryId'];
    if (count($matches) !== 1 || !is_int($run['id'] ?? null) || $run['id'] < 1 ||
        (isset($check['runId']) && $run['id'] !== $check['runId']) ||
        ($run['run_attempt'] ?? null) !== 1 || ($run['head_sha'] ?? null) !== $sha ||
        ($run['repository']['id'] ?? null) !== $id || ($run['head_repository']['id'] ?? null) !== $id ||
        ($run['repository']['full_name'] ?? null) !== $target['repository']['repository'] ||
        ($run['event'] ?? null) !== 'workflow_dispatch' || ($run['head_branch'] ?? null) !== 'main' ||
        ($run['actor']['login'] ?? null) !== $check['botLogin'] || ($run['actor']['type'] ?? null) !== 'Bot' ||
        ($run['path'] ?? null) !== '.github/workflows/' . PRODUCTION_SOURCE_WORKFLOW . '.yml' ||
        !is_string($run['created_at'] ?? null) || strtotime($run['created_at']) < $check['requestedAt'] - 60) {
        return array_replace($check, ['status' => 'unverified']);
    }

    $check = array_replace($check, ['runId' => $run['id'], 'attempt' => 1]);
    $status = $run['status'] ?? null;
    if ($status !== 'completed') {
        $status = match ($status) {
            'queued', 'waiting', 'requested', 'pending' => 'queued',
            'in_progress' => 'running',
            default => 'unverified',
        };
        return array_replace($check, ['status' => $status]);
    }
    if (($run['conclusion'] ?? null) !== 'success') return array_replace($check, ['status' => 'failed']);
    try {
        $jobs = $api('check_source_actions', 'GET', $path . '/actions/runs/' . $run['id'] . '/attempts/1/jobs?per_page=2');
    } catch (ProductionUpdateFailure $error) {
        if ($error->getCode() === 404) return array_replace($check, ['status' => 'unverified']);
        throw $error;
    }
    $job = $jobs['jobs'][0] ?? [];
    $steps = is_array($job['steps'] ?? null) ? $job['steps'] : [];
    $verified = ($jobs['total_count'] ?? null) === 1 && is_array($jobs['jobs'] ?? null) && count($jobs['jobs']) === 1 &&
        ($job['run_id'] ?? null) === $run['id'] && ($job['run_attempt'] ?? null) === 1 &&
        ($job['head_sha'] ?? null) === $sha &&
        ($job['name'] ?? null) === 'Verify destination repository' && ($job['labels'] ?? null) === ['ubuntu-24.04'] &&
        ($job['status'] ?? null) === 'completed' && ($job['conclusion'] ?? null) === 'success' &&
        count(array_filter($steps, static fn ($step) => is_array($step) && ($step['name'] ?? null) === 'Verify exact repository and main' &&
            ($step['status'] ?? null) === 'completed' && ($step['conclusion'] ?? null) === 'success')) === 1;
    if (!$verified) return array_replace($check, ['status' => 'unverified']);
    return array_replace($check, ['status' => 'verified', 'repositoryId' => $id, 'mainSha' => $sha]);
}

function productionCheckSourceActions(string $actor, int $revision, string $operationId, ?callable $request = null,
    string $vault = PRODUCTION_UPDATE_VAULT, string $directory = PRODUCTION_UPDATE_STATE): array
{
    $step = 'check_source_actions';
    if (!preg_match('/^[a-f0-9]{24}$/D', $actor) || !preg_match('/^[a-f0-9]{32}$/D', $operationId) || $revision < 1)
        throw new ProductionUpdateFailure($step, 'invalid_repository', 422);
    $request ??= 'productionAppRequest';
    $appLock = productionLock('github-app', $vault);
    $lock = null;
    try {
        $lock = productionLock('provision', $directory);
        $status = productionSourceStatus($actor, $vault, $directory);
        $transition = $status['transition'] ?? [];
        if ($status['revision'] !== $revision || !isset($transition['connectionCheckedAt']) || ($transition['stale'] ?? true))
            throw new ProductionUpdateFailure($step, 'source_transition_requires_check', 409);
        if (($transition['canCheckActions'] ?? false) !== true)
            throw new ProductionUpdateFailure($step, ($transition['sourceApproval']['status'] ?? null) === 'verified'
                ? 'source_ssh_credentials_missing' : 'source_approval_required', 409);

        $target = productionReadSourceDraft($actor, $directory)['draft'];
        $record = productionReadSourceTransition($actor, $directory);
        $repo = $target['repository'];
        $id = (int) $repo['repositoryId'];
        $sha = $target['mainSha'];
        $credentials = productionAppCatalogCredentials($target['source'], $actor, $vault);
        $reference = productionSourceAppReference($credentials);
        $observed = productionAppRepositoryCatalog($target['source'], $actor, 1, $id, $request, $vault);
        if ($reference !== $target['app'] || ($observed['selection'] ?? null) !== productionSourceSelection($reference, $target))
            throw new ProductionUpdateFailure($step, 'source_selection_changed', 409);

        $path = productionRepoPath($repo['repository']);
        $workflowPath = '.github/workflows/' . PRODUCTION_SOURCE_WORKFLOW . '.yml';
        $token = productionAppToken($credentials, ['actions' => 'read', 'contents' => 'read'], $request, $id);
        $api = static fn (string $label, string $method, string $url): array => $request($label, $token, $method, $url);
        try {
            $file = $api($step, 'GET', $path . '/contents/' . $workflowPath . '?ref=' . $sha);
        } catch (ProductionUpdateFailure $error) {
            if ($error->getCode() === 404) throw new ProductionUpdateFailure($step, 'source_workflow_unverified', 409);
            throw $error;
        }
        $bytes = ($file['encoding'] ?? null) === 'base64' && is_string($file['content'] ?? null)
            ? base64_decode($file['content'], true) : false;
        if (($file['type'] ?? null) !== 'file' || ($file['path'] ?? null) !== $workflowPath ||
            $bytes === false || hash('sha256', $bytes) !== PRODUCTION_SOURCE_WORKFLOW_SHA256) {
            throw new ProductionUpdateFailure($step, 'source_workflow_unverified', 409);
        }

        $journal = $directory . '/repository-transition-' . $actor . '.json';
        $check = $record['actions'] ?? null;
        if ($check === null) {
            [$app] = productionAppInstallation($credentials, $request);
            $bot = productionAppBot($app, $token, $request);
            $dispatchToken = productionAppToken($credentials, ['actions' => 'write'], $request, $id);
            if (productionSetupMainSha($api, $path, true) !== $sha)
                throw new ProductionUpdateFailure($step, 'main_sha_changed', 409);
            if (productionRepositoryApproval($repo, $sha, $credentials, $vault)['status'] !== 'verified')
                throw new ProductionUpdateFailure($step, 'source_approval_required', 409);

            $check = $bot + ['requestId' => $operationId, 'dispatchId' => bin2hex(random_bytes(16)),
                'requestedAt' => time(), 'status' => 'unconfirmed'];
            $record['actions'] = $check;
            productionWrite($journal, $record);
            try {
                $request($step, $dispatchToken, 'POST', $path . '/actions/workflows/' . PRODUCTION_SOURCE_WORKFLOW . '.yml/dispatches',
                    ['ref' => 'main', 'inputs' => ['repository_id' => (string) $id, 'sha' => $sha, 'operation_id' => $check['dispatchId']]]);
                $check['status'] = 'queued';
            } catch (ProductionUpdateFailure $error) {
                if (in_array($error->getCode(), [401, 403, 404, 409, 422, 429], true)) {
                    $check['status'] = 'failed';
                    $record['actions'] = $check;
                    productionWrite($journal, $record);
                    throw $error;
                }
            }
        } else {
            $check = productionSourceActionsResult($check, $target, $api, $path);
            if (productionSetupMainSha($api, $path, true) !== $sha)
                throw new ProductionUpdateFailure($step, 'main_sha_changed', 409);
        }
        $record['actions'] = $check;
        productionWrite($journal, $record);
        return productionSourceStatus($actor, $vault, $directory);
    } finally {
        if ($lock) fclose($lock);
        fclose($appLock);
    }
}

function productionSourceStatus(string $actor, string $vault = PRODUCTION_UPDATE_VAULT,
    string $directory = PRODUCTION_UPDATE_STATE): array
{
    $state = productionReadSourceDraft($actor, $directory);
    $draft = $state['draft'];
    $status = ['revision' => $state['revision'], 'draft' => null, 'current' => productionSourceCurrentStatus($vault, $directory)];
    $previous = productionSourcePreviousStatus($directory);
    if ($previous !== null) $status['previous'] = $previous;
    if ($draft === null) return $status;

    $stale = ($draft['checkedAt'] ?? 0) + PRODUCTION_CANDIDATE_TTL <= time();
    try {
        $app = productionAppCatalogCredentials($draft['source'], $actor, $vault);
        $stale = $stale || productionSourceAppReference($app) !== $draft['app'];
    } catch (ProductionUpdateFailure) {
        $stale = true;
    }
    $public = array_intersect_key($draft, array_flip(['source', 'repository', 'mainSha', 'checks', 'checkedAt']));
    $public['appId'] = $draft['app']['appId'];
    $public['installationId'] = $draft['app']['installationId'];
    $public['stale'] = $stale;
    $status['draft'] = $public;
    $transition = productionSourceTransitionStatus($actor, $status, $vault, $directory);
    if ($transition !== null) $status['transition'] = $transition;
    return $status;
}

function productionSourceDraftRetry(array $state, array $input): bool
{
    if (($state['operationId'] ?? null) === $input['operationId']) {
        if (($state['input'] ?? null) !== $input)
            throw new ProductionUpdateFailure('save_repository_source', 'source_draft_changed', 409);
        return true;
    }
    if ($state['revision'] !== $input['revision'])
        throw new ProductionUpdateFailure('save_repository_source', 'source_draft_changed', 409);
    return false;
}

function productionSourceDraft(string $actor, array $input, ?callable $request = null,
    string $vault = PRODUCTION_UPDATE_VAULT, string $directory = PRODUCTION_UPDATE_STATE): array
{
    if (!in_array($input['action'] ?? null, ['save', 'discard'], true))
        throw new ProductionUpdateFailure('save_repository_source', 'invalid_repository', 422);
    $state = productionReadSourceDraft($actor, $directory);
    if (productionSourceDraftRetry($state, $input)) return productionSourceStatus($actor, $vault, $directory);
    $draft = null;
    $reference = null;
    if ($input['action'] === 'save') {
        $reference = productionSourceAppReference(productionAppCatalogCredentials($input['source'], $actor, $vault));
        $observation = productionAppRepositoryCatalog($input['source'], $actor, 1, $input['repositoryId'], $request, $vault);
        if (($observation['selection'] ?? null) !== $input['selection'] ||
            productionSourceSelection($reference, $observation) !== $input['selection']) {
            throw new ProductionUpdateFailure('save_repository_source', 'source_selection_changed', 409);
        }
        $draft = array_intersect_key($observation, array_flip(['source', 'repository', 'mainSha', 'checks', 'checkedAt']));
        $draft['app'] = $reference;
        $draft['environment'] = $draft['repository']['visibility'] === 'public' ? PRODUCTION_PUBLIC_ENVIRONMENT : null;
    }

    // Follow the lock order used by GitHub App updates. Keep network reads outside these locks.
    $appLock = $reference === null ? null : productionLock('github-app', $vault);
    $provisionLock = null;
    try {
        $provisionLock = productionLock('provision', $directory);
        $state = productionReadSourceDraft($actor, $directory);
        if (!productionSourceDraftRetry($state, $input)) {
            if ($reference !== null && $reference !==
                productionSourceAppReference(productionAppCatalogCredentials($input['source'], $actor, $vault))) {
                throw new ProductionUpdateFailure('save_repository_source', 'source_selection_changed', 409);
            }
            productionWrite($directory . '/repository-source-' . $actor . '.json', [
                'version' => 1, 'revision' => $state['revision'] + 1, 'operationId' => $input['operationId'],
                'input' => $input, 'draft' => $draft,
            ]);
        }
        return productionSourceStatus($actor, $vault, $directory);
    } finally {
        if ($provisionLock) fclose($provisionLock);
        if ($appLock) fclose($appLock);
    }
}

function productionAppPublic(array $value): array
{
    return array_intersect_key($value, array_flip([
        'appId', 'installationId', 'keyFingerprint', 'botId', 'botLogin', 'repository', 'repositoryId', 'permissions', 'verifiedAt',
        'ownerId', 'ownerType', 'visibility', 'defaultBranch',
    ]));
}

function productionAppStatus(string $vault = PRODUCTION_UPDATE_VAULT): array
{
    $state = productionAppState($vault);
    $active = productionAppCredentials($vault, true);
    if ($active !== [] && !isset($active['keyFingerprint'])) {
        try { $active['keyFingerprint'] = productionAppValidate($active)['keyFingerprint']; }
        catch (ProductionUpdateFailure $error) { /* The form can replace an invalid legacy key. */ }
    }
    return ['revision' => $state['revision'], 'configured' => $active !== [], 'hasKey' => isset($active['privateKeyPem']),
        'active' => productionAppPublic($active), 'draft' => isset($state['draft']) ? productionAppPublic($state['draft']) : null,
        'canRestore' => isset($state['previous']), 'operationId' => $state['operationId'] ?? null,
        'action' => $state['action'] ?? null,
        'pending' => isset($state['pending']) ? array_intersect_key($state['pending'],
            array_flip(['operationId', 'action'])) : null];
}

function productionAppPublishIdentity(array $candidate, int $revision, ?callable $request = null): void
{
    $request ??= 'productionAppRequest';
    $token = productionAppToken($candidate, ['actions_variables' => 'write'], $request, $candidate['repositoryId']);
    $path = productionRepoPath($candidate['repository']) . '/actions/variables';
    $name = 'ISMD5_EDITOR_APP_IDENTITY';
    $value = json_encode(['repositoryId' => $candidate['repositoryId'], 'appId' => $candidate['appId'],
        'botId' => $candidate['botId'], 'botLogin' => $candidate['botLogin'], 'revision' => $revision], JSON_THROW_ON_ERROR);
    try {
        $request('apply_github_app', $token, 'GET', $path . '/' . $name);
        $exists = true;
    } catch (ProductionUpdateFailure $error) {
        if ($error->getCode() !== 404) throw $error;
        $exists = false;
    }
    $request('apply_github_app', $token, $exists ? 'PATCH' : 'POST',
        $path . ($exists ? '/' . $name : ''), ['name' => $name, 'value' => $value]);
    $observed = $request('apply_github_app', $token, 'GET', $path . '/' . $name);
    if (($observed['value'] ?? null) !== $value)
        throw new ProductionUpdateFailure('apply_github_app', 'activation_reconcile_required', 409);
}

function productionAppInitialize(string $vault): void
{
    $path = '';
    foreach (explode('/', trim($vault, '/')) as $part) {
        $path .= '/' . $part;
        if (is_link($path)) throw new ProductionUpdateFailure('initialize_vault', 'vault_unprotected');
        if (!file_exists($path) && !@mkdir($path, 0700)) {
            throw new ProductionUpdateFailure('initialize_vault', 'state_unwritable');
        }
        if (!is_dir($path)) throw new ProductionUpdateFailure('initialize_vault', 'vault_unprotected');
    }
    // Never change ownership or permissions of an existing, unexpected directory.
    productionVaultRead(PRODUCTION_APP_RECORD, false, $vault);
}

function productionAppOperation(string $action, array $input, ?callable $inspect = null,
    string $vault = PRODUCTION_UPDATE_VAULT, string $directory = PRODUCTION_UPDATE_STATE, ?callable $busy = null,
    ?callable $publish = null): array
{
    if (!in_array($action, ['save', 'test', 'apply', 'restore'], true) ||
        !is_int($input['revision'] ?? null) || !is_string($input['operationId'] ?? null) ||
        !preg_match('/^[a-f0-9]{32}$/D', $input['operationId']) ||
        !is_string($input['owner'] ?? null) || !preg_match('/^[a-f0-9]{24}$/D', $input['owner'])) {
        throw new ProductionUpdateFailure('validate_github_app', 'github_app_config_invalid', 422);
    }
    productionAppInitialize($vault);
    $lock = productionLock('github-app', $vault);
    $locks = [];
    try {
        $state = productionAppState($vault);
        $inputHash = hash('sha256', json_encode($input, JSON_THROW_ON_ERROR));
        if (isset($state['pending']) && ($state['pending']['operationId'] !== $input['operationId'] ||
            $state['pending']['action'] !== $action || $state['pending']['inputHash'] !== $inputHash)) {
            throw new ProductionUpdateFailure('apply_github_app', 'activation_reconcile_required', 409);
        }
        if (($state['operationId'] ?? '') === $input['operationId'] && ($state['action'] ?? '') === $action &&
            ($state['owner'] ?? '') === $input['owner']) {
            if (($state['inputHash'] ?? '') !== $inputHash)
                throw new ProductionUpdateFailure('save_github_app', 'github_app_revision_changed', 409);
            return productionAppStatus($vault);
        }
        if ($state['revision'] !== $input['revision']) {
            throw new ProductionUpdateFailure('save_github_app', 'github_app_revision_changed', 409);
        }
        $active = productionAppCredentials($vault, true);
        if ($action === 'save') {
            $candidate = $input;
            if (($candidate['privateKeyPem'] ?? '') === '') $candidate['privateKeyPem'] = $active['privateKeyPem'] ?? '';
            $state['draft'] = productionAppValidate($candidate) + ['owner' => $input['owner']];
        } else {
            $candidate = $action === 'restore' ? ($state['previous'] ?? []) : ($state['draft'] ?? []);
            if ($candidate === [] || ($action !== 'restore' && ($candidate['owner'] ?? '') !== $input['owner'])) {
                throw new ProductionUpdateFailure('save_github_app', 'github_app_draft_missing', 409);
            }
            if ($action === 'test' && array_key_exists('repositoryId', $input)) {
                if (!is_int($input['repositoryId']) || $input['repositoryId'] < 1 ||
                    (releaseEvidenceSource()['repositoryId'] > 0 && releaseEvidenceSource()['repositoryId'] !== $input['repositoryId']))
                    throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);
                $candidate['repositoryId'] = $input['repositoryId'];
            }
            $expectedId = $candidate['repositoryId'] ?? null;
            $candidate = productionAppValidate($candidate) + ($inspect ?? 'productionAppInspect')($candidate);
            if (!is_int($candidate['repositoryId'] ?? null) || $candidate['repositoryId'] < 1 ||
                ($expectedId !== null && $expectedId !== $candidate['repositoryId']))
                throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);
            if ($action === 'test') $state['draft'] = $candidate + ['owner' => $input['owner']];
            else {
                $locks[] = productionLock('provision', $directory);
                $locks[] = productionLock('dispatch_deploy', $directory);
                $provision = productionReadProvision($directory);
                // The selection may change while the remote App is being tested.
                // Recheck the protected record under the same lock used by activation.
                if (array_key_exists('activeRepositoryId', $provision) &&
                    releaseEvidenceSelectSource($provision, '')['repositoryId'] !== $candidate['repositoryId'])
                    throw new ProductionUpdateFailure('apply_github_app', 'current_source_mismatch', 409);
                if (isset($provision['activation']) || (($provision['status'] ?? '') === 'checking' &&
                    ($provision['phase'] ?? '') !== 'idle' && ($provision['requested'] ?? 0) + PRODUCTION_CANDIDATE_TTL > time())) {
                    throw new ProductionUpdateFailure('apply_github_app', 'operation_in_progress', 409);
                }
                // The editor owns this lock for its complete publication lifetime.
                $editor = dirname($directory) . '/code-editor';
                if (is_dir($editor)) {
                    $locks[] = productionLock('worker', $editor);
                    foreach (glob($editor . '/*.json') ?: [] as $receipt) {
                        $operation = productionRead($receipt);
                        if (in_array($operation['status'] ?? '', ['queued', 'checking', 'pushing', 'ci', 'merging', 'deploying', 'unknown'], true)) {
                            throw new ProductionUpdateFailure('apply_github_app', 'operation_in_progress', 409);
                        }
                    }
                }
                $local = productionRead(dirname($directory) . '/current.json');
                if (in_array($local['status'] ?? '', ['queued', 'running', 'unknown'], true)) {
                    throw new ProductionUpdateFailure('apply_github_app', 'operation_in_progress', 409);
                }
                if (($busy ?? static function () use ($candidate): bool {
                    $token = productionAppToken($candidate, ['actions' => 'read', 'contents' => 'read']);
                    $api = static fn (string $step, string $method, string $path, ?array $body = null): array =>
                        productionAppRequest($step, $token, $method, $path, $body);
                    return productionReleaseBusy($api, productionRepoPath($candidate['repository']), true);
                })()) {
                    throw new ProductionUpdateFailure('apply_github_app', 'operation_in_progress', 409);
                }
                $state['version'] = 1;
                $state['pending'] = ['operationId' => $input['operationId'], 'action' => $action, 'inputHash' => $inputHash];
                productionWrite($vault . '/' . PRODUCTION_APP_RECORD, $state);
                ($publish ?? 'productionAppPublishIdentity')($candidate, $state['revision'] + 1);
                if ($active !== []) $state['previous'] = $active;
                $state['active'] = $candidate + ['appliedRevision' => $state['revision'] + 1];
                unset($state['draft'], $state['pending']);
            }
        }
        $state['version'] = 1;
        $state['revision']++;
        $state['operationId'] = $input['operationId'];
        $state['owner'] = $input['owner'];
        $state['action'] = $action;
        $state['inputHash'] = $inputHash;
        productionWrite($vault . '/' . PRODUCTION_APP_RECORD, $state);
        return productionAppStatus($vault);
    } finally {
        foreach (array_reverse($locks) as $held) fclose($held);
        fclose($lock);
    }
}
