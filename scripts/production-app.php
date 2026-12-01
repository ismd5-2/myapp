<?php
declare(strict_types=1);

require_once __DIR__ . '/production-provision.php';

// One protected, atomically replaced record keeps App ID and PEM in the same revision.
const PRODUCTION_APP_RECORD = 'github-app-state.json';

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

function productionAppToken(array $credentials, array $permissions = [], ?callable $request = null): string
{
    $request ??= 'productionAppRequest';
    $scope = ['repository_ids' => [PRODUCTION_REPOSITORY_ID]];
    if ($permissions !== []) $scope['permissions'] = $permissions;
    $response = $request('connect_github_app', productionAppJwt($credentials), 'POST',
        '/app/installations/' . $credentials['installationId'] . '/access_tokens', $scope);
    return productionInstallationTokenFromResponse($response);
}

function productionAppInspect(array $credentials, ?callable $request = null,
    array $required = ['contents', 'pull_requests', 'actions', 'actions_variables', 'administration', 'environments', 'secrets']): array
{
    $request ??= 'productionAppRequest';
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
    $permissions = $installation['permissions'] ?? [];
    foreach ($required as $permission) {
        if (($permissions[$permission] ?? null) !== 'write') {
            throw new ProductionUpdateFailure('verify_github_installation', 'github_app_permissions_missing', 403);
        }
    }
    $token = productionAppToken($credentials, ['contents' => 'read'], $request);
    $repo = $request('verify_repository', $token, 'GET', '/repositories/' . PRODUCTION_REPOSITORY_ID);
    $name = (string) ($repo['full_name'] ?? '');
    productionRepoPath($name);
    productionRequireRepository($repo, $name);
    $botLogin = $app['slug'] . '[bot]';
    $bot = $request('verify_github_app', $token, 'GET', '/users/' . rawurlencode($botLogin));
    if (!is_int($bot['id'] ?? null) || $bot['id'] < 1 || ($bot['login'] ?? '') !== $botLogin ||
        ($bot['type'] ?? '') !== 'Bot') {
        throw new ProductionUpdateFailure('verify_github_app', 'github_app_installation_mismatch', 422);
    }
    $permissions = array_intersect_key($installation['permissions'] ?? [], array_flip([
        'contents', 'pull_requests', 'actions', 'actions_variables', 'administration', 'environments', 'secrets', 'metadata',
    ]));
    return ['botId' => $bot['id'], 'botLogin' => $botLogin, 'repository' => $name, 'repositoryId' => PRODUCTION_REPOSITORY_ID,
        'public' => ($repo['private'] ?? null) === false, 'permissions' => $permissions, 'verifiedAt' => time()];
}

function productionAppPublic(array $value): array
{
    return array_intersect_key($value, array_flip([
        'appId', 'installationId', 'keyFingerprint', 'botId', 'botLogin', 'repository', 'repositoryId', 'permissions', 'verifiedAt',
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
    $token = productionAppToken($candidate, ['actions_variables' => 'write'], $request);
    $path = productionRepoPath($candidate['repository']) . '/actions/variables';
    $name = 'QUANGIT_EDITOR_APP_IDENTITY';
    $value = json_encode(['repositoryId' => PRODUCTION_REPOSITORY_ID, 'appId' => $candidate['appId'],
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
            $candidate = productionAppValidate($candidate) + ($inspect ?? 'productionAppInspect')($candidate);
            if ($action === 'test') $state['draft'] = $candidate + ['owner' => $input['owner']];
            else {
                $locks[] = productionLock('provision', $directory);
                $locks[] = productionLock('dispatch_deploy', $directory);
                $provision = productionReadProvision($directory);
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
                $state['active'] = $candidate;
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
