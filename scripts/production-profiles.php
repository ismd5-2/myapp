<?php
declare(strict_types=1);
require_once __DIR__ . '/production-provision.php';

const PRODUCTION_PROFILE_SUFFIXES = ['SERVER_HOST', 'SERVER_USER', 'SERVER_PORT', 'SERVER_SSH_KEY'];

function productionProfileDigest(bool $public): string
{
    $values = [];
    foreach (['SERVER_HOST', 'SERVER_USER', 'SERVER_PORT'] as $name) $values[] = productionVaultRead($name);
    $key = PRODUCTION_UPDATE_VAULT . '/' . ($public ? 'PUBLIC_SERVER_SSH_KEY' : 'SERVER_SSH_KEY');
    if (productionVaultRead(basename($key), false) === '') return '';
    $parts = explode(' ', productionSshKeygen(['-y', '-P', '', '-f', $key]));
    $values[] = implode(' ', array_slice($parts, 0, 2));
    return hash('sha256', implode("\n", $values));
}

function productionProfileManaged(mixed $record, int $repositoryId): bool
{
    return is_array($record) && ($record['repositoryId'] ?? null) === $repositoryId &&
        ($record['environment'] ?? PRODUCTION_PUBLIC_ENVIRONMENT) === PRODUCTION_PUBLIC_ENVIRONMENT;
}

function productionProfileTrack(string $profile, string $repository, string $directory, ?int $retireAt = null,
    int $repositoryId = PRODUCTION_REPOSITORY_ID): void
{
    if (!productionPublicProfile($profile) || !productionProfile($profile)) return;
    $file = $directory . '/profiles.json';
    $ledger = productionRead($file);
    $ledger['profiles'][$profile] ??= ['repositoryId' => $repositoryId, 'createdAt' => time()];
    if (!productionProfileManaged($ledger['profiles'][$profile], $repositoryId)) return;
    $ledger['profiles'][$profile]['repository'] = $repository;
    $ledger['profiles'][$profile]['environment'] = PRODUCTION_PUBLIC_ENVIRONMENT;
    if ($retireAt !== null) $ledger['profiles'][$profile]['retireAt'] = $retireAt;
    productionWrite($file, $ledger);
}

function productionProfileNames(callable $api, string $path): array
{
    $names = [];
    $expected = null;
    for ($page = 1; $page <= 100; $page++) {
        $data = $api('read_profile_secrets', 'GET', $path . '?per_page=100&page=' . $page);
        if (!is_int($data['total_count'] ?? null) || !is_array($data['secrets'] ?? null) ||
            ($expected !== null && $expected !== $data['total_count'])) {
            throw new ProductionUpdateFailure('read_profile_secrets', 'github_invalid_response');
        }
        $expected = $data['total_count'];
        foreach ($data['secrets'] as $item) {
            if (!is_string($item['name'] ?? null) || isset($names[$item['name']])) {
                throw new ProductionUpdateFailure('read_profile_secrets', 'github_invalid_response');
            }
            $names[$item['name']] = true;
        }
        if (count($names) === $expected) return $names;
        if (count($data['secrets']) !== 100) break;
    }
    throw new ProductionUpdateFailure('read_profile_secrets', 'profile_inventory_incomplete');
}

function productionProfileBusy(callable $api, string $path): bool
{
    // Any nonterminal workflow can still be waiting for an environment or SSH credential.
    foreach (['queued', 'in_progress', 'waiting', 'pending', 'requested'] as $status) {
        $data = $api('read_profile_runs', 'GET', $path . '/actions/runs?status=' . $status . '&per_page=1');
        if (!is_int($data['total_count'] ?? null) || !is_array($data['workflow_runs'] ?? null)) {
            throw new ProductionUpdateFailure('read_profile_runs', 'github_invalid_response');
        }
        if ($data['total_count'] > 0) return true;
    }
    return false;
}

function productionProfiles(string $action = 'preview', ?callable $api = null,
    string $directory = PRODUCTION_UPDATE_STATE, ?int $now = null): array
{
    if (!in_array($action, ['preview', 'cleanup'], true)) throw new InvalidArgumentException('profile_action');
    $now ??= time();
    $lock = productionLock('provision', $directory);
    $deploy = null;
    try {
        $deploy = productionLock('dispatch_deploy', $directory);
        $api ??= productionSetupApi(true);
        $repository = productionCanonicalRepository($api);
        [$path, $public, $repositoryId] = productionVerifySetupRepository($api, $repository);
        if (!$public) return ['profiles' => [], 'deferred' => 'repository_not_public'];
        productionCheckPublicEnvironment($api, $path);
        $endpoint = $path . '/environments/' . PRODUCTION_PUBLIC_ENVIRONMENT . '/secrets';
        $names = productionProfileNames($api, $endpoint);
        $active = productionActivationValue($api, $path);
        $state = productionReadProvision($directory);
        if (!productionProfile((string) $active) || ($state['activeProfile'] ?? null) !== $active ||
            ($state['activeRepositoryId'] ?? $repositoryId) !== $repositoryId || isset($state['activation'])) {
            throw new ProductionUpdateFailure('cleanup_profiles', 'activation_reconcile_required', 409);
        }
        $protected = array_fill_keys(array_filter([$active, $state['activeProfile'] ?? null]), true);
        if (($state['previousRetainUntil'] ?? PHP_INT_MAX) > $now && isset($state['previousProfile'])) {
            $protected[$state['previousProfile']] = true;
        }
        if (isset($state['candidate']) && (($state['requested'] ?? 0) + PRODUCTION_CANDIDATE_TTL > $now ||
            ($state['status'] ?? '') === 'checking')) {
            $protected[$state['candidate']] = true;
        }
        $file = $directory . '/profiles.json';
        $ledger = productionRead($file);
        $busy = productionProfileBusy($api, $path);
        $groups = [];
        foreach (array_keys($names) as $name) {
            if (!preg_match('/^((?:ISMD5|QUANGIT)_PROD_PUBLIC_[A-F0-9]{16}_)(SERVER_HOST|SERVER_USER|SERVER_PORT|SERVER_SSH_KEY)$/D', $name, $m)) continue;
            $groups[$m[1]][] = $name;
        }
        $result = ['profiles' => [], 'deferred' => $busy ? 'operation_in_progress' : null, 'deleted' => 0];
        foreach ($groups as $profile => $secrets) {
            $record = $ledger['profiles'][$profile] ?? null;
            $reason = isset($protected[$profile]) ? 'profile_protected' :
                (!productionProfileManaged($record, $repositoryId) ? 'profile_unmanaged' :
                    (($record['retireAt'] ?? (($record['createdAt'] ?? $now) + 86400)) > $now ? 'profile_retention' : null));
            $row = ['profile' => $profile, 'count' => count($secrets), 'reason' => $reason, 'deleted' => []];
            if ($action === 'cleanup' && !$busy && $reason === null) {
                // Reconcile again before every group. Unknown results always defer deletion.
                if (productionActivationValue($api, $path) !== $active || productionProfileBusy($api, $path)) {
                    throw new ProductionUpdateFailure('cleanup_profiles', 'operation_in_progress', 409);
                }
                foreach ($secrets as $name) {
                    try { $api('delete_profile_secret', 'DELETE', $endpoint . '/' . $name); }
                    catch (ProductionUpdateFailure $error) { if ($error->getCode() !== 404) throw $error; }
                    $ledger['profiles'][$profile]['deleted'][$name] = $now;
                    productionWrite($file, $ledger);
                    $row['deleted'][] = $name;
                    $result['deleted']++;
                }
                unset($ledger['profiles'][$profile]);
                productionWrite($file, $ledger);
            }
            $result['profiles'][] = $row;
        }
        $ledger[$action === 'cleanup' ? 'lastCleanup' : 'lastInspected'] = $now;
        productionWrite($file, $ledger);
        return $result;
    } finally {
        if ($deploy) fclose($deploy);
        fclose($lock);
    }
}

function productionProfilesSchedule(): void
{
    $ledger = productionRead(PRODUCTION_UPDATE_STATE . '/profile-schedule.json');
    if (($ledger['scheduledAt'] ?? 0) + 3600 > time()) return;
    $lock = productionLock('profile_schedule');
    try {
        $ledger = productionRead(PRODUCTION_UPDATE_STATE . '/profile-schedule.json');
        if (($ledger['scheduledAt'] ?? 0) + 3600 > time()) return;
        $ledger['scheduledAt'] = time();
        productionWrite(PRODUCTION_UPDATE_STATE . '/profile-schedule.json', $ledger);
        $service = is_file('/etc/systemd/system/quangit-profile-cleanup.timer')
            ? 'quangit-profile-cleanup.service' : 'ismd5-profile-cleanup.service';
        $process = proc_open(['/usr/bin/systemctl', '--no-block', 'start', $service],
            [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
        if (is_resource($process)) proc_close($process);
    } finally { fclose($lock); }
}

if (($argv[1] ?? '') === '--cleanup' && realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    try { productionProfiles('cleanup'); }
    catch (ProductionUpdateFailure $error) { exit($error->reason === 'operation_in_progress' ? 0 : 1); }
    catch (Throwable $error) { exit(1); }
}
