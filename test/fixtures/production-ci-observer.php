<?php
declare(strict_types=1);

require __DIR__ . '/../../scripts/production-ci-observer.php';

function check(bool $condition, string $label): void
{
    if (!$condition) throw new RuntimeException($label);
}

function rejected(string $reason, callable $test): void
{
    try {
        $test();
    } catch (CiObserverFailure|ProductionUpdateFailure $error) {
        check($reason === $error->reason, $reason . ' returned ' . $error->reason);
        return;
    }
    throw new RuntimeException('expected ' . $reason);
}

umask(0077);
$dir = sys_get_temp_dir() . '/quangit-observer-' . bin2hex(random_bytes(8));
mkdir($dir, 0700);
$checkAt = 1796500000;
$open = ['op' => 'open', 'version' => 1, 'passId' => str_repeat('b', 32)];
$key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
openssl_pkey_export($key, $pem);
$credentials = ['appId' => '100', 'installationId' => '200', 'privateKeyPem' => $pem, 'appliedRevision' => 2];
$app = ['version' => 1, 'revision' => 3, 'active' => $credentials];
$provisionFile = productionProvisionRecord($dir);
$appFile = $dir . '/' . PRODUCTION_APP_RECORD;
$write = static function (array $record, array $app) use ($provisionFile, $appFile): void {
    productionWrite($provisionFile, $record);
    productionWrite($appFile, $app);
};
$binding = static fn () => ciObserverBinding($dir, $dir);

try {
    $unexpected = static fn () => throw new RuntimeException('probe read credentials or GitHub');
    $probe = new CiObserverSession($unexpected, $unexpected, static fn () => 1);
    rejected('observer_invalid_arguments', static fn () => $probe->dispatch(['op' => 'probe', 'target' => 'example.test']));
    check($probe->dispatch(['op' => 'probe']) === ['version' => 1, 'authority' => 'observation_only'], 'probe transport');
    rejected('observer_session_finished', static fn () => $probe->dispatch($open));
    foreach (['public', 'private'] as $visibility) {
        $private = $visibility === 'private';
        $id = $private ? 7123 : PRODUCTION_REPOSITORY_ID;
        $owner = $private ? ['id' => 8011, 'login' => 'observer-lab', 'type' => 'Organization'] :
            ['id' => 362780920, 'login' => 'ismd5-2', 'type' => 'User'];
        $name = $owner['login'] . '/myapp';
        $profile = 'QUANGIT_PROD_' . ($private ? '' : 'PUBLIC_') . 'AABBCCDDEEFF1122_';
        $source = ['repository' => $name, 'repositoryId' => $id, 'visibility' => $visibility,
            'ownerId' => $owner['id'], 'ownerType' => $owner['type']];
        $connection = ['repository' => $name, 'repositoryId' => (string) $id, 'profile' => $profile,
            'revision' => 5, 'connectionSha' => str_repeat('a', 40), 'runId' => 25, 'attempt' => 1];
        $record = ['status' => 'active', 'revision' => 5, 'activeRepository' => $name, 'activeRepositoryId' => $id,
            'activeProfile' => $profile, 'activeSource' => $source, 'activeConnection' => $connection,
            'activeConfigDigest' => str_repeat('e', 64)];
        if ($private) {
            rejected('observer_active_source_required', static function () use ($write, $binding, $app, $record) {
                $copy = $record;
                unset($copy['activeSource']);
                $write($copy, $app);
                $binding();
            });
            $write($record, $app);
            rejected('source_approval_required', $binding);
            productionWrite($dir . '/repository-approval-' . $id . '.json', [
                'version' => 1, 'repository' => $name, 'repositoryId' => (string) $id, 'ownerId' => (string) $owner['id'],
                'ownerType' => $owner['type'], 'visibility' => $visibility, 'appId' => '100', 'installationId' => '200',
                'mainSha' => $connection['connectionSha'], 'expiresAt' => time() + 3600,
            ]);
        }
        $write($record, $app);
        [$initial] = $binding();
        $write($record + ['candidate' => $profile, 'repository' => $name, 'sha' => str_repeat('b', 40), 'requested' => time()],
            array_replace($app, ['revision' => 4, 'draft' => ['installationId' => '999']]));
        check($binding()[0] === $initial, 'draft does not alter any context field');
        $write($record + ['activation' => ['profile' => $profile]], $app);
        rejected('activation_reconcile_required', $binding);
        $write($record, $app + ['pending' => []]);
        rejected('activation_reconcile_required', $binding);
        $write(array_replace($record, ['revision' => 4]), $app);
        rejected('current_source_mismatch', $binding);
        $rotated = array_replace($app, ['revision' => 5, 'active' => array_replace($credentials, ['appliedRevision' => 5])]);
        $write($record, $rotated);
        [$new] = $binding();
        check($initial['policyDigest'] === $new['policyDigest'] && $initial['configDigest'] !== $new['configDigest'],
            'auth revision changes config without changing policy');
        $write($record, $app);

        $repo = ['id' => $id, 'full_name' => $name, 'owner' => $owner, 'visibility' => $visibility,
            'private' => $private, 'fork' => false, 'archived' => false, 'disabled' => false, 'default_branch' => 'main',
            'description' => 'excluded fixture metadata'];
        $token = 'ghs_' . str_repeat('opaque.-_', 80);
        $now = $checkAt;
        $mints = 0;
        $requests = [];
        $fail = '';
        $perms = CI_OBSERVER_PERMISSIONS;
        $request = static function (string $step, string $auth, string $method, string $path, ?array $body = null)
            use (&$requests, &$mints, &$perms, &$repo, &$now, &$fail, $token, $id, $owner, $name): array {
            $requests[] = [$method, $path];
            if ($method === 'POST') {
                check($path === '/app/installations/200/access_tokens' && $body === [
                    'repository_ids' => [$id], 'permissions' => CI_OBSERVER_PERMISSIONS,
                ] && substr_count($auth, '.') === 2, 'scope and internal JWT');
                $mints++;
                return [['token' => $fail === 'unsafe' ? $token . "\r\n" : $token,
                    'expires_at' => gmdate('Y-m-d\TH:i:s\Z', $now + ($fail === 'past' ? -1 : 300)),
                    'repositories' => [['id' => $fail === 'wrong-scope' ? $id + 1 : $id]]], false];
            }
            check($method === 'GET' && $body === null, 'observer data call is GET');
            if ($path === '/app') return [['id' => 100, 'slug' => 'quangit-observer'], false];
            if ($path === '/app/installations/200') return [['id' => 200, 'app_id' => 100,
                'permissions' => $perms, 'account' => $owner, 'suspended_at' => $fail === 'suspend' ? 'now' : null], false];
            check($auth === $token, 'uses the same opaque scoped token');
            if ($path === '/users/quangit-observer%5Bbot%5D') return [[
                'id' => 900, 'type' => 'Bot', 'login' => 'quangit-observer[bot]', 'html_url' => 'discarded'], false];
            if ($path === '/repositories/' . $id) return [$repo, false];
            if ($path === '/repos/' . $name . '/actions/runs/27') {
                if ($fail === '401' || $fail === '401-once') {
                    if ($fail === '401-once') $fail = '';
                    throw ciObserverGithubFailure(401, [], $now);
                }
                return [['id' => 27, 'run_attempt' => 2, 'repository' => ['id' => $id],
                    'head_repository' => ['id' => $id], 'name' => 'discarded', 'logs_url' => 'discarded'], false];
            }
            if (str_starts_with($path, '/repos/' . $name . '/actions/runs?event=pull_request&head_sha=')) {
                if ($fail === 'pages') return [['total_count' => 50, 'workflow_runs' => [['id' => 9]]], true];
                return [['total_count' => 2, 'workflow_runs' => [['id' => str_ends_with($path, '=1') ? 9 : 10]]],
                    str_ends_with($path, '=1')];
            }
            if ($path === '/repos/' . $name . '/pulls?state=open&base=main&per_page=30&page=1') return [[], false];
            throw new RuntimeException('unexpected fixture route ' . $path);
        };
        $clock = static function () use (&$now): int { return $now; };
        $make = static fn () => new CiObserverSession($request, $binding, $clock);
        $reader = $make();
        $started = $reader->dispatch($open);
        check($started['context']['repositoryId'] === $id && $started['context']['visibility'] === $visibility &&
            $started['context']['botId'] === 900 && $started['context']['appRevision'] === 2 &&
            !str_contains(json_encode($started, JSON_THROW_ON_ERROR), 'excluded fixture metadata'), 'context and filtered identity');
        check($reader->dispatch(['op' => 'pulls']) === ['data' => []], 'empty complete pull list');
        foreach ([['op' => 'get', 'url' => 'https://other.test'], ['op' => 'dispatch'], ['op' => 'actions-variables'],
            ['op' => 'pulls', 'repository' => 'other/myapp'], ['op' => 'run', 'id' => '../dispatches'],
            ['op' => 'locale', 'file' => 'locales/../secrets.json', 'sha' => str_repeat('a', 40)]] as $bad) {
            $before = count($requests);
            rejected(in_array($bad['op'], ['pulls', 'run', 'locale'], true) ? 'observer_invalid_arguments' :
                'observer_operation_denied', static fn () => $reader->dispatch($bad));
            check(count($requests) === $before, 'invalid operation made no request');
        }
        $run = ['op' => 'run', 'id' => 27];
        $result = $reader->dispatch($run);
        check(!isset($result['data']['logs_url']) && $mints === 1, 'one token for multiple operations');
        $catalog = ['op' => 'exact-runs', 'sha' => str_repeat('c', 40)];
        check($reader->dispatch($catalog)['data'] === ['total_count' => 2, 'workflow_runs' => [['id' => 9], ['id' => 10]]],
            'complete paginated catalog');
        $fail = 'pages';
        rejected('observer_catalog_incomplete', static fn () => $reader->dispatch($catalog));
        $fail = '401-once';
        check($reader->dispatch($run) === $result && $mints === 2, 'one conditional refresh');
        $fail = '401';
        rejected('github_token_invalid', static fn () => $reader->dispatch($run));
        check($mints === 2, 'no unbounded retry');
        $fail = '';
        $end = $reader->dispatch(['op' => 'finish']);
        check($end['configDigest'] === $started['context']['configDigest'] && $end['passId'] === $open['passId'], 'finish fence');

        $reader = $make();
        $reader->dispatch($open);
        $now += 290;
        $before = $mints;
        $reader->dispatch($run);
        check($mints === $before + 1, 'near-expiry refresh');
        $write($record, $rotated);
        rejected('observer_context_changed', static fn () => $reader->dispatch(['op' => 'finish']));
        $write($record, $app);
        foreach (['unsafe' => 'github_invalid_response', 'past' => 'observer_token_expiry_invalid',
            'wrong-scope' => 'github_app_installation_mismatch', 'suspend' => 'github_app_suspended'] as $mode => $reason) {
            $fail = $mode;
            rejected($reason, static fn () => $make()->dispatch($open));
        }
        $fail = '';
        unset($perms['actions']);
        rejected('github_permission_missing_actions', static fn () => $make()->dispatch($open));
        $perms = CI_OBSERVER_PERMISSIONS;
        $repo['full_name'] .= '-renamed';
        rejected('current_source_mismatch', static fn () => $make()->dispatch($open));
        $repo['full_name'] = $name;
        $reader = $make();
        $reader->dispatch($open);
        $repo['private'] = !$private;
        $repo['visibility'] = $private ? 'public' : 'private';
        rejected('current_source_mismatch', static fn () => $reader->dispatch(['op' => 'finish']));
    }
    check(ciObserverGithubFailure(403, [], $checkAt)->reason === 'github_permission_denied', 'permission 403');
    check(ciObserverGithubFailure(403, ['x-ratelimit-remaining' => '0', 'x-ratelimit-reset' => (string) ($checkAt + 90)],
        $checkAt)->retryAt === $checkAt + 90, 'primary rate limit');
    check(ciObserverGithubFailure(429, ['retry-after' => '50'], $checkAt)->retryAt === $checkAt + 50, 'retry-after');
    check(ciObserverGithubFailure(404, [], $checkAt)->reason === 'github_not_found_or_not_granted', 'ambiguous 404');
    check(ciObserverGithubFailure(502, [], $checkAt)->reason === 'github_server_error', 'upstream error');
    echo "production CI observer public/private assertions passed\n";
} finally {
    foreach (glob($dir . '/*') ?: [] as $file) unlink($file);
    rmdir($dir);
}
