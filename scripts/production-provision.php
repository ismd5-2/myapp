<?php
declare(strict_types=1);

require_once __DIR__ . '/production-updates.php';

const PRODUCTION_PROFILE_VARIABLE = 'PRODUCTION_CREDENTIAL_PREFIX';
const PRODUCTION_PUBLIC_PROFILE_PREFIX = 'ISMD5_PROD_PUBLIC_';
// A protected existing environment must be used until its secrets and
// branch policy have been migrated together.
define('PRODUCTION_PUBLIC_ENVIRONMENT', getenv('ISMD5_PUBLIC_ENVIRONMENT') === 'quangit-production-public' ||
    str_starts_with(releaseEvidenceRecord(PRODUCTION_PROVISION_RECORD)['activeProfile'] ?? '', 'QUANGIT_PROD_PUBLIC_')
    ? 'quangit-production-public' : 'ismd5-production-public');
const PRODUCTION_CANDIDATE_TTL = 3600;
const PRODUCTION_SETUP_CACHE_TTL = 12;
// Exact reviewed connection workflow, including the host pin and credential-digest check.
const PRODUCTION_CONNECTION_WORKFLOW_SHA256 = '3a2d3ca6907b8bf67bdd2c6aefe9608af2f6d119a0b2f070a7a23cb5b6cfa9fc';

function productionVaultRead(string $name, bool $required = true, string $vault = PRODUCTION_UPDATE_VAULT): string
{
    $directory = $vault;
    $path = $directory . '/' . $name;
    if (!is_dir($directory) || is_link($directory) || fileowner($directory) !== ($vault === PRODUCTION_UPDATE_VAULT ? 0 : posix_geteuid()) || (fileperms($directory) & 0077)) {
        if (!$required && !file_exists($directory) && !is_link($directory)) return '';
        throw new ProductionUpdateFailure('read_vault', 'vault_unprotected');
    }
    if (!$required && !file_exists($path) && !is_link($path)) return '';
    if (!is_file($path) || is_link($path) || fileowner($path) !== ($vault === PRODUCTION_UPDATE_VAULT ? 0 : posix_geteuid()) || (fileperms($path) & 0077) ||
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
        'header' => "Accept: application/vnd.github+json\r\nUser-Agent: ISMD5-Update-Management\r\n" .
            "Authorization: Bearer " . $token . "\r\nX-GitHub-Api-Version: 2022-11-28\r\nContent-Type: application/json\r\n",
        'content' => $body === null ? '' : json_encode((object) $body, JSON_THROW_ON_ERROR),
    ], 'ssl' => ['verify_peer' => true, 'verify_peer_name' => true]]);
    $raw = @file_get_contents(productionGithubEndpoint($path), false, $context, 0, 524289);
    preg_match('~^HTTP/\S+ ([0-9]{3})~', $http_response_header[0] ?? '', $match);
    return productionGithubResponse($step, (int) ($match[1] ?? 0), $raw);
}

function productionGithubEndpoint(string $path): string
{
    if (!preg_match('~^/(?!/)[\x21-\x7e]+$~D', $path) || str_contains($path, '\\')) {
        throw new ProductionUpdateFailure('verify_repository', 'invalid_repository');
    }
    return 'https://api.github.com' . $path;
}

function productionGithubResponse(string $step, int $status, string|false $raw): array
{
    if ($step === 'verify_repository' && in_array($status, [301, 302, 303, 307, 308], true)) {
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

function productionInstallationToken(array $permissions = [], ?int $repositoryId = null): string
{
    require_once __DIR__ . '/production-app.php';
    return productionAppToken(productionAppCredentials(), $permissions, repositoryId: $repositoryId ?? releaseEvidenceSource()['repositoryId']);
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

function productionCanonicalRepository(callable $api, ?array $source = null): string
{
    $repositoryId = $source['repositoryId'] ?? PRODUCTION_REPOSITORY_ID;
    if ($repositoryId < 1) throw new ProductionUpdateFailure('resolve_repository', 'current_source_mismatch', 409);
    $info = $api('resolve_repository', 'GET', '/repositories/' . $repositoryId);
    $canonical = is_string($info['full_name'] ?? null) ? $info['full_name'] : '';
    productionRequireRepository($info, $canonical, source: $source);
    productionRepoPath($canonical);
    return $canonical;
}

function productionVerifySetupRepository(callable $api, string $requested, ?array $expected = null): array
{
    $path = productionRepoPath($requested);
    if (productionCanonicalRepository($api, $expected) !== $requested) {
        throw new ProductionUpdateFailure('verify_repository', 'repository_name_mismatch', 409);
    }
    $repository = $api('verify_repository', 'GET', $path);
    return [$path, productionRequireRepository($repository, $requested, source: $expected),
        $repository['id'], releaseEvidenceRepositoryMetadata($repository)];
}

function productionCheckPublicEnvironment(callable $api, string $path): void
{
    $environmentPath = $path . '/environments/' . PRODUCTION_PUBLIC_ENVIRONMENT;
    $environment = $api('verify_public_environment', 'GET', $environmentPath);
    $policy = $environment['deployment_branch_policy'] ?? null;
    $branches = $api('verify_public_environment', 'GET', $environmentPath . '/deployment-branch-policies?per_page=2');
    $entries = $branches['branch_policies'] ?? null;
    $main = $api('verify_public_environment', 'GET', $path . '/branches/main');
    if (($environment['name'] ?? null) !== PRODUCTION_PUBLIC_ENVIRONMENT ||
        ($policy['protected_branches'] ?? null) !== false || ($policy['custom_branch_policies'] ?? null) !== true ||
        ($branches['total_count'] ?? null) !== 1 || !is_array($entries) || count($entries) !== 1 ||
        ($entries[0]['name'] ?? null) !== 'main' || ($entries[0]['type'] ?? null) !== 'branch' ||
        ($main['protected'] ?? null) !== true) {
        throw new ProductionUpdateFailure('verify_public_environment', 'public_environment_policy_required');
    }
}

function productionProvisionSecrets(string $token, string $path, string $profile, array $values, bool $public): void
{
    if (!function_exists('sodium_crypto_box_seal')) {
        throw new ProductionUpdateFailure('encrypt_secrets', 'sodium_missing');
    }
    if (!$public) {
        productionRequireRepository(productionAppRequest('verify_repository', $token, 'GET', $path), substr($path, 7), false);
    }
    $secrets = $path . ($public ? '/environments/' . PRODUCTION_PUBLIC_ENVIRONMENT . '/secrets' : '/actions/secrets');
    $key = productionAppRequest('read_repository_public_key', $token, 'GET', $secrets . '/public-key');
    $public = base64_decode((string) ($key['key'] ?? ''), true);
    if ($public === false || strlen($public) !== SODIUM_CRYPTO_BOX_PUBLICKEYBYTES ||
        !is_string($key['key_id'] ?? null) || $key['key_id'] === '') {
        throw new ProductionUpdateFailure('read_repository_public_key', 'github_invalid_response');
    }
    foreach ($values as $name => $value) {
        if ($value === '') continue;
        productionAppRequest('write_' . strtolower($name), $token, 'PUT', $secrets . '/' . $profile . $name, [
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

function productionServerCredential(bool $isolated = false): array
{
    $managed = productionVaultRead('managed-ssh', false) === 'true';
    $name = $isolated ? 'PUBLIC_SERVER_SSH_KEY' : 'SERVER_SSH_KEY';
    $label = $isolated ? 'ismd5-actions-production-public' : 'ismd5-actions-production';
    $file = PRODUCTION_UPDATE_VAULT . '/' . $name;
    $secret = productionVaultRead($name, !$managed);
    if ($managed && $secret === '') {
        $directory = PRODUCTION_UPDATE_VAULT . '/candidate-' . bin2hex(random_bytes(8));
        if (!mkdir($directory, 0700)) throw new ProductionUpdateFailure('prepare_server_ssh', 'state_unwritable');
        try {
            productionSshKeygen(['-q', '-t', 'ed25519', '-N', '', '-C', $label, '-f', $directory . '/key']);
            if (!rename($directory . '/key', $file)) {
                throw new ProductionUpdateFailure('prepare_server_ssh', 'state_unwritable');
            }
        } finally {
            foreach (['key', 'key.pub'] as $temporaryKey) {
                if (is_file($directory . '/' . $temporaryKey)) unlink($directory . '/' . $temporaryKey);
            }
            rmdir($directory);
        }
        $secret = productionVaultRead($name);
    }
    $public = productionSshKeygen(['-y', '-P', '', '-f', $file]);
    if ($isolated && productionVaultRead('SERVER_SSH_KEY', false) !== '') {
        $legacy = productionSshKeygen(['-y', '-P', '', '-f', PRODUCTION_UPDATE_VAULT . '/SERVER_SSH_KEY']);
        if (explode(' ', $legacy, 3)[1] === explode(' ', $public, 3)[1]) {
            throw new ProductionUpdateFailure('prepare_server_ssh', 'public_environment_key_reused');
        }
    }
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
                    $parts[1] . ' ' . $parts[2] . " " . $label . "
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
        'title' => 'ISMD5 production read-only', 'key' => $prefix, 'read_only' => true,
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

function productionProbeSourceGit(array $arguments, array $environment): string
{
    $process = proc_open($arguments, [0 => ['file', '/dev/null', 'r'],
        1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, '/', $environment);
    if (!is_resource($process))
        throw new ProductionUpdateFailure('check_git_origin', 'git_origin_unreachable');
    $result = stream_get_contents($pipes[1], 256);
    fclose($pipes[1]);
    if (proc_close($process) !== 0 || $result === false)
        throw new ProductionUpdateFailure('check_git_origin', 'git_origin_unreachable');
    return rtrim($result, "\r\n");
}

function productionVerifySourceGit(string $sha, string $repository, int $id, callable $api,
    string $vault, ?callable $runGit = null): array
{
    productionRepoPath($repository);
    if ($id < 1 || !productionSha($sha))
        throw new ProductionUpdateFailure('check_git_origin', 'invalid_repository', 422);

    $keyName = 'github-read-' . $id;
    $hostsName = 'github-read-known-hosts';
    try {
        productionVaultRead($keyName, true, $vault);
        productionVaultRead($hostsName, true, $vault);
    } catch (ProductionUpdateFailure) {
        throw new ProductionUpdateFailure('check_git_origin', 'source_ssh_credentials_missing', 409);
    }
    $key = $vault . '/' . $keyName;
    $public = productionSshKeygen(['-y', '-P', '', '-f', $key]);
    if (!preg_match('/^(ssh-ed25519 [A-Za-z0-9+\/]{68})(?: [^\r\n]*)?$/D', $public, $match))
        throw new ProductionUpdateFailure('check_git_origin', 'source_ssh_credentials_missing', 409);

    $keys = $api('check_git_origin', 'GET', productionRepoPath($repository) . '/keys?per_page=100');
    $matches = array_values(array_filter($keys, static fn ($entry): bool => is_array($entry) &&
        is_string($entry['key'] ?? null) && str_starts_with($entry['key'] . ' ', $match[1] . ' ')));
    $entry = $matches[0] ?? [];
    if (count($matches) !== 1 || ($entry['read_only'] ?? null) !== true ||
        !is_int($entry['id'] ?? null) || $entry['id'] < 1) {
        throw new ProductionUpdateFailure('check_git_origin', 'source_ssh_key_not_read_only', 409);
    }

    // Ignore the checkout's Git/SSH configuration and the inherited SSH agent.
    // The only credential is the key registered on this repository.
    $ssh = ['/usr/bin/ssh', '-F', '/dev/null', '-T', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
        '-o', 'IdentityAgent=none', '-o', 'CertificateFile=none', '-o', 'StrictHostKeyChecking=yes', '-o', 'GlobalKnownHostsFile=/dev/null',
        '-o', 'UserKnownHostsFile=' . $vault . '/' . $hostsName, '-o', 'ConnectTimeout=8', '-i', $key];
    $ref = 'refs/heads/main';
    $observed = ($runGit ?? 'productionProbeSourceGit')(
        ['/usr/bin/timeout', '--kill-after=2s', '15s', '/usr/bin/git', 'ls-remote', '--exit-code',
            'ssh://git@github.com/' . $repository . '.git', $ref],
        ['PATH' => '/usr/bin:/bin', 'HOME' => '/nonexistent', 'GIT_CONFIG_NOSYSTEM' => '1',
            'GIT_CONFIG_GLOBAL' => '/dev/null', 'GIT_ALLOW_PROTOCOL' => 'ssh', 'GIT_TERMINAL_PROMPT' => '0',
            'GIT_SSH_VARIANT' => 'ssh', 'GIT_SSH_COMMAND' => implode(' ', array_map('escapeshellarg', $ssh))]
    );
    if ($observed !== $sha . "\t" . $ref)
        throw new ProductionUpdateFailure('check_git_origin', 'main_sha_changed', 409);

    $publicBytes = base64_decode(substr($match[1], strlen('ssh-ed25519 ')), true);
    return ['keyId' => $entry['id'], 'fingerprint' => 'SHA256:' . rtrim(base64_encode(hash('sha256', $publicBytes, true)), '=')];
}

function productionProvisionRecord(string $directory = PRODUCTION_UPDATE_STATE): string
{
    return $directory . '/provision.json';
}

function productionReadProvision(string $directory = PRODUCTION_UPDATE_STATE): array
{
    $file = productionProvisionRecord($directory);
    if (!file_exists($file) && !is_link($file)) return [];
    if (!is_file($file) || is_link($file) || fileowner($file) !== posix_geteuid() || (fileperms($file) & 0077)) {
        throw new ProductionUpdateFailure('read_setup_state', 'setup_state_invalid');
    }
    $raw = @file_get_contents($file, false, null, 0, 262145);
    $state = $raw === false || strlen($raw) > 262144 ? null : json_decode($raw, true);
    if (!is_array($state) || ($state !== [] && !in_array($state['status'] ?? null, ['checking', 'failed', 'active'], true)) ||
        (isset($state['revision']) && (!is_int($state['revision']) || $state['revision'] < 1)) ||
        (isset($state['timeline']) && !is_array($state['timeline'])) ||
        (isset($state['updated']) && (!is_int($state['updated']) || $state['updated'] < 1)) ||
        (isset($state['repositoryId']) && (!is_int($state['repositoryId']) || $state['repositoryId'] < 1)) ||
        (isset($state['restoreRevision']) && (!is_int($state['restoreRevision']) || $state['restoreRevision'] < 0)) ||
        (isset($state['sourceVerification']) && (
            !is_array($state['sourceVerification']) ||
            !is_string($state['sourceVerification']['actor'] ?? null) ||
            !preg_match('/^[a-f0-9]{24}$/D', $state['sourceVerification']['actor']) ||
            !is_int($state['sourceVerification']['revision'] ?? null) || $state['sourceVerification']['revision'] < 1 ||
            !is_string($state['sourceVerification']['digest'] ?? null) ||
            !preg_match('/^[a-f0-9]{64}$/D', $state['sourceVerification']['digest']))) ||
        (isset($state['phase']) && !in_array($state['phase'],
            ['validating', 'provisioning', 'dispatch_pending', 'active', 'failed', 'idle'], true)) ||
        (isset($state['candidate']) && (!is_string($state['candidate']) || !productionProfile($state['candidate']) ||
            !is_string($state['sha'] ?? null) || !productionSha($state['sha']) ||
            !is_int($state['requested'] ?? null) || $state['requested'] < 1 ||
            !is_string($state['repository'] ?? null)))) {
        throw new ProductionUpdateFailure('read_setup_state', 'setup_state_invalid');
    }
    if (isset($state['candidate'])) productionRepoPath($state['repository']);
    return $state;
}

function productionProfile(string $value): bool
{
    return preg_match('/^(?:ISMD5|QUANGIT)_PROD_(?:PUBLIC_)?[A-F0-9]{16}_$/D', $value) === 1;
}

function productionProvisionConnection(array $record): ?array
{
    if (!is_string($record['repository'] ?? null) ||
        !is_string($record['repositoryId'] ?? null) || !preg_match('/^[1-9][0-9]{0,15}$/D', $record['repositoryId']) ||
        !is_string($record['profile'] ?? null) || !productionProfile($record['profile']) ||
        !is_int($record['revision'] ?? null) || $record['revision'] < 0 ||
        !is_string($record['connectionSha'] ?? null) || !productionSha($record['connectionSha']) ||
        !is_int($record['runId'] ?? null) || $record['runId'] < 1 ||
        !is_int($record['attempt'] ?? null) || $record['attempt'] < 1) return null;
    productionRepoPath($record['repository']);
    return ['repository' => $record['repository'], 'repositoryId' => $record['repositoryId'], 'profile' => $record['profile'],
        'revision' => $record['revision'], 'connectionSha' => $record['connectionSha'],
        'runId' => $record['runId'], 'attempt' => $record['attempt']];
}

function productionProvisionActiveConnection(array $state): ?array
{
    if (!is_int($state['activeRepositoryId'] ?? null)) return null;
    if (array_key_exists('activeConnection', $state)) {
        $connection = is_array($state['activeConnection']) ? productionProvisionConnection($state['activeConnection']) : null;
    } elseif (($state['status'] ?? null) === 'active') {
        // Older records kept the active connection in the shared setup fields.
        $connection = productionProvisionConnection([
            'repository' => $state['activeRepository'] ?? null, 'repositoryId' => (string) $state['activeRepositoryId'],
            'profile' => $state['activeProfile'] ?? null, 'revision' => $state['revision'] ?? 0,
            'connectionSha' => $state['sha'] ?? null, 'runId' => $state['runId'] ?? null, 'attempt' => $state['attempt'] ?? null,
        ]);
    } else {
        return null;
    }
    if ($connection === null || $connection['profile'] !== ($state['activeProfile'] ?? null) ||
        $connection['repository'] !== ($state['activeRepository'] ?? null) ||
        (int) $connection['repositoryId'] !== ($state['activeRepositoryId'] ?? null) ||
        $connection['revision'] > ($state['revision'] ?? 0)) return null;
    return $connection;
}

function productionRestorableProfile(array $state, int $now, ?array $destination = null): ?array
{
    $previous = is_array($state['previousConnection'] ?? null) ? productionProvisionConnection($state['previousConnection']) : null;
    $active = productionProvisionActiveConnection($state);
    if ($previous === null || $active === null ||
        $previous['revision'] >= $active['revision'] || $previous['profile'] !== ($state['previousProfile'] ?? null) ||
        !is_int($state['previousRetainUntil'] ?? null) || $state['previousRetainUntil'] <= $now ||
        !is_string($state['previousConfigDigest'] ?? null) || !preg_match('/^[a-f0-9]{64}$/D', $state['previousConfigDigest'])) {
        return null;
    }
    if ($previous['repositoryId'] === $active['repositoryId']) {
        if ($previous['repository'] !== $active['repository'] || $previous['profile'] === $active['profile'] ||
            (isset($state['previousSource']) && $state['previousSource'] !== ($state['activeSource'] ?? null)) ||
            productionPublicProfile($previous['profile']) !==
                productionPublicProfile($active['profile'])) return null;
        if ($destination === null && $previous['repositoryId'] === (string) PRODUCTION_REPOSITORY_ID) return $previous;
    }
    if ($destination === null || ($state['previousSource'] ?? null) !== $destination ||
        ($destination['repository'] ?? null) !== $previous['repository'] ||
        (string) ($destination['repositoryId'] ?? '') !== $previous['repositoryId'] ||
        ($destination['visibility'] ?? null) !==
            (productionPublicProfile($previous['profile']) ? 'public' : 'private')) return null;
    return $previous;
}

function productionSavePhase(array &$state, string $phase, string $step, ?array $error = null,
    string $directory = PRODUCTION_UPDATE_STATE): void
{
    $state['revision'] = ($state['revision'] ?? 0) + 1;
    $state['updated'] = time();
    $state['phase'] = $phase;
    $state['step'] = $step;
    $state['setupError'] = $error;
    $state['status'] = match ($phase) {
        'active' => 'active',
        'failed' => 'failed',
        default => 'checking',
    };
    $state['timeline'][] = ['phase' => $phase, 'step' => $step, 'at' => $state['updated']];
    $state['timeline'] = array_slice($state['timeline'], -16);
    productionWrite(productionProvisionRecord($directory), $state);
}

function productionSetupConfigured(): bool
{
    require_once __DIR__ . '/verify-release-ci.php';
    return releaseCiUsesGithubApp();
}

function productionSetupApi(bool $write = false, bool $readActivation = false,
    int $repositoryId = PRODUCTION_REPOSITORY_ID, bool $readEnvironment = false): callable
{
    try {
        if ($repositoryId < 1) throw new ProductionUpdateFailure('resolve_repository', 'current_source_mismatch', 409);
        $token = match (true) {
            $write => productionInstallationToken(repositoryId: $repositoryId),
            productionSetupConfigured() => productionInstallationToken(productionReleasePermissions('read') +
                ($readActivation ? ['actions_variables' => 'read'] : []) +
                ($readEnvironment ? ['environments' => 'read'] : []), $repositoryId),
            $repositoryId !== PRODUCTION_REPOSITORY_ID =>
                throw new ProductionUpdateFailure('resolve_repository', 'github_app_config_invalid', 403),
            default => releaseEvidenceReadToken(),
        };
    } catch (ProductionUpdateFailure $error) {
        throw $error;
    } catch (RuntimeException $error) {
        throw new ProductionUpdateFailure('resolve_repository', productionGithubReason($error), $error->getCode());
    }
    return static fn (string $step, string $method, string $path, ?array $body = null): array =>
        productionAppRequest($step, $token, $method, $path, $body);
}

function productionConnectionRun(array $state, callable $list): ?array
{
    $repositoryId = $state['repositoryId'] ?? PRODUCTION_REPOSITORY_ID;
    $scoped = $repositoryId !== PRODUCTION_REPOSITORY_ID;
    if ($scoped && (!is_string($state['repository'] ?? null) ||
        !preg_match('/^[a-f0-9]{32}$/D', (string) ($state['operationId'] ?? '')) ||
        !preg_match('/^[a-f0-9]{64}$/D', (string) ($state['configDigest'] ?? '')))) {
        return null;
    }
    $private = !productionPublicProfile($state['candidate']);
    $latest = null;
    $expectedActor = $state['destinationConnectionActor'] ?? null;
    foreach ($list() as $run) {
        if (!is_array($run) || !is_int($run['id'] ?? null) || $run['id'] < 1 ||
            !is_int($run['run_attempt'] ?? null) || $run['run_attempt'] < 1 ||
            ($run['display_title'] ?? '') !== 'Connection check ' . $state['candidate'] . ' ' . $state['sha'] .
                (isset($state['operationId']) ? ' ' . $state['operationId'] : '') ||
            ($run['head_sha'] ?? '') !== $state['sha'] || ($run['repository']['id'] ?? 0) !== $repositoryId ||
            ($scoped && (($run['repository']['full_name'] ?? null) !== $state['repository'] ||
                ($run['head_repository']['id'] ?? null) !== $repositoryId ||
                ($run['repository']['private'] ?? null) !== $private)) ||
            ($expectedActor !== null && (($run['run_attempt'] ?? null) !== 1 ||
                ($run['actor']['id'] ?? null) !== $expectedActor['id'] ||
                ($run['actor']['login'] ?? null) !== $expectedActor['login'] ||
                ($run['actor']['type'] ?? null) !== $expectedActor['type'])) ||
            ($run['path'] ?? '') !== '.github/workflows/production-connection-check.yml' ||
            ($run['head_branch'] ?? '') !== 'main' || ($run['event'] ?? '') !== 'workflow_dispatch' ||
            (isset($state['requested']) && (strtotime(is_string($run['created_at'] ?? null) ? $run['created_at'] : '') ?: 0)
                < $state['requested'] - 60)) {
            continue;
        }
        if ($latest === null || [$run['id'], $run['run_attempt']] > [$latest['id'], $latest['run_attempt']]) {
            $latest = $run;
        }
    }
    return $latest;
}

function productionSetupRuns(callable $api, string $path, string $workflow, string $filter = ''): array
{
    $response = $api('read_' . $workflow, 'GET', $path . '/actions/workflows/' . $workflow .
        '.yml/runs?branch=main&event=workflow_dispatch&per_page=30' . $filter);
    if (!is_array($response['workflow_runs'] ?? null)) {
        throw new ProductionUpdateFailure('read_' . $workflow, 'github_invalid_response');
    }
    return $response['workflow_runs'];
}

function productionLatestConnection(array $state, callable $api, string $path): ?array
{
    return productionConnectionRun($state, static fn () => productionSetupRuns(
        $api, $path, 'production-connection-check', '&head_sha=' . $state['sha']
    ));
}

function productionRequireConnectionScope(callable $api, string $path, int $repositoryId): void
{
    if ($repositoryId === PRODUCTION_REPOSITORY_ID) return;
    // Older installations may still have a second, explicit Actions pin.
    // New workflows bind the event to GitHub's repository_id directly.
    try {
        $scope = $api('check_source_actions', 'GET', $path . '/actions/variables/ISMD5_PRODUCTION_REPOSITORY_ID');
    } catch (ProductionUpdateFailure $error) {
        if ($error->getCode() !== 404) throw $error;
        $repo = $api('verify_repository', 'GET', $path);
        if (($repo['id'] ?? null) === $repositoryId && ($repo['full_name'] ?? '') === substr($path, 7)) return;
        throw new ProductionUpdateFailure('verify_repository', 'repository_id_mismatch', 409);
    }
    if (($scope['value'] ?? null) !== (string) $repositoryId) {
        throw new ProductionUpdateFailure('check_source_actions', 'source_workflow_unverified', 409);
    }
}

function productionSetupMainSha(callable $api, string $path, bool $requireProtected = false): string
{
    $main = $api('verify_repo_main', 'GET', $path . '/branches/main');
    $sha = $main['commit']['sha'] ?? null;
    if (!is_string($sha) || !productionSha($sha)) {
        throw new ProductionUpdateFailure('verify_repo_main', 'github_invalid_response');
    }
    if ($requireProtected && ($main['protected'] ?? null) !== true)
        throw new ProductionUpdateFailure('verify_repo_main', 'source_selection_changed', 409);
    return $sha;
}

function productionCheckVerifiedSetupSource(array $source, ?array $identity, string $path, string $sha,
    callable $api, callable $activeApi): void
{
    if ($identity !== $source['identity'])
        throw new ProductionUpdateFailure('verify_repository', 'source_selection_changed', 409);
    if ($sha !== $source['sha'])
        throw new ProductionUpdateFailure('verify_repo_main', 'main_sha_changed', 409);
    $anchor = $source['anchor'];
    $activePath = productionRepoPath($anchor['repository']);
    if ($anchor['repositoryId'] !== (string) $identity['repositoryId']) {
        [$activePath] = productionVerifySetupRepository($activeApi, $anchor['repository'], $source['activeIdentity']);
    }
    if (productionActivationValue($activeApi, $activePath) !== $anchor['profile'])
        throw new ProductionUpdateFailure('check_source_destination', 'current_source_mismatch', 409);
    if (productionReleaseBusy($api, $path, true) ||
        ($path !== $activePath && productionReleaseBusy($activeApi, $activePath, true)))
        throw new ProductionUpdateFailure('check_source_destination', 'operation_in_progress', 409);
}

function productionConnectionEvidence(array $run, string $repository, callable $api, string $path, bool $public = false, bool $requireDigest = false): array
{
    $check = [
        'repository' => $repository, 'runId' => $run['id'], 'attempt' => $run['run_attempt'],
        'status' => $run['status'] ?? '', 'conclusion' => $run['conclusion'] ?? null,
        'url' => 'https://github.com/' . $repository . '/actions/runs/' . $run['id'],
        'startedAt' => strtotime(is_string($run['run_started_at'] ?? null) ? $run['run_started_at'] : '') ?: null,
        'updatedAt' => strtotime(is_string($run['updated_at'] ?? null) ? $run['updated_at'] : '') ?: null,
        'verified' => false,
    ];
    try {
        $result = $api('read_connection_check', 'GET', $path . '/actions/runs/' .
            $run['id'] . '/attempts/' . $run['run_attempt'] . '/jobs?per_page=30');
        $jobs = $result['jobs'] ?? null;
        $scoped = ($run['repository']['id'] ?? null) !== PRODUCTION_REPOSITORY_ID;
        if (!is_array($jobs) || ($result['total_count'] ?? ($scoped ? null : count($jobs))) !== count($jobs)) {
            throw new ProductionUpdateFailure('read_connection_check', 'github_invalid_response');
        }
        $pinned = false;
        $scopeVerified = !$scoped;
        $digest = !$requireDigest && !$scoped;
        $verifyName = $public ? 'verify-isolated' : 'verify';
        $matchedJobs = ['validate' => 0, $verifyName => 0];
        foreach ($jobs as $job) {
            if (!is_array($job) || !is_array($job['steps'] ?? []) ||
                ($job['run_id'] ?? ($scoped ? null : $run['id'])) !== $run['id'] ||
                ($job['run_attempt'] ?? ($scoped ? null : $run['run_attempt'])) !== $run['run_attempt']) {
                throw new ProductionUpdateFailure('read_connection_check', 'connection_attempt_mismatch');
            }
            $name = $job['name'] ?? '';
            if (!is_string($name) || !isset($matchedJobs[$name])) continue;
            ++$matchedJobs[$name];
            if (($job['status'] ?? '') !== 'completed' || ($job['conclusion'] ?? '') !== 'success') continue;
            if ($scoped && (($job['labels'] ?? null) !== ['ubuntu-24.04'] ||
                ($job['head_sha'] ?? null) !== $run['head_sha'])) continue;
            foreach ($job['steps'] ?? [] as $step) {
                if (($step['status'] ?? '') !== 'completed' || ($step['conclusion'] ?? '') !== 'success') continue;
                $stepName = $step['name'] ?? '';
                if ($name === 'validate' && $stepName === 'Verify profile and exact workflow source') $scopeVerified = true;
                if ($name === $verifyName && $stepName === 'Verify candidate credential digest') $digest = true;
                if ($name === $verifyName && $stepName === 'Verify candidate production SSH key with host pin') $pinned = true;
            }
        }
        $complete = !$scoped || ($matchedJobs['validate'] === 1 && $matchedJobs[$verifyName] === 1);
        $check['verified'] = $check['status'] === 'completed' && $check['conclusion'] === 'success' &&
            $complete && $scopeVerified && $pinned && $digest;
        return productionSteps($check, 'production-connection-check', static fn () => $result);
    } catch (ProductionUpdateFailure $error) {
        $check['jobsError'] = $error->result();
        return $check;
    }
}

function productionReleaseBusy(callable $api, string $path, bool $exact): bool
{
    foreach (['deploy', 'release-evidence'] as $workflow) {
        if (!$exact) {
            foreach (productionSetupRuns($api, $path, $workflow) as $run) {
                if (($run['status'] ?? '') !== 'completed') return true;
            }
            continue;
        }
        foreach (['in_progress', 'queued', 'waiting', 'pending', 'requested'] as $status) {
            if (productionSetupRuns($api, $path, $workflow, '&status=' . $status) !== []) return true;
        }
    }
    return false;
}

// The setup journal is host-owned. A saved candidate can set the API scope
// only when it has a reviewed selection and the identity matches the journal.
function productionSetupCandidateScope(array $state): ?array
{
    $identity = $state['candidateSource'] ?? null;
    if (!isset($state['sourceVerification']) || !is_array($identity) ||
        ($identity['repository'] ?? null) !== ($state['repository'] ?? null) ||
        !is_int($identity['repositoryId'] ?? null) || $identity['repositoryId'] < 1 ||
        $identity['repositoryId'] !== ($state['repositoryId'] ?? null) ||
        !is_int($identity['ownerId'] ?? null) || $identity['ownerId'] < 1 ||
        !in_array($identity['ownerType'] ?? null, ['User', 'Organization'], true) ||
        !in_array($identity['visibility'] ?? null, ['public', 'private'], true)) return null;
    return $identity;
}

function productionVerifySetupOrigin(string $sha, string $repository, int $repositoryId, callable $api,
    string $vault, ?callable $verify): void
{
    if ($verify !== null) {
        $verify($sha, $repository);
    } elseif ($repositoryId === PRODUCTION_REPOSITORY_ID) {
        productionVerifyOrigin($sha, $repository);
    } else {
        productionVerifySourceGit($sha, $repository, $repositoryId, $api, $vault);
    }
}

function productionSetupObservation(array $state, int $now, callable $api, string $canonical, bool $exact = false,
    int $repositoryId = PRODUCTION_REPOSITORY_ID): array
{
    $phase = $state['phase'] ?? match ($state['status'] ?? null) {
        'checking' => 'dispatch_pending',
        'active' => 'active',
        'failed' => 'failed',
        default => 'idle',
    };
    $result = ['status' => $phase, 'activationReason' => 'connection_check_pending'];
    if (empty($state['candidate']) || $phase === 'idle') return $result;
    if ($phase === 'active') return $result + ['runId' => $state['runId'] ?? null, 'attempt' => $state['attempt'] ?? null];
    if (($state['repositoryId'] ?? PRODUCTION_REPOSITORY_ID) !== $repositoryId) {
        return ['status' => 'failed', 'activationReason' => 'repository_id_mismatch'];
    }
    $receipt = productionActivationReceipt($state);
    if (!$exact && $receipt !== null && $canonical === $state['repository'] &&
        productionActivationWriteObserved($receipt, $api, productionRepoPath($canonical))) {
        return ['status' => 'verified_waiting_activation', 'activationReason' => 'activation_reconcile_required',
            'canActivate' => true, 'runId' => $receipt['runId'], 'attempt' => $receipt['attempt']];
    }
    if ($now >= $state['requested'] + PRODUCTION_CANDIDATE_TTL) {
        return ['status' => 'expired', 'activationReason' => 'candidate_missing_or_expired'];
    }
    if ($canonical !== $state['repository']) {
        return ['status' => 'failed', 'activationReason' => 'repository_name_mismatch'];
    }
    if (isset($state['restoreRevision']) &&
        (productionRestorableProfile($state, $now, productionSetupCandidateScope($state))['revision'] ?? null) !== $state['restoreRevision']) {
        return ['status' => 'failed', 'activationReason' => 'previous_profile_unavailable'];
    }
    if (in_array($phase, ['validating', 'provisioning', 'idle', 'failed'], true)) {
        return ['status' => $phase, 'activationReason' => $state['setupError']['reason'] ?? 'connection_check_pending'];
    }
    $path = productionRepoPath($canonical);
    $run = productionLatestConnection($state, $api, $path);
    $result = [];
    if ($run !== null) {
        $check = productionConnectionEvidence($run, $canonical, $api, $path,
            productionPublicProfile($state['candidate']), !empty($state['configDigest']));
        $result = ['check' => $check, 'runId' => $run['id'], 'attempt' => $run['run_attempt']];
    }
    if (productionSetupMainSha($api, $path) !== $state['sha']) {
        return $result + ['status' => 'failed', 'activationReason' => 'main_sha_changed'];
    }
    if ($run === null) {
        return ['status' => 'dispatch_pending', 'activationReason' =>
            ($state['dispatchAccepted'] ?? null) === true ? 'connection_check_not_found' : 'dispatch_unconfirmed'];
    }
    if ($check['status'] === 'completed' && $check['conclusion'] !== 'success') {
        return $result + ['status' => 'failed', 'activationReason' =>
            $check['conclusion'] === 'cancelled' ? 'connection_check_cancelled' : 'connection_check_failed'];
    }
    if (isset($check['jobsError'])) {
        return $result + ['status' => $check['status'] === 'queued' ? 'queued' : 'running',
            'activationReason' => 'connection_evidence_unavailable', 'checkError' => $check['jobsError']];
    }
    if ($check['status'] !== 'completed') {
        return $result + ['status' => $check['status'] === 'in_progress' ? 'running' : 'queued',
            'activationReason' => 'connection_check_pending'];
    }
    if (!$check['verified']) {
        return $result + ['status' => 'failed', 'activationReason' => 'connection_evidence_missing'];
    }
    try {
        $reason = productionReleaseBusy($api, $path, $exact) ? 'operation_in_progress' :
            (isset($state['activation']) ? 'activation_reconcile_required' : null);
        return $result + ['status' => 'verified_waiting_activation', 'activationReason' => $reason,
            'canActivate' => true];
    } catch (ProductionUpdateFailure $error) {
        return $result + ['status' => 'running', 'activationReason' => 'connection_evidence_unavailable',
            'checkError' => $error->result()];
    }
}

function productionSetupEnvelope(array $state, ?callable $api = null, ?int $observedAt = null, bool $read = true): array
{
    $source = releaseEvidenceSelectSource($state, (string) (getenv('UPDATE_GITHUB_REPOSITORY') ?: ''));
    $configured = $source['repository'];
    $repositoryId = $source['repositoryId'];
    $app = productionSetupConfigured();
    $identity = ['status' => 'unknown', 'configuredName' => $configured, 'canonicalName' => null, 'error' => null];
    $setup = [
        'status' => $state['phase'] ?? $state['status'] ?? 'idle',
        'candidateId' => $state['candidate'] ?? null, 'operationId' => $state['operationId'] ?? null, 'repository' => $state['repository'] ?? null,
        'activeRepository' => $configured, 'activeProfile' => $state['activeProfile'] ?? null,
        'sha' => $state['sha'] ?? null, 'step' => $state['step'] ?? null,
        'requestedAt' => $state['requested'] ?? null, 'updatedAt' => $state['updated'] ?? $state['requested'] ?? null,
        'expiresAt' => isset($state['requested']) ? $state['requested'] + PRODUCTION_CANDIDATE_TTL : null,
        'appConfigured' => $app, 'canDirectSetup' => $repositoryId === PRODUCTION_REPOSITORY_ID,
        'canActivate' => false, 'activationReason' => 'connection_evidence_unavailable',
        'activationPending' => isset($state['activation']), 'setupError' => $state['setupError'] ?? null,
        'runId' => $state['runId'] ?? null, 'attempt' => $state['attempt'] ?? null,
        'timeline' => $state['timeline'] ?? [],
    ];
    $restore = productionRestorableProfile($state, time());
    $setup['restore'] = isset($state['restoreRevision']);
    if ($restore !== null) $setup['restorableProfile'] = ['repository' => $restore['repository'],
        'revision' => $restore['revision'], 'expiresAt' => $state['previousRetainUntil']];
    if ($setup['status'] === 'checking') $setup['status'] = 'dispatch_pending';
    if ($read) {
        try {
            $candidateScope = in_array($setup['status'], ['active', 'idle'], true)
                ? null : productionSetupCandidateScope($state);
            $readId = $candidateScope['repositoryId'] ?? $repositoryId;
            $scope = $candidateScope ?? ($repositoryId === PRODUCTION_REPOSITORY_ID ? null : $source);
            $api ??= productionSetupApi(readActivation: productionActivationReceipt($state) !== null, repositoryId: $readId);
            $canonical = productionCanonicalRepository($api, $scope);
            $identity['canonicalName'] = $canonical;
            $identity['status'] = $canonical === ($candidateScope['repository'] ?? $configured) ? 'current' : 'repository_moved';
            $setup = array_replace($setup, productionSetupObservation($state, time(), $api, $canonical, repositoryId: $readId));
            $setup['canActivate'] = $setup['canActivate'] && in_array($setup['activationReason'], [null, 'activation_reconcile_required'], true);
        } catch (ProductionUpdateFailure $error) {
            if ($identity['canonicalName'] === null) $identity['error'] = $error->result();
            $setup['checkError'] = $error->result();
            $setup['activationReason'] = 'connection_evidence_unavailable';
        }
        if ($setup['candidateId'] && !in_array($setup['status'], ['active', 'idle'], true) &&
            !($setup['canActivate'] && $setup['activationReason'] === 'activation_reconcile_required') &&
            ($setup['expiresAt'] ?? PHP_INT_MAX) <= time()) {
            $setup['status'] = 'expired';
            $setup['activationReason'] = 'candidate_missing_or_expired';
            $setup['canActivate'] = false;
        }
        if ($setup['candidateId'] && !in_array($setup['status'], ['active', 'expired', 'idle'], true) &&
            in_array($setup['checkError']['httpStatus'] ?? 0, [401, 403, 404, 422], true)) {
            $setup['status'] = 'failed';
            $setup['readBlocked'] = true;
        }
    }
    return ['version' => 2, 'revision' => $state['revision'] ?? 0,
        'observedAt' => $observedAt ?? (!$read && isset($state['updated']) ? $state['updated'] * 1000 :
            (int) floor(microtime(true) * 1000)), 'identity' => $identity, 'setup' => $setup];
}

function productionSetupStatus(): array
{
    require_once __DIR__ . '/production-profiles.php';
    try { productionProfilesSchedule(); } catch (Throwable $error) { /* Reconcile on the next refresh. */ }
    $observedAt = (int) floor(microtime(true) * 1000);
    $state = productionReadProvision();
    $file = PRODUCTION_UPDATE_STATE . '/connection.json';
    $cache = productionRead($file);
    $usable = static fn (array $value): bool =>
        ($value['version'] ?? null) === 2 && $value['revision'] === ($state['revision'] ?? 0) &&
        ($value['setup']['candidateId'] ?? null) === ($state['candidate'] ?? null) &&
        ($value['observedAt'] ?? 0) > $observedAt - PRODUCTION_SETUP_CACHE_TTL * 1000 &&
        (($value['setup']['expiresAt'] ?? PHP_INT_MAX) > time() ||
            in_array($value['setup']['status'] ?? '', ['expired', 'active', 'idle'], true));
    if ($usable($cache)) return $cache;
    try {
        $lock = productionLock('setup_read');
    } catch (ProductionUpdateFailure $error) {
        if ($error->reason !== 'operation_in_progress') throw $error;
        $result = productionSetupEnvelope($state, observedAt: $observedAt, read: false);
        $result['setup']['checkError'] = $error->result();
        return $result;
    }
    try {
        $cache = productionRead($file);
        if ($usable($cache)) return $cache;
        $result = productionSetupEnvelope($state);
        productionWrite($file, $result);
        return $result;
    } finally {
        fclose($lock);
    }
}

function productionStageCredentials(string $path, string $candidate, callable $save, bool $public, int $repositoryId): void
{
    if ($repositoryId !== PRODUCTION_REPOSITORY_ID) {
        throw new ProductionUpdateFailure('write_candidate_secrets', 'source_workflow_unverified', 409);
    }
    $token = productionInstallationToken(repositoryId: $repositoryId);
    if ($public) {
        productionAppRequest('read_repository_public_key', $token, 'GET',
            $path . '/environments/' . PRODUCTION_PUBLIC_ENVIRONMENT . '/secrets/public-key');
    }
    $values = [];
    foreach (['SERVER_HOST', 'SERVER_USER', 'SERVER_PORT'] as $name) {
        $values[$name] = productionVaultRead($name);
    }
    if (!$public) $values['ISMD5_UPDATE_GITHUB_TOKEN'] = productionVaultRead('ISMD5_UPDATE_GITHUB_TOKEN', false)
        ?: productionVaultRead('QUANGIT_UPDATE_GITHUB_TOKEN', false);
    $save('prepare_server_ssh');
    [$values['SERVER_SSH_KEY']] = productionServerCredential($public);
    if (!$public) {
        $save('register_deploy_key');
        $deployKey = productionVaultRead('github-deploy.pub', false);
        if ($deployKey !== '') productionRegisterDeployKey($token, $path, $deployKey);
    }
    $save('write_candidate_secrets');
    productionProvisionSecrets($token, $path, $candidate, $values, $public);
}

// This host-managed grant admits an already provisioned destination profile.
// It is independent of the repository/source approval and never contains secrets.
function productionDestinationProfileApproval(array $source, string $vault): array
{
    $identity = $source['identity'];
    $id = $identity['repositoryId'];
    $file = 'candidate-approval-' . $id . '.json';
    clearstatcache(true, $vault . '/' . $file);
    $raw = productionVaultRead($file, false, $vault);
    $approval = json_decode($raw, true, 12);
    $binding = [
        'version' => 1, 'purpose' => 'prepare_destination_profile',
        'identity' => $identity, 'sha' => $source['sha'], 'app' => $source['app'],
        'selection' => $source['selection'], 'anchorDigest' => productionSourceCurrentDigest($source['anchor']),
    ];
    $profile = $approval['profile'] ?? '';
    $actor = $source['connectionActor'];
    if (!is_array($approval) || !is_int($actor['id']) || $actor['id'] < 1 || !is_string($actor['login']) ||
        !preg_match('/^[A-Za-z0-9_-]{1,100}\[bot\]$/D', $actor['login']) ||
        array_diff_key($approval, $binding + array_fill_keys(['operationId', 'profile', 'configDigest', 'expiresAt'], true)) !== [] ||
        !is_string($approval['operationId'] ?? null) || !preg_match('/^[a-f0-9]{32}$/D', $approval['operationId']) ||
        !is_string($profile) || !productionProfile($profile) ||
        productionPublicProfile($profile) !== ($identity['visibility'] === 'public') ||
        !is_string($approval['configDigest'] ?? null) || !preg_match('/^[a-f0-9]{64}$/D', $approval['configDigest']) ||
        !is_int($approval['expiresAt'] ?? null) || $approval['expiresAt'] <= time()) {
        throw new ProductionUpdateFailure('prepare_destination_profile', 'source_approval_required', 409);
    }
    foreach ($binding as $field => $value) {
        if (($approval[$field] ?? null) !== $value) {
            throw new ProductionUpdateFailure('prepare_destination_profile', 'source_approval_required', 409);
        }
    }
    return $approval + ['approvalDigest' => hash('sha256', $raw)];
}

function productionRequireConnectionWorkflow(callable $read, string $path, string $sha): void
{
    $file = '.github/workflows/production-connection-check.yml';
    $blob = $read('verify_connection_workflow', 'GET', $path . '/contents/' . $file . '?ref=' . $sha);
    $content = ($blob['type'] ?? null) === 'file' && ($blob['path'] ?? null) === $file &&
        ($blob['encoding'] ?? null) === 'base64' && is_string($blob['content'] ?? null)
        ? base64_decode($blob['content'], true) : false;
    if ($content === false || !hash_equals(PRODUCTION_CONNECTION_WORKFLOW_SHA256, hash('sha256', $content))) {
        throw new ProductionUpdateFailure('verify_connection_workflow', 'source_workflow_unverified', 409);
    }
}

function productionDestinationProfileUsage(array $state, string $directory): string
{
    if (!is_string($state['operationId'] ?? null) || !preg_match('/^[a-f0-9]{32}$/D', $state['operationId'])) {
        throw new ProductionUpdateFailure('prepare_destination_profile', 'candidate_changed', 409);
    }
    return $directory . '/used-candidate-approval-' . $state['operationId'] . '.json';
}

function productionProvisionStage(string $requested, string $requestId, string $retry = '', ?callable $api = null,
    ?callable $prepare = null, ?callable $verifyOrigin = null, string $directory = PRODUCTION_UPDATE_STATE,
    ?callable $fingerprint = null, bool $forceCheck = false, bool $replace = false, ?int $restoreRevision = null,
    ?array $sourceVerification = null, ?callable $observeRuntime = null, string $vault = PRODUCTION_UPDATE_VAULT): array
{
    require_once __DIR__ . '/production-profiles.php';
    $fingerprint ??= $prepare === null ? 'productionProfileDigest' : static fn (bool $public): string => '';
    productionRepoPath($requested);
    $lock = productionLock('provision', $directory);
    $deployLock = null;
    try {
        $previous = productionReadProvision($directory);
        $verified = $previous['sourceVerification'] ?? null;
        $sourceVerification ??= $retry !== '' ? $verified : null;
        $selectionKeys = ['actor' => true, 'revision' => true];
        $sameSelection = array_intersect_key($verified ?? [], $selectionKeys) ===
            array_intersect_key($sourceVerification ?? [], $selectionKeys);
        if (($previous['requestId'] ?? null) === $requestId && $requestId !== '' &&
            ($previous['repository'] ?? null) === $requested) {
            if (!$sameSelection) throw new ProductionUpdateFailure('check_source_destination', 'candidate_changed', 409);
            if ($retry === '' && ($previous['restoreRevision'] ?? null) !== $restoreRevision)
                throw new ProductionUpdateFailure('restore_profile', 'candidate_changed', 409);
            return productionSetupEnvelope($previous, read: false);
        }
        $candidate = $previous['candidate'] ?? null;
        $live = $candidate && ($previous['status'] ?? '') === 'checking' && ($previous['phase'] ?? '') !== 'idle' &&
            $previous['requested'] + PRODUCTION_CANDIDATE_TTL > time();
        if (isset($previous['activation'])) {
            throw new ProductionUpdateFailure('activate_candidate', 'activation_reconcile_required', 409);
        }
        if ($retry === '' && $live) {
            if ($sameSelection && $restoreRevision === null && !isset($previous['restoreRevision']) && $previous['repository'] === $requested)
                return productionSetupEnvelope($previous, read: false);
            throw new ProductionUpdateFailure('verify_repository', 'candidate_already_pending', 409);
        }
        if ($retry !== '' && ($candidate !== $retry || ($previous['repository'] ?? '') !== $requested ||
            ($previous['status'] ?? '') === 'active' || ($previous['phase'] ?? '') === 'idle')) {
            throw new ProductionUpdateFailure('verify_repository', 'candidate_changed', 409);
        }
        $restoreRevision ??= $retry !== '' ? ($previous['restoreRevision'] ?? null) : null;
        if ($restoreRevision !== null || $sourceVerification !== null) $deployLock = productionLock('dispatch_deploy', $directory);
        $source = null;
        if ($sourceVerification !== null) {
            require_once __DIR__ . '/production-app.php';
            $source = productionVerifiedSetupSource($sourceVerification, $previous,
                $observeRuntime ?? 'observeSourceTransitionRuntime', $vault, $directory);
            if ($source['identity']['repository'] !== $requested)
                throw new ProductionUpdateFailure('verify_repository', 'source_selection_changed', 409);
        }
        if (($previous['activeRepositoryId'] ?? PRODUCTION_REPOSITORY_ID) !== PRODUCTION_REPOSITORY_ID && $source === null) {
            throw new ProductionUpdateFailure('verify_repository', 'source_transition_requires_check', 409);
        }
        $expected = $source['identity'] ?? null;
        $apiWasProvided = $api !== null;
        $selectedId = $source === null ? PRODUCTION_REPOSITORY_ID : $expected['repositoryId'];
        if ($api === null && $selectedId === PRODUCTION_REPOSITORY_ID) $api = productionSetupApi(true);
        $read = $api ?? productionVerifiedSetupReadApi($source, $vault);
        [$path, $public, $repositoryId, $identity] = productionVerifySetupRepository($read, $requested, $expected);
        $crossing = $source !== null && (string) $repositoryId !== $source['anchor']['repositoryId'];
        $activeApi = $read;
        if ($crossing && !$apiWasProvided) {
            $activeApi = productionSetupApi(readActivation: true, repositoryId: (int) $source['anchor']['repositoryId']);
        }
        $restore = null;
        if ($restoreRevision !== null) {
            $restore = productionRestorableProfile($previous, time(), $expected);
            if (($restore['revision'] ?? null) !== $restoreRevision || $restore['repository'] !== $requested ||
                (isset($previous['previousSource']) && $previous['previousSource'] !== $identity) ||
                productionPublicProfile($restore['profile']) !== $public) {
                throw new ProductionUpdateFailure('restore_profile', 'previous_profile_unavailable', 409);
            }
            $expectedProfile = $crossing ? $restore['profile'] : $previous['activeProfile'];
            if (productionActivationValue($read, $path) !== $expectedProfile)
                throw new ProductionUpdateFailure('restore_profile', 'activation_variable_changed', 409);
            if (productionReleaseBusy($read, $path, true))
                throw new ProductionUpdateFailure('restore_profile', 'operation_in_progress', 409);
        }
        if ($retry !== '' && $live && !in_array($previous['phase'] ?? '', ['validating', 'provisioning'], true)) {
            $observation = productionSetupObservation($previous, time(), $read, $requested, repositoryId: $repositoryId);
            if ($observation['status'] !== 'failed') {
                throw new ProductionUpdateFailure('read_connection_check', 'candidate_already_pending', 409);
            }
        }
        if ($retry !== '' && !$live) {
            $oldRun = productionLatestConnection($previous, $read, $path);
            if ($oldRun !== null && ($oldRun['status'] ?? '') !== 'completed') {
                throw new ProductionUpdateFailure('read_connection_check', 'candidate_already_pending', 409);
            }
        }
        $sha = productionSetupMainSha($read, $path, $source !== null);
        if ($source !== null) productionCheckVerifiedSetupSource($source, $identity, $path, $sha, $read, $activeApi);
        productionRequireConnectionScope($read, $path, $repositoryId);
        if ($crossing && $restore === null && productionActivationValue($read, $path) !== null) {
            throw new ProductionUpdateFailure('activate_candidate', 'activation_variable_changed', 409);
        }
        $approval = null;
        if ($repositoryId !== PRODUCTION_REPOSITORY_ID && $restore === null && $prepare === null) {
            if (!$crossing) {
                throw new ProductionUpdateFailure('write_candidate_secrets', 'source_workflow_unverified', 409);
            }
            $approval = productionDestinationProfileApproval($source, $vault);
            if ($retry !== '' || in_array($approval['profile'], [$previous['activeProfile'] ?? null,
                $previous['previousProfile'] ?? null], true)) {
                throw new ProductionUpdateFailure('prepare_destination_profile', 'candidate_changed', 409);
            }
        }
        $digest = $restore === null ? ($approval['configDigest'] ?? $fingerprint($public)) : $previous['previousConfigDigest'];
        $reuse = $restore === null && !$replace && $digest !== '' && ($previous['activeRepositoryId'] ?? null) === $repositoryId &&
            productionProfile((string) ($previous['activeProfile'] ?? '')) &&
            productionPublicProfile($previous['activeProfile']) === $public &&
            (($previous['activeConfigDigest'] ?? $digest) === $digest) &&
            productionActivationValue($read, $path) === $previous['activeProfile'];
        if ($reuse && !$forceCheck && $source === null && ($previous['status'] ?? '') === 'active' &&
            ($previous['activeConfigDigest'] ?? null) === $digest) return productionSetupEnvelope($previous, read: false);
        $profile = $restore['profile'] ?? $approval['profile'] ?? ($reuse ? $previous['activeProfile'] :
            ($retry !== '' && !$replace ? $retry :
                ($public ? PRODUCTION_PUBLIC_PROFILE_PREFIX : 'ISMD5_PROD_') . strtoupper(bin2hex(random_bytes(8))) . '_'));
        $state = array_intersect_key($previous, array_flip([
            'revision', 'activeProfile', 'activeRepository', 'activeRepositoryId', 'bootstrapRepositoryId', 'previousRepository', 'previousProfile',
            'activeConfigDigest', 'activeSource', 'previousSource', 'previousRetainUntil', 'previousConnection', 'previousConfigDigest',
        ])) + [
            'repository' => $requested, 'repositoryId' => $repositoryId, 'candidate' => $profile, 'sha' => $sha,
            'requested' => time(), 'requestId' => $requestId, 'operationId' => $approval['operationId'] ?? $requestId,
            'configDigest' => $digest, 'reused' => $reuse,
        ];
        if ($approval !== null) {
            $state['destinationApproval'] = $approval['approvalDigest'];
            $state['destinationConnectionActor'] = $source['connectionActor'];
            $usage = productionDestinationProfileUsage($state, $directory);
            if (file_exists($usage) || is_link($usage)) {
                throw new ProductionUpdateFailure('prepare_destination_profile', 'candidate_changed', 409);
            }
        }
        if ($identity !== null) $state['candidateSource'] = $identity;
        if ($restore !== null) $state['restoreRevision'] = $restoreRevision;
        if ($source !== null) $state['sourceVerification'] = $source['selection'];
        $activeConnection = productionProvisionActiveConnection($previous);
        if ($activeConnection !== null) $state['activeConnection'] = $activeConnection;
        productionSavePhase($state, 'validating', 'verify_workflows', directory: $directory);
        try {
            foreach (['deploy', 'full-ci', 'release-evidence', 'production-connection-check'] as $workflow) {
                $config = $read('verify_' . $workflow, 'GET', $path . '/actions/workflows/' . $workflow . '.yml');
                if (($config['state'] ?? '') !== 'active') {
                    throw new ProductionUpdateFailure('verify_' . $workflow, 'workflow_disabled');
                }
            }
            productionVerifySetupOrigin($sha, $requested, $repositoryId, $read, $vault, $verifyOrigin);
            if ($public) productionCheckPublicEnvironment($read, $path);
            if ($restore === null && $approval === null) {
                productionProfileTrack($profile, $requested, $directory, repositoryId: $repositoryId);
            }
            if (!$reuse && $restore === null && $approval === null) {
                $save = static function (string $step) use (&$state, $directory): void {
                    productionSavePhase($state, 'provisioning', $step, directory: $directory);
                };
                if ($prepare === null) productionStageCredentials($path, $profile, $save, $public, $repositoryId);
                else $prepare($path, $profile, $save, $public);
            }
            if ($restore === null && $approval === null) $state['configDigest'] = $fingerprint($public);
            [, $confirmedPublic, , $confirmedIdentity] = productionVerifySetupRepository($read, $requested, $expected);
            if ($confirmedPublic !== $public) throw new ProductionUpdateFailure('verify_repository', 'repository_visibility_changed', 409);
            if ($identity !== $confirmedIdentity) throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);
            if ($source !== null) {
                productionVerifiedSetupSource($source['selection'], $state,
                    $observeRuntime ?? 'observeSourceTransitionRuntime', $vault, $directory);
                if (productionSetupMainSha($read, $path, true) !== $sha)
                    throw new ProductionUpdateFailure('verify_repo_main', 'main_sha_changed', 409);
            }
            if ($approval !== null) {
                productionRequireConnectionWorkflow($read, $path, $sha);
                if (productionDestinationProfileApproval($source, $vault) !== $approval) {
                    throw new ProductionUpdateFailure('prepare_destination_profile', 'source_approval_required', 409);
                }
                productionProfileTrack($profile, $requested, $directory, repositoryId: $repositoryId);
                // provision lock serializes this one-use record with candidate writes.
                productionWrite($usage, ['approvalDigest' => $approval['approvalDigest']]);
            }
        } catch (ProductionUpdateFailure $error) {
            productionSavePhase($state, 'failed', $error->step, $error->result(), $directory);
            throw $error;
        }

        // A crash after this write can mean GitHub accepted the request. Reconcile by the unique profile.
        productionSavePhase($state, 'dispatch_pending', 'dispatch_connection_check', directory: $directory);
        try {
            $inputs = ['profile' => $profile, 'sha' => $sha,
                'operation_id' => $state['operationId'], 'credential_digest' => $state['configDigest']];
            if ($repositoryId !== PRODUCTION_REPOSITORY_ID) $inputs['repository_id'] = (string) $repositoryId;
            $api ??= $approval === null ? productionSetupApi(true, repositoryId: $repositoryId) :
                productionVerifiedSetupApi($source, $vault, 'dispatch');
            if ($approval !== null) {
                if (productionSetupMainSha($read, $path, true) !== $sha)
                    throw new ProductionUpdateFailure('verify_repo_main', 'main_sha_changed', 409);
                if (productionDestinationProfileApproval($source, $vault) !== $approval)
                    throw new ProductionUpdateFailure('prepare_destination_profile', 'source_approval_required', 409);
            }
            $api('dispatch_connection_check', 'POST', $path . '/actions/workflows/production-connection-check.yml/dispatches', [
                'ref' => 'main', 'inputs' => $inputs,
            ]);
        } catch (ProductionUpdateFailure $error) {
            $permanent = in_array($error->getCode(), [401, 403, 404, 409, 422, 429], true);
            productionSavePhase($state, $permanent ? 'failed' : 'dispatch_pending', $error->step, $error->result(), $directory);
            if ($permanent) throw $error;
            return productionSetupEnvelope($state, read: false);
        }
        $state['dispatchAccepted'] = true;
        productionSavePhase($state, 'dispatch_pending', 'read_connection_check', directory: $directory);
        return productionSetupEnvelope($state, read: false);
    } finally {
        if ($deployLock) fclose($deployLock);
        fclose($lock);
    }
}

function productionProvisionCancel(string $requested, string $candidate, string $directory = PRODUCTION_UPDATE_STATE, ?string $operation = null): array
{
    $lock = productionLock('provision', $directory);
    try {
        $state = productionReadProvision($directory);
        if (($state['repository'] ?? null) !== $requested || ($state['candidate'] ?? null) !== $candidate ||
            ($state['status'] ?? '') === 'active' || ($operation !== null && ($state['operationId'] ?? null) !== $operation)) {
            throw new ProductionUpdateFailure('cancel_candidate', 'candidate_changed', 409);
        }
        if (isset($state['activation'])) {
            throw new ProductionUpdateFailure('activate_candidate', 'activation_reconcile_required', 409);
        }
        if (($state['phase'] ?? '') !== 'idle') productionSavePhase($state, 'idle', 'cancel_candidate', directory: $directory);
        return productionSetupEnvelope($state, read: false);
    } finally {
        fclose($lock);
    }
}

function productionActivationValue(callable $api, string $path): ?string
{
    try {
        $response = $api('read_activation_variable', 'GET', $path . '/actions/variables/' . PRODUCTION_PROFILE_VARIABLE);
        $value = $response['value'] ?? null;
        if (!is_string($value)) throw new ProductionUpdateFailure('read_activation_variable', 'github_invalid_response');
        return $value;
    } catch (ProductionUpdateFailure $error) {
        if ($error->getCode() === 404) return null;
        throw $error;
    }
}

function productionActivationReceipt(array $state): ?array
{
    $activation = $state['activation'] ?? null;
    if (!is_array($activation) || ($activation['sha'] ?? null) !== ($state['sha'] ?? null) ||
        ($activation['profile'] ?? null) !== ($state['candidate'] ?? null) ||
        ($activation['operationId'] ?? null) !== ($state['operationId'] ?? null) ||
        ($activation['repositoryId'] ?? null) !== ($state['repositoryId'] ?? PRODUCTION_REPOSITORY_ID) ||
        ($activation['sourceVerification'] ?? null) !== ($state['sourceVerification'] ?? null) ||
        ($activation['destinationApproval'] ?? null) !== ($state['destinationApproval'] ?? null) ||
        !is_int($activation['runId'] ?? null) || $activation['runId'] < 1 ||
        !is_int($activation['attempt'] ?? null) || $activation['attempt'] < 1) return null;
    return $activation;
}

function productionActivationWriteObserved(array $receipt, callable $api, string $path): bool
{
    // A value that was already present does not prove an activation write occurred.
    return array_key_exists('previousHash', $receipt) &&
        $receipt['previousHash'] !== hash('sha256', $receipt['profile']) &&
        productionActivationValue($api, $path) === $receipt['profile'];
}

function productionFinalizeActivation(array $state, array $receipt, ?callable $commit, string $directory): array
{
    unset($state['activation']);
    $requested = $state['repository'];
    $candidate = $state['candidate'];
    if (($state['activeProfile'] ?? null) !== $candidate ||
        ($state['activeRepositoryId'] ?? $receipt['repositoryId']) !== $receipt['repositoryId']) {
        $state['previousProfile'] = $state['activeProfile'] ?? null;
        $state['previousRepository'] = $state['activeRepository'] ?? null;
        $state['previousConfigDigest'] = $state['activeConfigDigest'] ?? null;
        $state['previousSource'] = $state['activeSource'] ?? null;
        $state['previousRetainUntil'] = time() + 86400;
        $state['previousConnection'] = productionProvisionActiveConnection($state);
        require_once __DIR__ . '/production-profiles.php';
        if (is_string($state['previousProfile'])) productionProfileTrack($state['previousProfile'], $state['previousRepository'] ?? $requested,
            $directory, $state['previousRetainUntil'], $state['activeRepositoryId'] ?? $receipt['repositoryId']);
    }
    $state['activeConfigDigest'] = $state['configDigest'] ?? null;
    $state['activeProfile'] = $candidate;
    $state['activeRepository'] = $requested;
    $state['activeRepositoryId'] = $receipt['repositoryId'];
    $state['bootstrapRepositoryId'] = PRODUCTION_REPOSITORY_ID;
    if (is_array($receipt['identity'] ?? null)) $state['activeSource'] = $receipt['identity'];
    else unset($state['activeSource']);
    $state['checkedAt'] = gmdate('c');
    $state['runId'] = $receipt['runId'];
    $state['attempt'] = $receipt['attempt'];
    $state['activeConnection'] = [
        'repository' => $requested, 'repositoryId' => (string) $state['activeRepositoryId'], 'profile' => $candidate,
        'revision' => ($state['revision'] ?? 0) + 1, 'connectionSha' => $receipt['sha'],
        'runId' => $state['runId'], 'attempt' => $state['attempt'],
    ];
    ($commit ?? 'productionSavePhase')($state, 'active', 'activate_candidate', null, $directory);
    return productionSetupEnvelope($state, read: false);
}

function productionProvisionActivate(string $requested, string $candidate, ?callable $api = null,
    ?callable $verifyOrigin = null, ?callable $commit = null, string $directory = PRODUCTION_UPDATE_STATE, ?string $operation = null,
    ?callable $observeRuntime = null, string $vault = PRODUCTION_UPDATE_VAULT): array
{
    $lock = productionLock('provision', $directory);
    $deployLock = null;
    try {
        $state = productionReadProvision($directory);
        if (($state['repository'] ?? null) !== $requested || ($state['candidate'] ?? null) !== $candidate ||
            (($operation !== null || isset($state['destinationApproval'])) && ($state['operationId'] ?? null) !== $operation)) {
            throw new ProductionUpdateFailure('activate_candidate', 'candidate_changed', 409);
        }
        if (($state['status'] ?? '') === 'active') return productionSetupEnvelope($state, read: false);
        $receipt = productionActivationReceipt($state);
        if (isset($state['activation']) && $receipt === null)
            throw new ProductionUpdateFailure('activate_candidate', 'activation_reconcile_required', 409);
        $expired = $state['requested'] + PRODUCTION_CANDIDATE_TTL <= time();
        if (($state['status'] ?? '') !== 'checking' || in_array($state['phase'] ?? '', ['validating', 'provisioning', 'idle'], true) ||
            ($expired && $receipt === null)) {
            throw new ProductionUpdateFailure('activate_candidate', 'candidate_missing_or_expired', 409);
        }
        $recordedId = $state['repositoryId'] ?? PRODUCTION_REPOSITORY_ID;
        $activeId = $state['activeRepositoryId'] ?? PRODUCTION_REPOSITORY_ID;
        $crossing = $recordedId !== $activeId;
        $expected = productionSetupCandidateScope($state);
        if (($recordedId !== PRODUCTION_REPOSITORY_ID || $activeId !== PRODUCTION_REPOSITORY_ID) && $expected === null) {
            throw new ProductionUpdateFailure('verify_repository', 'source_transition_requires_check', 409);
        }
        $apiWasProvided = $api !== null;
        $approvedProfile = isset($state['destinationApproval']);
        $api ??= productionSetupApi(!$approvedProfile, readActivation: $approvedProfile, repositoryId: $recordedId,
            readEnvironment: $approvedProfile && ($expected['visibility'] ?? null) === 'public');
        [$path, $public, $repositoryId, $identity] = productionVerifySetupRepository($api, $requested, $expected);
        if ($recordedId !== $repositoryId)
            throw new ProductionUpdateFailure('verify_repository', 'repository_id_mismatch', 409);
        if ($public !== productionPublicProfile($candidate)) {
            throw new ProductionUpdateFailure('verify_repository', 'repository_visibility_changed', 409);
        }
        if ((isset($state['candidateSource']) && $state['candidateSource'] !== $identity) ||
            (isset($receipt['identity']) && $receipt['identity'] !== $identity))
            throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);
        $deployLock = productionLock('dispatch_deploy', $directory);
        if ($receipt !== null && productionActivationWriteObserved($receipt, $api, $path)) {
            if (($crossing || $recordedId !== PRODUCTION_REPOSITORY_ID) && ($receipt['identity'] ?? null) !== $identity) {
                throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);
            }
            if ($recordedId !== PRODUCTION_REPOSITORY_ID) {
                require_once __DIR__ . '/production-app.php';
                productionRequireScopedSourceApproval($identity, $receipt['sha'], $vault);
            }
            // The prior write took effect. Record its original proof without issuing another write.
            return productionFinalizeActivation($state, $receipt + ['identity' => $identity], $commit, $directory);
        }
        if ($expired) throw new ProductionUpdateFailure('activate_candidate', 'candidate_missing_or_expired', 409);
        $observation = productionSetupObservation($state, time(), $api, $requested, true, repositoryId: $repositoryId);
        if (($observation['canActivate'] ?? false) !== true ||
            !in_array($observation['activationReason'], [null, 'activation_reconcile_required'], true)) {
            throw new ProductionUpdateFailure('read_connection_check',
                $observation['activationReason'] ?? 'connection_check_pending', 409);
        }
        productionVerifySetupOrigin($state['sha'], $requested, $repositoryId, $api, $vault, $verifyOrigin);
        $before = productionActivationValue($api, $path);
        $marker = $before === null ? null : hash('sha256', $before);
        $restoring = isset($state['restoreRevision']);
        if ($restoring) {
            $restore = productionRestorableProfile($state, time(), $expected);
            if (($restore['revision'] ?? null) !== $state['restoreRevision'] || $restore['profile'] !== $candidate ||
                $restore['repository'] !== $requested || ($state['configDigest'] ?? null) !== $state['previousConfigDigest'] ||
                (isset($state['previousSource']) && $state['previousSource'] !== $identity)) {
                throw new ProductionUpdateFailure('restore_profile', 'previous_profile_unavailable', 409);
            }
            $expectedProfile = $crossing ? $restore['profile'] : $state['activeProfile'];
            if (!isset($state['activation']) && $before !== $expectedProfile)
                throw new ProductionUpdateFailure('restore_profile', 'activation_variable_changed', 409);
        }
        if (!isset($state['activation'])) {
            if (($crossing && !$restoring && $before !== null) ||
                ($before === $candidate && !($state['reused'] ?? false) && !($crossing && $restoring))) {
                throw new ProductionUpdateFailure('activate_candidate', 'activation_variable_changed', 409);
            }
        } elseif ($before !== $candidate && $marker !== ($state['activation']['previousHash'] ?? null)) {
            throw new ProductionUpdateFailure('activate_candidate', 'activation_variable_changed', 409);
        }
        // Recheck the name before mutating. GitHub redirects are refused by the transport.
        [, $confirmedPublic, , $confirmedIdentity] = productionVerifySetupRepository($api, $requested, $expected);
        if ($confirmedPublic !== $public) throw new ProductionUpdateFailure('verify_repository', 'repository_visibility_changed', 409);
        if ($confirmedIdentity !== $identity) throw new ProductionUpdateFailure('verify_repository', 'current_source_mismatch', 409);
        if ($public) productionCheckPublicEnvironment($api, $path);
        productionRequireConnectionScope($api, $path, $repositoryId);
        $latest = productionLatestConnection($state, $api, $path);
        if (($latest['id'] ?? null) !== $observation['runId'] || ($latest['run_attempt'] ?? null) !== $observation['attempt'] ||
            ($latest['status'] ?? '') !== 'completed' || ($latest['conclusion'] ?? '') !== 'success') {
            throw new ProductionUpdateFailure('read_connection_check', 'connection_attempt_mismatch', 409);
        }
        if (!$restoring && !$approvedProfile && !empty($state['configDigest']) && $verifyOrigin === null) {
            if ($repositoryId !== PRODUCTION_REPOSITORY_ID) {
                throw new ProductionUpdateFailure('activate_candidate', 'source_workflow_unverified', 409);
            }
            require_once __DIR__ . '/production-profiles.php';
            if (productionProfileDigest($public) !== $state['configDigest']) {
                throw new ProductionUpdateFailure('activate_candidate', 'profile_configuration_changed', 409);
            }
        }
        $source = null;
        if (isset($state['sourceVerification'])) {
            require_once __DIR__ . '/production-app.php';
            $source = productionVerifiedSetupSource($state['sourceVerification'], $state,
                $observeRuntime ?? 'observeSourceTransitionRuntime', $vault, $directory);
            $activeApi = $crossing && !$apiWasProvided
                ? productionSetupApi(readActivation: true, repositoryId: (int) $source['anchor']['repositoryId'])
                : $api;
            productionCheckVerifiedSetupSource($source, $identity, $path, $state['sha'], $api, $activeApi);
        }
        if (productionSetupMainSha($api, $path, isset($state['sourceVerification'])) !== $state['sha'])
            throw new ProductionUpdateFailure('verify_repo_main', 'main_sha_changed', 409);
        if (productionActivationValue($api, $path) !== $before)
            throw new ProductionUpdateFailure('activate_candidate', 'activation_variable_changed', 409);
        if ($state['requested'] + PRODUCTION_CANDIDATE_TTL <= time())
            throw new ProductionUpdateFailure('activate_candidate', 'candidate_missing_or_expired', 409);
        if ($restoring && $state['previousRetainUntil'] <= time())
            throw new ProductionUpdateFailure('restore_profile', 'previous_profile_unavailable', 409);
        $write = $api;
        if ($approvedProfile) {
            if ($source === null || $restoring || !$crossing) {
                throw new ProductionUpdateFailure('activate_candidate', 'source_transition_requires_check', 409);
            }
            productionRequireConnectionWorkflow($api, $path, $state['sha']);
            $approval = productionDestinationProfileApproval($source, $vault);
            if ($approval['approvalDigest'] !== $state['destinationApproval'] ||
                $approval['operationId'] !== $state['operationId'] || $approval['profile'] !== $candidate ||
                $approval['configDigest'] !== $state['configDigest'] ||
                $source['connectionActor'] !== ($state['destinationConnectionActor'] ?? null) ||
                productionRead(productionDestinationProfileUsage($state, $directory)) !==
                    ['approvalDigest' => $approval['approvalDigest']]) {
                throw new ProductionUpdateFailure('activate_candidate', 'source_approval_required', 409);
            }
            if (!$apiWasProvided) $write = productionVerifiedSetupApi($source, $vault, 'activate');
            if (productionSetupMainSha($api, $path, true) !== $state['sha'])
                throw new ProductionUpdateFailure('verify_repo_main', 'main_sha_changed', 409);
            if (productionDestinationProfileApproval($source, $vault) !== $approval)
                throw new ProductionUpdateFailure('activate_candidate', 'source_approval_required', 409);
            if (productionActivationValue($api, $path) !== $before)
                throw new ProductionUpdateFailure('activate_candidate', 'activation_variable_changed', 409);
        }
        $receipt = ['previousHash' => $marker, 'repositoryId' => $repositoryId, 'sha' => $state['sha'],
            'profile' => $candidate, 'operationId' => $state['operationId'] ?? null,
            'runId' => $observation['runId'], 'attempt' => $observation['attempt'], 'identity' => $identity];
        if (isset($state['sourceVerification'])) $receipt['sourceVerification'] = $state['sourceVerification'];
        if ($approvedProfile) $receipt['destinationApproval'] = $state['destinationApproval'];
        if (($state['activation'] ?? null) !== $receipt) {
            $state['activation'] = $receipt;
            productionSavePhase($state, 'dispatch_pending', 'activate_candidate', directory: $directory);
        }
        if ($before === null) {
            $write('activate_candidate', 'POST', $path . '/actions/variables', [
                'name' => PRODUCTION_PROFILE_VARIABLE, 'value' => $candidate,
            ]);
        } elseif ($before !== $candidate) {
            $write('activate_candidate', 'PATCH', $path . '/actions/variables/' . PRODUCTION_PROFILE_VARIABLE, ['value' => $candidate]);
        }
        if (productionActivationValue($api, $path) !== $candidate) {
            throw new ProductionUpdateFailure('activate_candidate', 'activation_reconcile_required', 409);
        }
        return productionFinalizeActivation($state, $receipt, $commit, $directory);
    } finally {
        if ($deployLock) fclose($deployLock);
        fclose($lock);
    }
}
