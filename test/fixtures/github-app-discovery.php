<?php
declare(strict_types=1);
// No host configuration, GitHub account or external requests are used.
require_once __DIR__ . '/../../scripts/production-app.php';
if (PRODUCTION_REPOSITORY_ID !== 0 || productionRepository() !== '') throw new RuntimeException('unexpected source');
function checkDiscovery(bool $ok): void {
    if (!$ok) throw new RuntimeException('discovery assertion failed');
}
function rejectDiscovery(string $reason, callable $callback): void {
    try { $callback(); } catch (ProductionUpdateFailure $failure) {
        checkDiscovery($failure->reason === $reason);
        return;
    }
    throw new RuntimeException('expected ' . $reason);
}
openssl_pkey_export(openssl_pkey_new(['private_key_bits'=>2048]), $pem);
$credentials = ['appId'=>'42', 'installationId'=>'65', 'privateKeyPem'=>$pem];
$owner = ['id'=>12345, 'login'=>'ExampleOrg', 'type'=>'Organization'];
$repo = ['id'=>45678, 'full_name'=>'ExampleOrg/renamed', 'owner'=>$owner, 'fork'=>false,
    'default_branch'=>'main', 'disabled'=>false, 'archived'=>false, 'private'=>false, 'visibility'=>'public'];
$count = 1;
$suspended = false;
$scopes = [];
$api = static function(string $step, string $credential, string $method, string $path, ?array $body=null)
    use (&$repo, &$owner, &$count, &$suspended, &$scopes): array {
    if ($path === '/app') return ['slug'=>'example', 'id'=>42];
    if ($path === '/app/installations/65') return ['app_id'=>42, 'id'=>65, 'account'=>$owner,
        'permissions'=>['contents'=>'write'], 'suspended_at'=>$suspended ? '2025-01-01' : null];
    if ($path === '/app/installations/65/access_tokens') {
        $scopes[] = $body;
        return ['token'=>'fixture_opaque_token'];
    }
    if ($path === '/installation/repositories?per_page=2&page=1')
        return ['total_count'=>$count, 'repositories'=>array_fill(0, $count, $repo)];
    if ($path === '/repositories/45678') return $repo;
    if ($path === '/users/example%5Bbot%5D') return ['type'=>'Bot', 'login'=>'example[bot]', 'id'=>1122];
    throw new RuntimeException('unexpected endpoint');
};
$inspect = static fn(array $app) => productionAppInspect($app, $api, ['contents']);
foreach (['Organization','User'] as $type) foreach (['private','public'] as $visibility) {
    $owner['type'] = $type;
    $repo['owner'] = $owner;
    $repo['private'] = $visibility === 'private';
    $repo['visibility'] = $visibility;
    $scopes = [];
    $result = $inspect($credentials);
    checkDiscovery($result['repository'] === $repo['full_name'] && $result['repositoryId'] === 45678 &&
        $result['visibility'] === $visibility && $result['ownerType'] === $type && $result['ownerId'] === $owner['id']);
    checkDiscovery($scopes === [['permissions'=>['metadata'=>'read']],
        ['repository_ids'=>[45678], 'permissions'=>['contents'=>'read']]]);
    $binding = releaseEvidenceBootstrap([], ['active'=>$result]);
    checkDiscovery($binding['repositoryId'] === 45678 && $binding['visibility'] === $visibility);
}
// Exercise the first save, explicit choice and activation with no previous
// host binding. Do not let a later catalog change replace the tested ID.
$root = sys_get_temp_dir() . '/app-discovery-' . bin2hex(random_bytes(8));
mkdir($root, 0700);
$vault = $root . '/vault';
$directory = $root . '/state';
$actor = str_repeat('b', 24);
$published = [];
$publish = static function(array $candidate, int $revision) use (&$published, $api): void {
    $request = static function(string $step, string $token, string $method, string $path, ?array $body = null)
        use (&$published, $api): array {
        if ($path === '/app/installations/65/access_tokens') return $api($step, $token, $method, $path, $body);
        checkDiscovery($path === '/repos/ExampleOrg/renamed/actions/variables/ISMD5_EDITOR_APP_IDENTITY');
        if ($method === 'PATCH') $published = $body;
        return $published;
    };
    productionAppPublishIdentity($candidate, $revision, $request);
};
$operation = static function(string $action, int $revision, array $extra = [])
    use ($actor, $inspect, $vault, $directory, $publish): array {
    $input = ['revision'=>$revision, 'operationId'=>bin2hex(random_bytes(16)), 'owner'=>$actor] + $extra;
    return productionAppOperation($action, $input, $inspect, $vault, $directory, static fn() => false, $publish);
};
try {
    $saved = $operation('save', 0, $credentials);
    checkDiscovery(!$saved['configured'] && $saved['revision'] === 1);
    $count = 2;
    rejectDiscovery('repository_selection_required', fn() => $operation('test', 1));
    $tested = $operation('test', 1, ['repositoryId'=>$repo['id']]);
    checkDiscovery(!$tested['configured'] && $tested['draft']['repository'] === $repo['full_name']);
    $repo['id']++;
    rejectDiscovery('github_app_installation_mismatch', fn() => $operation('apply', 2));
    checkDiscovery(!$published && !productionAppStatus($vault)['configured']);
    $repo['id']--;
    $applied = $operation('apply', 2);
    $variable = json_decode($published['value'], true, flags: JSON_THROW_ON_ERROR);
    checkDiscovery($applied['configured'] && $applied['draft'] === null && $applied['revision'] === 3 &&
        $applied['active']['ownerId'] === $owner['id'] && $applied['active']['repositoryId'] === $repo['id'] &&
        $applied['active']['visibility'] === 'public' && !isset($applied['active']['privateKeyPem']));
    checkDiscovery($variable['repositoryId'] === $repo['id'] && $variable['botId'] === 1122 &&
        $variable['revision'] === $applied['revision'] && !isset($variable['privateKeyPem']));
    $binding = releaseEvidenceBootstrap([], productionAppState($vault));
    checkDiscovery($binding['repositoryId'] === $repo['id'] && $binding['repository'] === $repo['full_name']);
} finally {
    foreach ([$vault, $directory] as $folder) if (is_dir($folder)) {
        foreach (glob($folder . '/*') ?: [] as $file) unlink($file);
        rmdir($folder);
    }
    rmdir($root);
}
checkDiscovery(releaseEvidenceBootstrap(['activeRepositoryId'=>98765], ['active'=>$result])['repositoryId'] === 0);
checkDiscovery(releaseEvidenceBootstrap([], ['active'=>$result,'pending'=>[]])['repositoryId'] === 0);
checkDiscovery(releaseEvidenceBootstrap([], ['active'=>'bad'])['repositoryId'] === 0);
foreach ([0,2] as $count) rejectDiscovery('repository_selection_required', fn() => $inspect($credentials));
$explicit = $credentials + ['repositoryId'=>45678];
$scopes = [];
checkDiscovery($inspect($explicit)['repositoryId'] === 45678 && count($scopes) === 1);
$repo['full_name'] = 'ExampleOrg/new-name';
checkDiscovery($inspect($explicit)['repository'] === 'ExampleOrg/new-name');
$repo['owner'] = ['id'=>9876,'type'=>'Organization','login'=>'NewOrg'];
$repo['full_name'] = 'NewOrg/new-name';
rejectDiscovery('github_app_installation_mismatch', fn() => $inspect($explicit));
$owner = $repo['owner'];
checkDiscovery($inspect($explicit)['ownerId'] === 9876);
$repo['id']++;
rejectDiscovery('github_app_installation_mismatch', fn() => $inspect($explicit));
$repo['id']--;
$repo['fork'] = true;
rejectDiscovery('repository_not_approved', fn() => $inspect($explicit));
$repo['fork'] = false;
$repo['visibility'] = 'internal';
$repo['private'] = true;
rejectDiscovery('repository_not_approved', fn() => productionRequireRepository($repo, $repo['full_name'], source: $result));
$suspended = true;
rejectDiscovery('github_app_suspended', fn() => $inspect($explicit));
echo "github app discovery OK\n";
