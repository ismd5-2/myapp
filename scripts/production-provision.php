<?php
declare(strict_types=1);

require_once __DIR__ . '/production-updates.php';

const PRODUCTION_PROFILE_VARIABLE = 'PRODUCTION_CREDENTIAL_PREFIX';

function productionVaultRead(string $name, bool $required = true): string
{
    $directory = PRODUCTION_UPDATE_VAULT;
    $path = $directory . '/' . $name;
    if (!is_dir($directory) || is_link($directory) || fileowner($directory) !== 0 || (fileperms($directory) & 0077)) {
        if (!$required && !file_exists($directory) && !is_link($directory)) return '';
        throw new ProductionUpdateFailure('read_vault', 'vault_unprotected');
    }
    if (!$required && !file_exists($path) && !is_link($path)) return '';
    if (!is_file($path) || is_link($path) || fileowner($path) !== 0 || (fileperms($path) & 0077) ||
        filesize($path) > 65536 || filesize($path) < 1) {
        throw new ProductionUpdateFailure('read_' . strtolower(str_replace(['-', '.'], '_', $name)), 'vault_value_missing_or_unprotected');
    }
    $value = file_get_contents($path);
    if ($value === false || trim($value) === '') {
        throw new ProductionUpdateFailure('read_' . strtolower(str_replace(['-', '.'], '_', $name)), 'vault_value_missing_or_unprotected');
    }
    return rtrim($value, "\r\n");
}

function productionAppRequest(string $step, string $token, string $method, string $path, ?array $body = null): array
{
    $context = stream_context_create(['http' => [
        'method' => $method, 'timeout' => 8, 'ignore_errors' => true, 'follow_location' => 0,
        'header' => "Accept: application/vnd.github+json\r\nUser-Agent: QuangIT-Update-Management\r\n" .
            "Authorization: Bearer " . $token . "\r\nX-GitHub-Api-Version: 2022-11-28\r\nContent-Type: application/json\r\n",
        'content' => $body === null ? '' : json_encode((object) $body, JSON_THROW_ON_ERROR),
    ], 'ssl' => ['verify_peer' => true, 'verify_peer_name' => true]]);
    $raw = @file_get_contents('https://api.github.com' . $path, false, $context, 0, 524289);
    preg_match('~^HTTP/\S+ ([0-9]{3})~', $http_response_header[0] ?? '', $match);
    $status = (int) ($match[1] ?? 0);
    if ($step === 'verify_repository' && in_array($status, [301, 302, 307, 308], true)) {
        throw new ProductionUpdateFailure($step, 'repository_name_mismatch', $status);
    }
    if ($raw === false || strlen($raw) > 524288 || $status < 200 || $status >= 300) {
        throw new ProductionUpdateFailure($step, productionGithubReason(new RuntimeException('', $status)), $status);
    }
    if ($raw === '') return [];
    $value = json_decode($raw, true);
    if (!is_array($value)) throw new ProductionUpdateFailure($step, 'github_invalid_response', $status);
    return $value;
}

function productionInstallationToken(array $permissions = []): string
{
    $settings = json_decode(productionVaultRead('github-app.json'), true);
    $id = (string) ($settings['appId'] ?? '');
    $installation = (string) ($settings['installationId'] ?? '');
    if (!preg_match('/^[1-9][0-9]{0,15}$/D', $id) || !preg_match('/^[1-9][0-9]{0,15}$/D', $installation)) {
        throw new ProductionUpdateFailure('connect_github_app', 'github_app_config_invalid');
    }
    $b64 = static fn (string $value): string => rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
    $jwt = $b64('{"alg":"RS256","typ":"JWT"}') . '.' . $b64(json_encode([
        'iat' => time() - 60, 'exp' => time() + 480, 'iss' => $id,
    ], JSON_THROW_ON_ERROR));
    if (!@openssl_sign($jwt, $sig, productionVaultRead('github-app.pem'), OPENSSL_ALGO_SHA256)) {
        throw new ProductionUpdateFailure('connect_github_app', 'github_app_key_invalid');
    }
    $scope = ['repository_ids' => [PRODUCTION_REPOSITORY_ID]];
    if ($permissions !== []) $scope['permissions'] = $permissions;
    $result = productionAppRequest('connect_github_app', $jwt . '.' . $b64($sig), 'POST',
        '/app/installations/' . $installation . '/access_tokens', $scope);
    return productionInstallationTokenFromResponse($result);
}

function productionInstallationTokenFromResponse(array $result): string
{
    $token = $result['token'] ?? null;
    // GitHub issues opaque tokens. Validate only that the value is safe in an HTTP header.
    if (!is_string($token) || $token === '' || preg_match('/[^\x21-\x7e]/', $token) !== 0) {
        throw new ProductionUpdateFailure('connect_github_app', 'github_invalid_response');
    }
    return $token;
}

function productionRepoPath(string $requested): string
{
    if (!preg_match('~^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}$~D', $requested)) {
        throw new ProductionUpdateFailure('verify_repository', 'invalid_repository');
    }
    return '/repos/' . $requested;
}

function productionProvisionSecrets(string $token, string $path, string $profile, array $values): void
{
    if (!function_exists('sodium_crypto_box_seal')) {
        throw new ProductionUpdateFailure('encrypt_secrets', 'sodium_missing');
    }
    $key = productionAppRequest('read_repository_public_key', $token, 'GET', $path . '/actions/secrets/public-key');
    $public = base64_decode((string) ($key['key'] ?? ''), true);
    if ($public === false || strlen($public) !== SODIUM_CRYPTO_BOX_PUBLICKEYBYTES ||
        !is_string($key['key_id'] ?? null) || $key['key_id'] === '') {
        throw new ProductionUpdateFailure('read_repository_public_key', 'github_invalid_response');
    }
    foreach ($values as $name => $value) {
        if ($value === '') continue;
        productionAppRequest('write_' . strtolower($name), $token, 'PUT', $path . '/actions/secrets/' . $profile . $name, [
            'key_id' => $key['key_id'], 'encrypted_value' => base64_encode(sodium_crypto_box_seal($value, $public)),
        ]);
    }
}

function productionSshKeygen(array $arguments): string
{
    $process = proc_open(array_merge(['/usr/bin/ssh-keygen'], $arguments),
        [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
    if (!is_resource($process)) throw new ProductionUpdateFailure('prepare_server_ssh', 'server_key_invalid');
    $value = trim((string) stream_get_contents($pipes[1], 2048));
    fclose($pipes[1]);
    if (proc_close($process) !== 0) throw new ProductionUpdateFailure('prepare_server_ssh', 'server_key_invalid');
    return $value;
}

function productionServerCredential(): array
{
    $managed = productionVaultRead('managed-ssh', false) === 'true';
    $file = PRODUCTION_UPDATE_VAULT . '/SERVER_SSH_KEY';
    $secret = productionVaultRead('SERVER_SSH_KEY', !$managed);
    if ($managed && $secret === '') {
        $directory = PRODUCTION_UPDATE_VAULT . '/candidate-' . bin2hex(random_bytes(8));
        if (!mkdir($directory, 0700)) throw new ProductionUpdateFailure('prepare_server_ssh', 'state_unwritable');
        try {
            productionSshKeygen(['-q', '-t', 'ed25519', '-N', '', '-C', 'quangit-actions-production', '-f', $directory . '/key']);
            if (!rename($directory . '/key', $file)) {
                throw new ProductionUpdateFailure('prepare_server_ssh', 'state_unwritable');
            }
        } finally {
            foreach (['key', 'key.pub'] as $name) {
                if (is_file($directory . '/' . $name)) unlink($directory . '/' . $name);
            }
            rmdir($directory);
        }
        $secret = productionVaultRead('SERVER_SSH_KEY');
    }
    $public = productionSshKeygen(['-y', '-P', '', '-f', $file]);
    if (!preg_match('~^(ssh-[a-z0-9-]+|ecdsa-sha2-nistp[0-9]+) ([A-Za-z0-9+/]+={0,2})(?: [^
]+)?$~D', $public, $parts)) {
        throw new ProductionUpdateFailure('prepare_server_ssh', 'server_key_invalid');
    }
    $bytes = base64_decode($parts[2], true);
    if ($bytes === false) throw new ProductionUpdateFailure('prepare_server_ssh', 'server_key_invalid');
    $fingerprint = 'SHA256:' . rtrim(base64_encode(hash('sha256', $bytes, true)), '=');
    if ($managed) {
        if (explode('.', gethostname() ?: '')[0] !== 'ip-172-31-31-107' || !is_dir('/home/ubuntu/.ssh') ||
            realpath('/home/ubuntu/.ssh') !== '/home/ubuntu/.ssh') {
            throw new ProductionUpdateFailure('authorize_server_ssh', 'server_key_host_not_approved');
        }
        $authorized = '/home/ubuntu/.ssh/authorized_keys';
        if (!is_file($authorized) || realpath($authorized) !== $authorized || (fileperms($authorized) & 0077)) {
            throw new ProductionUpdateFailure('authorize_server_ssh', 'authorized_keys_not_managed');
        }
        $handle = fopen($authorized, 'r+');
        if (!is_resource($handle)) throw new ProductionUpdateFailure('authorize_server_ssh', 'authorized_keys_not_managed');
        try {
            $fileInfo = fstat($handle);
            $expected = lstat($authorized);
            if (!$expected || $fileInfo['ino'] !== $expected['ino'] || $fileInfo['dev'] !== $expected['dev'] ||
                !flock($handle, LOCK_EX | LOCK_NB)) {
                throw new ProductionUpdateFailure('authorize_server_ssh', 'operation_in_progress');
            }
            $content = stream_get_contents($handle, 262145);
            if ($content === false || strlen($content) > 262144) {
                throw new ProductionUpdateFailure('authorize_server_ssh', 'authorized_keys_not_managed');
            }
            if (!preg_match('~(?:^|\s)' . preg_quote($parts[1] . ' ' . $parts[2], '~') . '(?:\s|$)~', $content)) {
                $entry = (str_ends_with($content, "
") ? '' : "
") . 'restrict ' .
                    $parts[1] . ' ' . $parts[2] . " quangit-actions-production
";
                if (fseek($handle, 0, SEEK_END) !== 0 || fwrite($handle, $entry) !== strlen($entry) || !fflush($handle)) {
                    throw new ProductionUpdateFailure('authorize_server_ssh', 'state_unwritable');
                }
            }
        } finally {
            fclose($handle);
        }
    }
    return [$secret . "
", $fingerprint];
}

function productionRegisterDeployKey(string $token, string $path, string $public): string
{
    if (!preg_match('~^(ssh-ed25519) ([A-Za-z0-9+/]+={0,2})(?: [^\r\n]+)?$~D', $public, $parts)) {
        throw new ProductionUpdateFailure('register_deploy_key', 'deploy_public_key_invalid');
    }
    $prefix = $parts[1] . ' ' . $parts[2];
    $decoded = base64_decode($parts[2], true);
    if ($decoded === false || strlen($decoded) !== 51) {
        throw new ProductionUpdateFailure('register_deploy_key', 'deploy_public_key_invalid');
    }
    $fingerprint = 'SHA256:' . rtrim(base64_encode(hash('sha256', $decoded, true)), '=');
    foreach (productionAppRequest('list_deploy_keys', $token, 'GET', $path . '/keys?per_page=100') as $key) {
        if (str_starts_with(($key['key'] ?? '') . ' ', $prefix . ' ')) return $fingerprint;
    }
    productionAppRequest('register_deploy_key', $token, 'POST', $path . '/keys', [
        'title' => 'QuangIT production read-only', 'key' => $prefix, 'read_only' => true,
    ]);
    return $fingerprint;
}

function productionVerifyOrigin(string $sha, string $repository): void
{
    try {
        $origin = git(['remote', 'get-url', 'origin']);
        if (!preg_match('~^git@github-quangit-aws:[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}\.git$~D', $origin)) {
            throw new ProductionUpdateFailure('check_git_origin', 'git_origin_mismatch');
        }
        $remote = git(['ls-remote', '--exit-code', 'git@github-quangit-aws:' . $repository . '.git', 'refs/heads/main']);
        if ($remote !== $sha . "\trefs/heads/main") {
            throw new ProductionUpdateFailure('check_git_origin', 'main_sha_changed');
        }
    } catch (ProductionUpdateFailure $error) {
        throw $error;
    } catch (Throwable) {
        throw new ProductionUpdateFailure('check_git_origin', 'git_origin_unreachable');
    }
}

function productionProvisionRecord(): string
{
    return PRODUCTION_UPDATE_STATE . '/provision.json';
}

function productionConnectionRun(array $state, callable $list): ?array
{
    foreach ($list() as $run) {
        if (($run['display_title'] ?? '') === 'Connection check ' . $state['candidate'] . ' ' . $state['sha'] &&
            ($run['head_sha'] ?? '') === $state['sha'] && (int) ($run['repository']['id'] ?? 0) === PRODUCTION_REPOSITORY_ID &&
            ($run['path'] ?? '') === '.github/workflows/production-connection-check.yml' &&
            ($run['head_branch'] ?? '') === 'main' && ($run['event'] ?? '') === 'workflow_dispatch') {
            return $run;
        }
    }
    return null;
}

function productionConnectionStatus(array $state): array
{
    if (($state['status'] ?? '') !== 'checking' || !isset($state['candidate'], $state['sha'])) return $state;
    $cacheFile = PRODUCTION_UPDATE_STATE . '/connection.json';
    $cache = productionRead($cacheFile);
    if (($cache['candidate'] ?? '') === $state['candidate'] &&
        (($cache['fetched'] ?? 0) > time() - 12 || ($cache['check']['status'] ?? '') === 'completed')) {
        return $state + array_intersect_key($cache, array_flip(['check', 'checkError']));
    }
    $result = ['candidate' => $state['candidate'], 'fetched' => time()];
    try {
        $path = productionRepoPath($state['repository']);
        $token = productionInstallationToken();
        $api = fn (string $step, string $endpoint) => productionAppRequest($step, $token, 'GET', $path . $endpoint);
        $run = productionConnectionRun($state, fn () => productionWorkflowRuns('production-connection-check', $api));
        if ($run && (int) ($run['id'] ?? 0) > 0) {
            $check = [
                'repository' => $state['repository'], 'runId' => (int) $run['id'], 'attempt' => (int) $run['run_attempt'],
                'status' => $run['status'], 'conclusion' => $run['conclusion'],
                'url' => 'https://github.com/' . $state['repository'] . '/actions/runs/' . (int) $run['id'],
            ];
            $result['check'] = productionSteps($check, 'production-connection-check', $api);
        }
    } catch (ProductionUpdateFailure $error) {
        $result['checkError'] = $error->result();
    }
    productionWrite($cacheFile, $result);
    return $state + array_intersect_key($result, array_flip(['check', 'checkError']));
}

function productionProvisionStatus(): array
{
    $state = productionRead(productionProvisionRecord());
    $state['repository'] ??= productionRepository();
    $state['appConfigured'] = is_file(PRODUCTION_UPDATE_VAULT . '/github-app.json') &&
        is_file(PRODUCTION_UPDATE_VAULT . '/github-app.pem');
    return $state;
}

function productionProvisionStage(string $requested): array
{
    $path = productionRepoPath($requested);
    $lock = productionLock('provision');
    try {
        $previous = productionRead(productionProvisionRecord());
        if (($previous['status'] ?? '') === 'checking' && ($previous['repository'] ?? '') === $requested && ($previous['requested'] ?? 0) > time() - 120) {
            return productionProvisionStatus();
        }
        $token = productionInstallationToken();
        productionRequireRepository(productionAppRequest('verify_repository', $token, 'GET', $path), $requested);
        $main = productionAppRequest('verify_repo_main', $token, 'GET', $path . '/branches/main');
        $sha = (string) ($main['commit']['sha'] ?? '');
        if (!productionSha($sha)) throw new ProductionUpdateFailure('verify_repo_main', 'github_invalid_response');
        foreach (['deploy', 'full-ci', 'release-evidence', 'production-connection-check'] as $workflow) {
            $config = productionAppRequest('verify_' . $workflow, $token, 'GET', $path . '/actions/workflows/' . $workflow . '.yml');
            if (($config['state'] ?? '') !== 'active') {
                throw new ProductionUpdateFailure('verify_' . $workflow, 'workflow_disabled');
            }
        }
        $values = [];
        foreach (['SERVER_HOST', 'SERVER_USER', 'SERVER_PORT', 'QUANGIT_UPDATE_GITHUB_TOKEN'] as $name) {
            $values[$name] = productionVaultRead($name, $name !== 'QUANGIT_UPDATE_GITHUB_TOKEN');
        }
        [$values['SERVER_SSH_KEY'], $serverFingerprint] = productionServerCredential();
        $deployKey = productionVaultRead('github-deploy.pub', false);
        $fingerprint = $deployKey === '' ? '' : productionRegisterDeployKey($token, $path, $deployKey);
        productionVerifyOrigin($sha, $requested);
        $profile = 'QUANGIT_PROD_' . strtoupper(bin2hex(random_bytes(8))) . '_';
        productionProvisionSecrets($token, $path, $profile, $values);
        $state = [
            'repository' => $requested, 'candidate' => $profile, 'sha' => $sha,
            'requested' => time(), 'status' => 'checking', 'deployKeyFingerprint' => $fingerprint,
            'serverKeyFingerprint' => $serverFingerprint,
            'activeProfile' => $previous['activeProfile'] ?? null,
            'activeRepository' => $previous['activeRepository'] ?? null,
            'activeRepositoryId' => $previous['activeRepositoryId'] ?? null,
            'previousRepository' => $previous['previousRepository'] ?? null,
        ];
        productionWrite(productionProvisionRecord(), $state);
        try {
            productionAppRequest('dispatch_connection_check', $token, 'POST',
            $path . '/actions/workflows/production-connection-check.yml/dispatches', [
                'ref' => 'main', 'inputs' => ['profile' => $profile, 'sha' => $sha],
            ]);
        } catch (ProductionUpdateFailure $error) {
            $state['status'] = $error->getCode() >= 400 && $error->getCode() < 500 ? 'failed' : 'checking';
            $state['setupError'] = $error->result();
            productionWrite(productionProvisionRecord(), $state);
            throw $error;
        }
        return $state + ['appConfigured' => true];
    } finally {
        fclose($lock);
    }
}

function productionProvisionActivate(string $requested): array
{
    $path = productionRepoPath($requested);
    $lock = productionLock('provision');
    try {
        $state = productionRead(productionProvisionRecord());
        $profile = (string) ($state['candidate'] ?? '');
        if (($state['repository'] ?? null) !== $requested || ($state['status'] ?? '') !== 'checking' ||
            !preg_match('/^QUANGIT_PROD_[A-F0-9]{16}_$/D', $profile) ||
            ($state['requested'] ?? 0) < time() - 3600) {
            throw new ProductionUpdateFailure('activate_candidate', 'candidate_missing_or_expired');
        }
        $token = productionInstallationToken();
        productionRequireRepository(productionAppRequest('verify_repository', $token, 'GET', $path), $requested);
        $approved = productionConnectionRun($state, fn () => productionWorkflowRuns('production-connection-check',
            fn (string $step, string $endpoint) => productionAppRequest($step, $token, 'GET', $path . $endpoint)));
        if (($approved['status'] ?? '') !== 'completed') {
            throw new ProductionUpdateFailure('read_connection_check', 'connection_check_pending');
        }
        if (($approved['conclusion'] ?? '') !== 'success') {
            throw new ProductionUpdateFailure('read_connection_check', 'connection_check_failed');
        }
        $jobs = productionAppRequest('read_connection_check', $token, 'GET', $path . '/actions/runs/' .
            (int) $approved['id'] . '/attempts/' . (int) $approved['run_attempt'] . '/jobs?per_page=30');
        $connectionVerified = false;
        foreach ($jobs['jobs'] ?? [] as $job) {
            foreach ($job['steps'] ?? [] as $step) {
                if (($job['name'] ?? '') === 'verify' && ($job['conclusion'] ?? '') === 'success' &&
                    ($step['name'] ?? '') === 'Verify candidate production SSH key with host pin' &&
                    ($step['conclusion'] ?? '') === 'success') $connectionVerified = true;
            }
        }
        if (!$connectionVerified) throw new ProductionUpdateFailure('read_connection_check', 'connection_check_failed');
        $main = productionAppRequest('verify_repo_main', $token, 'GET', $path . '/branches/main');
        if (($main['commit']['sha'] ?? '') !== $state['sha']) {
            throw new ProductionUpdateFailure('verify_repo_main', 'main_sha_changed');
        }
        productionVerifyOrigin($state['sha'], $requested);
        foreach (['deploy', 'release-evidence'] as $workflow) {
            $result = productionAppRequest('check_active_release', $token, 'GET', $path .
                '/actions/workflows/' . $workflow . '.yml/runs?branch=main&event=workflow_dispatch&per_page=20');
            foreach ($result['workflow_runs'] ?? [] as $run) {
                if (($run['status'] ?? '') !== 'completed') {
                    throw new ProductionUpdateFailure('check_active_release', 'operation_in_progress');
                }
            }
        }
        $variable = $path . '/actions/variables/' . PRODUCTION_PROFILE_VARIABLE;
        try {
            productionAppRequest('activate_candidate', $token, 'PATCH', $variable, ['value' => $profile]);
        } catch (ProductionUpdateFailure $error) {
            if ($error->getCode() !== 404) throw $error;
            productionAppRequest('activate_candidate', $token, 'POST', $path . '/actions/variables', [
                'name' => PRODUCTION_PROFILE_VARIABLE, 'value' => $profile,
            ]);
        }
        $state['status'] = 'active';
        $state['previousProfile'] = $state['activeProfile'] ?? null;
        $state['activeProfile'] = $profile;
        if (isset($state['activeRepository']) && $state['activeRepository'] !== $requested) {
            $state['previousRepository'] = $state['activeRepository'];
        }
        $state['activeRepository'] = $requested;
        $state['activeRepositoryId'] = PRODUCTION_REPOSITORY_ID;
        $state['checkedAt'] = gmdate('c');
        $state['runId'] = (int) $approved['id'];
        productionWrite(productionProvisionRecord(), $state);
        return $state + ['appConfigured' => true];
    } finally {
        fclose($lock);
    }
}
